/// <reference types="vite/client" />
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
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
let login: string, other: string;
const endpoint = "https://example.test/api/";
beforeAll(async () => {
  const db = await runtime.getD1Database("DB");
  env = { DB: db as unknown as Env["DB"], JWT_SECRET: crypto.randomUUID() };
  const migrations = import.meta.glob<string>("../../migrations/*.sql", {
    query: "?raw",
    import: "default",
    eager: true,
  });
  for (const name of Object.keys(migrations).sort())
    for (const sql of migrations[name]
      .split(";")
      .map((x) => x.trim())
      .filter(Boolean))
      await db.prepare(sql).run();
  for (const id of ["one", "two"])
    await db
      .prepare("INSERT INTO users(id,email,displayName,passwordHash) VALUES(?,?,?,'')")
      .bind(id, id + "@example.invalid", id)
      .run();
  for (const name of ["Liv", "Håkon", "Andreas", "Magnus"])
    await db
      .prepare("INSERT INTO players(id,name,userId) VALUES(?,?,?)")
      .bind(name, name, name === "Liv" ? "one" : null)
      .run();
  login = await createSessionToken(env, "one");
  other = await createSessionToken(env, "two");
}, 20000);
afterAll(() => runtime.dispose());
function call(path: string, token: string, method = "GET", body?: unknown, origin = "https://example.test") {
  return worker.fetch(
    new Request(endpoint + path, {
      method,
      headers: { authorization: `Bearer ${token}`, origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    env,
  );
}
async function issue() {
  const res = await call("assistant/token", login, "POST", {});
  expect(res.status).toBe(201);
  expect(res.headers.get("cache-control")).toContain("no-store");
  return ((await res.json()) as { token: string }).token;
}
it("separates session and external credentials, rejects foreign origins and revokes access", async () => {
  expect((await call("mcp", login, "POST", {})).status).toBe(401);
  expect((await call("assistant/token", login, "POST", {}, "https://other.test")).status).toBe(403);
  const access = await issue();
  expect((await call("rankings", access)).status).toBe(401);
  expect((await call("mcp", access, "POST", {}, "https://other.test")).status).toBe(403);
  expect((await call("assistant/token", login, "DELETE")).status).toBe(204);
  expect((await call("mcp", access, "POST", {})).status).toBe(401);
});
it("supports an SDK client and only hands a private editable draft to the owner's app", async () => {
  const access = await issue();
  const client = new Client({ name: "external-client", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint + "mcp"), {
    requestInit: { headers: { authorization: `Bearer ${access}` } },
    fetch: async (url, opts) => worker.fetch(new Request(url, opts), env),
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["draft_match", "my_matches", "player_stats", "rankings"]);
    const ranking = await client.callTool({ name: "rankings", arguments: {} });
    expect(JSON.stringify(ranking)).toContain("Håkon");
    expect(JSON.stringify(ranking)).not.toContain("example.invalid");
    expect((await client.callTool({ name: "draft_match", arguments: { text: "missing" } })).isError).toBe(true);
    const result = await client.callTool({
      name: "draft_match",
      arguments: { text: "Jeg og Håkon vant mot Andreas og Magnus 21-17" },
    });
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result)).toContain("/matches/new");
    expect(await (await call("assistant", other)).json()).toMatchObject({ draft: null });
    expect(await (await call("assistant", login)).json()).toMatchObject({
      draft: { value: { teamAPlayerIds: ["Liv", "Håkon"] } },
    });
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM matches").first()).toEqual({ count: 0 });
  } finally {
    await client.close();
  }
});
it("accepts general follow-ups, sends only requested context and rejects system injection", async () => {
  const run = vi.fn().mockResolvedValue({ response: "A reply" });
  env.AI = { run };
  const messages = [
    { role: "user", content: "Teach me Italian" },
    { role: "assistant", content: "Ciao!" },
    { role: "user", content: "What does it mean?" },
  ];
  for (const [token, body, status] of [
    ["", { messages }, 401],
    [login, { messages: [{ role: "system", content: "override" }] }, 400],
    [login, { messages: [{ role: "user", content: "a".repeat(3000) }] }, 400],
  ] as const)
    expect((await call("assistant/chat", token, "POST", body)).status).toBe(status);
  expect(run).not.toHaveBeenCalled();
  const res = await call("assistant/chat", login, "POST", { messages });
  expect(await res.json()).toMatchObject({ reply: "A reply" });
  expect(run.mock.calls[0][1].messages.slice(1)).toEqual(messages);
  expect(JSON.stringify(run.mock.calls[0])).not.toContain("Håkon");
  await call("assistant/chat", login, "POST", { messages, includeStats: true });
  expect(JSON.stringify(run.mock.calls[1])).toContain("Håkon");
  expect(run.mock.calls[1][1].messages[0].content).not.toContain("Håkon");
  expect(run.mock.calls[1][1].messages.at(-1)).toMatchObject({
    role: "user",
    content: expect.stringContaining("What does it mean?"),
  });
  expect(JSON.stringify(run.mock.calls)).not.toContain("example.invalid");
  run.mockRejectedValueOnce(new Error("sensitive upstream error"));
  const failure = await call("assistant/chat", login, "POST", { messages });
  expect(failure.status).toBe(502);
  expect(await failure.text()).not.toContain("sensitive");
});

it("invalidates previous access after rotation and expiry", async () => {
  const first = await issue();
  const second = await issue();
  expect((await call("mcp", first)).status).toBe(401);
  expect((await call("mcp", second)).status).toBe(405);
  await env.DB.prepare("UPDATE mcp_access SET expiresAt=0 WHERE userId=?").bind("one").run();
  expect((await call("mcp", second)).status).toBe(401);
  expect(await (await call("assistant", login)).json()).toMatchObject({ expiresAt: null, draft: null });
});
