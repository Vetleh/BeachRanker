/// <reference types="vite/client" />
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createSessionToken } from "../auth";
import type { Env } from "../env";
import worker from "../index";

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
async function send(key: string, body = match, user = "one", id = "", method = "POST") {
  const token = await createSessionToken(env, user);
  const req = new Request(`https://beach.test/api/matches${id ? `/${id}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": key, "Content-Type": "application/json" },
    body: method === "DELETE" ? undefined : JSON.stringify(body),
  });
  return worker.fetch(req, env);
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
it("never resurrects a deleted match on a late retry", async () => {
  const id = await saved(await send("gone"));
  expect((await send("", match, "one", id, "DELETE")).status).toBe(204);
  expect((await send("gone")).status).toBe(409);
  expect(await counts()).toEqual({ games: 0, ratings: 0, logs: 2 });
});
