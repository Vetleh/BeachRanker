import { createBeachRankerApi } from "@beach-ranker/api-client";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createSessionToken } from "../auth";
import { updatePlayer } from "../db";
import type { Env } from "../env";
import worker from "../index";
import schema from "../schema.sql?raw";

const runtime = new Miniflare({
  modules: true,
  compatibilityDate: "2026-07-03",
  script: "export default {}",
  d1Databases: ["DB"],
});
let env: Env;
const baseUrl = "https://beachranker.test";

beforeAll(async () => {
  const db = await runtime.getD1Database("DB");
  env = { DB: db as unknown as Env["DB"], JWT_SECRET: crypto.randomUUID() };
  await db.batch(
    schema
      .split(";")
      .filter((sql) => sql.trim())
      .map((sql) => db.prepare(sql)),
  );
  await db
    .prepare(
      `INSERT INTO users (id,email,displayName,passwordHash,role) VALUES
    ('admin','admin@example.test','Admin','','ADMIN'), ('member','member@example.test','Member','','PLAYER'),
    ('guest','guest@example.test','Guest','','PLAYER')`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO players (id,name,userId,gender) VALUES
    ('a','Alex','member','MEN'), ('b','Ben',NULL,'MEN'), ('c','Carl',NULL,'MEN'),
    ('d','Dan',NULL,'MEN'), ('e','Øyvind %_',NULL,'MEN'), ('f','Fay',NULL,'WOMEN')`,
    )
    .run();
  await db
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<201)
    INSERT INTO matches (id,playedAt,winningTeam,enteredByUserId,teamAPlayer1Id,teamAPlayer2Id,teamBPlayer1Id,teamBPlayer2Id)
    SELECT 'recent-'||i,'2026-07-03T00:00:00Z','A','admin','a','b','c','d' FROM n`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO matches (id,playedAt,winningTeam,enteredByUserId,teamAPlayer1Id,teamAPlayer2Id,teamBPlayer1Id,teamBPlayer2Id,isRanked) VALUES
    ('other','2026-07-02T23:59:59Z','A','admin','b','c','d','e',1),
    ('late','2026-07-02T23:59:59Z','A','admin','a','b','c','e',1),
    ('mixed','2026-07-02T15:00:00Z','A','admin','e','f','a','b',1),
    ('friendly','2026-07-02T12:00:00Z','A','admin','b','e','c','a',0),
    ('early','2026-07-02T00:00:00Z','A','admin','c','a','e','d',1),
    ('old','2026-07-01T23:59:59Z','A','admin','e','a','b','c',1)`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO rating_snapshots (id,matchId,playerId,preRating,postRating,delta) VALUES
    ('first-a','old','a',1500,1516,16), ('first-e','old','e',1500,1516,16)`,
    )
    .run();
});
afterAll(() => runtime.dispose());

function client(id: string) {
  return createBeachRankerApi({
    baseUrl,
    getToken: () => createSessionToken(env, id),
    fetchImpl: (url, init) => worker.fetch(new Request(url, init), env),
  });
}

it("filters the whole authorized history before applying offsets and the extra-row check", async () => {
  const api = client("member");
  const first = await api.matches();
  expect(first.matches).toHaveLength(200);
  expect(first.hasMore).toBe(true);
  expect(await api.matches(undefined, { toDate: "2026-07-02", limit: 1 })).toMatchObject({
    matches: [{ id: "late" }],
    hasMore: true,
  });
  const filters = { search: " øYv ", fromDate: "2026-07-02", toDate: "2026-07-02", rating: "rated" as const, limit: 1 };
  expect(await api.matches(undefined, filters)).toMatchObject({ matches: [{ id: "late" }], hasMore: true });
  expect(await api.matches(undefined, { ...filters, offset: 1 })).toMatchObject({
    matches: [{ id: "early" }],
    hasMore: false,
  });
  expect(await api.matches(undefined, { ...filters, limit: 2, rating: "unrated" })).toMatchObject({
    matches: [
      { id: "mixed", rated: false },
      { id: "friendly", rated: false },
    ],
    hasMore: false,
  });
});

it("keeps admin, explicit profile and unlinked scopes separate and matches punctuation literally", async () => {
  const filters = { search: "%_", limit: 1 };
  expect(await client("admin").matches(undefined, filters)).toMatchObject({ matches: [{ id: "other" }] });
  expect(await client("member").matches("d", filters)).toMatchObject({ matches: [{ id: "other" }], hasMore: true });
  expect(await client("guest").matches(undefined, filters)).toEqual({ matches: [], hasMore: false });
  expect(await client("member").matches(undefined, { search: "'" })).toEqual({ matches: [], hasMore: false });
  expect((await worker.fetch(new Request(`${baseUrl}/api/matches?search=Alex`), env)).status).toBe(401);
});

it("allows only admins to request all matches and keeps linked admins' default history personal", async () => {
  async function all(user: string, extra = "") {
    const headers = { authorization: `Bearer ${await createSessionToken(env, user)}` };
    return worker.fetch(
      new Request(`${baseUrl}/api/matches?scope=all&search=Øyvind&limit=1${extra}`, { headers }),
      env,
    );
  }
  await env.DB.prepare("UPDATE players SET userId = 'admin' WHERE id = 'f'").run();
  try {
    expect(await client("admin").matches()).toMatchObject({ matches: [{ id: "mixed" }], hasMore: false });
    const response = await all("admin");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ matches: [{ id: "other" }], hasMore: true });
    expect((await all("member")).status).toBe(403);
    expect((await all("guest")).status).toBe(403);
    expect((await all("member", "&playerId=d")).status).toBe(403);
    expect((await worker.fetch(new Request(`${baseUrl}/api/matches?scope=all`), env)).status).toBe(401);
  } finally {
    await env.DB.prepare("UPDATE players SET userId = NULL WHERE id = 'f'").run();
  }
});

it("retains inactive player history and restores the tied place on reactivation", async () => {
  const api = client("member");
  await updatePlayer(env.DB, "e", { active: false });
  try {
    const { rankings } = await api.rankings();
    expect(rankings.find((player) => player.id === "e")).toMatchObject({
      rank: 0,
      rating: 1516,
      matchesPlayed: 4,
      active: false,
    });
    expect(rankings.find((player) => player.id === "b")?.rank).toBe(2);
    expect(rankings.find((player) => player.id === "f")).toMatchObject({ rank: 0, matchesPlayed: 0, active: true });
    expect((await api.matches("e")).matches).toHaveLength(6);
    expect((await api.playerInsights("e")).insights.ratingHistory).toMatchObject([{ matchId: "old", rating: 1516 }]);
  } finally {
    await updatePlayer(env.DB, "e", { active: true });
  }
  const { rankings } = await api.rankings();
  expect(rankings.find((player) => player.id === "e")).toMatchObject({
    rank: 1,
    rating: 1516,
    matchesPlayed: 4,
    active: true,
  });
  expect(rankings.find((player) => player.id === "a")?.rank).toBe(1);
  expect(rankings.find((player) => player.id === "b")?.rank).toBe(3);
});

it.each([
  "fromDate=2026-02-29",
  "toDate=2026-04-31",
  "fromDate=2026-7-1",
  "toDate=",
  "fromDate=2026-07-02&toDate=2026-07-01",
  "rating=maybe",
])("rejects invalid filters: %s", async (query) => {
  const headers = { authorization: `Bearer ${await createSessionToken(env, "member")}` };
  const response = await worker.fetch(new Request(`${baseUrl}/api/matches?${query}`, { headers }), env);
  expect(response.status).toBe(400);
});
