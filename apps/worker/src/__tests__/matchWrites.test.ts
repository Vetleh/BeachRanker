/// <reference types="vite/client" />
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createSessionToken } from "../auth";
import type { Env } from "../env";
import worker from "../index";
import { recalculateRatings } from "../ratingService";
import { listSnapshots } from "../db";
import { handleApi } from "../routes";

const runtime = new Miniflare({
  modules: true,
  script: "export default {fetch(){return new Response()}}",
  compatibilityDate: "2026-07-03",
  d1Databases: ["DB"],
  d1Persist: false,
  host: "127.0.0.1",
  port: 0,
});
let env: Env;
const match = {
  playedAt: "2026-06-10T12:00:00.000Z",
  teamAPlayerIds: ["a", "b"],
  teamBPlayerIds: ["c", "d"],
  sets: [{ teamAPoints: 21, teamBPoints: 16 }],
};
const reversed = { ...match, sets: [{ teamAPoints: 16, teamBPoints: 21 }] };

beforeAll(async () => {
  const DB = await runtime.getD1Database("DB");
  env = { DB: DB as unknown as Env["DB"], JWT_SECRET: crypto.randomUUID() };
  const migrations = import.meta.glob<string>("../../migrations/*.sql", {
    query: "?raw",
    import: "default",
    eager: true,
  });
  for (const key of Object.keys(migrations).sort()) {
    for (const sql of migrations[key]
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean))
      await DB.prepare(sql).run();
  }
  for (const id of ["one", "two"])
    await DB.prepare("INSERT INTO users(id,email,displayName,passwordHash,role) VALUES(?,?,?,'','ADMIN')")
      .bind(id, `${id}@example.invalid`, id)
      .run();
  for (const id of ["a", "b", "c", "d"])
    await DB.prepare("INSERT INTO players(id,name) VALUES(?,?)").bind(id, id).run();
}, 20000);
afterAll(() => runtime.dispose());
beforeEach(async () => {
  for (const table of ["match_idempotency", "matches", "audit_log"]) await env.DB.prepare(`DELETE FROM ${table}`).run();
});
async function request(key: string, body = match, user = "one", id = "", method = "POST") {
  const token = await createSessionToken(env, user);
  const req = new Request(`https://beach.test/api/matches${id ? `/${id}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": key, "Content-Type": "application/json" },
    body: method === "DELETE" ? undefined : JSON.stringify(body),
  });
  return req;
}
async function send(...args: Parameters<typeof request>) {
  return worker.fetch(await request(...args), env);
}
async function counts() {
  return env.DB.prepare(
    `SELECT (SELECT count(*) FROM matches) as games, (SELECT count(*) FROM rating_snapshots) as ratings, (SELECT count(*) FROM audit_log) as logs`,
  ).first();
}
async function saved(response: Response) {
  expect(response.status).toBe(201);
  return ((await response.json()) as { match: { id: string } }).match.id;
}
it("returns the same match on retry, rejects changed input, and permits another actor or rematch", async () => {
  const id = await saved(await send("key"));
  const retry = await send("key");
  expect(retry.status).toBe(200);
  expect(await retry.json()).toMatchObject({ match: { id } });
  expect((await send("key", reversed)).status).toBe(409);
  expect(await counts()).toEqual({ games: 1, ratings: 4, logs: 1 });
  expect(await saved(await send("key", match, "two"))).not.toBe(id);
  expect(await saved(await send("rematch"))).not.toBe(id);
  expect(await counts()).toEqual({ games: 3, ratings: 12, logs: 3 });
});
it("honors a receipt after deactivation without accepting new games for inactive players", async () => {
  const id = await saved(await send("before"));
  await env.DB.prepare("UPDATE players SET active = 0 WHERE id = 'a'").run();
  try {
    const retry = await send("before");
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ match: { id } });
    expect((await send("before", reversed)).status).toBe(409);
    expect((await send("before", match, "two")).status).toBe(400);
    expect((await send("new")).status).toBe(400);
    expect((await send("")).status).toBe(400);
    expect(await counts()).toEqual({ games: 1, ratings: 4, logs: 1 });
    expect((await send("", match, "one", id, "DELETE")).status).toBe(204);
    expect((await send("before")).status).toBe(409);
    expect(await counts()).toEqual({ games: 0, ratings: 0, logs: 2 });
  } finally {
    await env.DB.prepare("UPDATE players SET active = 1 WHERE id = 'a'").run();
  }
});

it("never resurrects a deleted match on a late retry", async () => {
  const id = await saved(await send("gone"));
  expect((await send("", match, "one", id, "DELETE")).status).toBe(204);
  expect((await send("gone")).status).toBe(409);
  expect(await counts()).toEqual({ games: 0, ratings: 0, logs: 2 });
});

it.each(["POST", "PATCH", "DELETE"])("rolls back the entire %s when the audit insert fails", async (method) => {
  const id = method === "POST" ? "" : await saved(await send("original"));
  const before = await counts();
  await env.DB.prepare(
    "CREATE TRIGGER fail_log BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'audit failure'); END",
  ).run();
  try {
    await expect(handleApi(await request("test", reversed, "one", id, method), env)).rejects.toThrow(/audit failure/);
  } finally {
    await env.DB.prepare("DROP TRIGGER fail_log").run();
  }
  expect(await counts()).toEqual(before);
  if (id) {
    expect(await env.DB.prepare("SELECT winningTeam FROM matches").first()).toEqual({ winningTeam: "A" });
    expect(await env.DB.prepare("SELECT teamAPoints FROM match_sets").first()).toEqual({ teamAPoints: 21 });
    expect(await env.DB.prepare("SELECT postRating FROM rating_snapshots WHERE playerId='a'").first()).toEqual({
      postRating: 1516,
    });
    expect((await send("original")).status).toBe(200);
  } else {
    await saved(await send("test", reversed));
  }
});

it("does not save a match when a rating insert fails", async () => {
  await env.DB.prepare(
    "CREATE TRIGGER fail_elo BEFORE INSERT ON rating_snapshots BEGIN SELECT RAISE(ABORT,'elo failure'); END",
  ).run();
  try {
    await expect(handleApi(await request("lost"), env)).rejects.toThrow(/elo failure/);
  } finally {
    await env.DB.prepare("DROP TRIGGER fail_elo").run();
  }
  expect(await counts()).toEqual({ games: 0, ratings: 0, logs: 0 });
  await saved(await send("lost"));
});

it("keeps the unaffected Elo prefix and agrees with a full replay after backdating, moving and deleting", async () => {
  const first = await saved(await send("first"));
  const prefix = async () =>
    (await env.DB.prepare("SELECT id FROM rating_snapshots WHERE matchId=? ORDER BY playerId").bind(first).all())
      .results;
  const ids = await prefix();
  expect(ids).toHaveLength(4);
  const day = (n: number) => `2026-06-${n}T12:00:00.000Z`;
  const later = await saved(await send("later", { ...reversed, playedAt: day(12) }));
  expect(await prefix()).toEqual(ids);
  const middle = await saved(await send("middle", { ...match, playedAt: day(11) }));
  const checkReplay = async () => {
    const actual = await listSnapshots(env.DB);
    await recalculateRatings(env.DB);
    expect(actual).toEqual(await listSnapshots(env.DB));
  };
  expect(await prefix()).toEqual(ids);
  await checkReplay();
  for (const n of [14, 10]) {
    expect((await send("", { ...reversed, playedAt: day(n) }, "one", middle, "PATCH")).status).toBe(200);
    await checkReplay();
  }
  expect((await send("", match, "one", later, "DELETE")).status).toBe(204);
  await checkReplay();
}, 15000);

it("rejects set totals entered as points and third sets after straight wins", async () => {
  for (const sets of [
    [{ teamAPoints: 2, teamBPoints: 0 }],
    [...match.sets, ...match.sets, { teamAPoints: 15, teamBPoints: 10 }],
  ]) {
    expect((await send("invalid", { ...match, sets })).status).toBe(400);
  }
  expect(await counts()).toEqual({ games: 0, ratings: 0, logs: 0 });
  await saved(await send("valid", { ...match, sets: [{ teamAPoints: 15, teamBPoints: 10 }] }));
});
