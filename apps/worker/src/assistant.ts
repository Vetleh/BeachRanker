import { getAuthUser, requireAuth } from "./auth";
import { base64UrlEncode } from "./crypto";
import type { D1Database, Env } from "./env";
import { ApiError, json, noContent } from "./http";
import { chat } from "./chat";
import { serveMcp } from "./mcp";

const noStore = { "Cache-Control": "private, no-store" };
const validAccess = `FROM mcp_access a JOIN users u ON u.id=a.userId
  WHERE u.active=1 AND a.sessionVersion=u.sessionVersion AND a.expiresAt > ?`;

async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return base64UrlEncode(new Uint8Array(bytes));
}

// Keep a bounded counter per account, not per token or per Worker isolate.
async function limit(db: D1Database, userId: string, channel: "chat" | "mcp") {
  const minute = Math.floor(Date.now() / 60000);
  const row = await db
    .prepare(
      `INSERT INTO assistant_usage(userId,channel,window,requests) VALUES(?,?,?,1)
 ON CONFLICT(userId,channel) DO UPDATE SET window=excluded.window,
 requests=CASE WHEN window=excluded.window THEN requests+1 ELSE 1 END RETURNING requests`,
    )
    .bind(userId, channel, minute)
    .first<{ requests: number }>();
  if (!row || row.requests > (channel === "chat" ? 10 : 60))
    throw new ApiError(429, "Too many requests. Try again in a minute.");
}

export async function handleAssistant(request: Request, env: Env, url: URL) {
  const origin = request.headers.get("origin");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    origin &&
    origin !== url.origin &&
    !(local && ["http://localhost:5173", "http://127.0.0.1:5173"].includes(origin))
  )
    throw new ApiError(403, "Invalid origin");
  const db = env.DB;
  const now = Date.now();
  if (url.pathname === "/api/mcp") {
    // Never accept a browser cookie or ordinary app session at the external endpoint.
    const token = request.headers.get("authorization")?.match(/^Bearer (br_[\w-]{43})$/i)?.[1];
    const hash = token && (await digest(token));
    const access =
      hash &&
      (await db
        .prepare(`SELECT a.userId ${validAccess} AND a.tokenHash=?`)
        .bind(now, hash)
        .first<{ userId: string }>());
    if (!access || !hash)
      return json(
        { error: "MCP access token required" },
        { status: 401, headers: { ...noStore, "WWW-Authenticate": 'Bearer realm="BeachRanker"' } },
      );
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    await limit(db, access.userId, "mcp");
    return serveMcp(request, db, access.userId, hash);
  }
  const user = requireAuth(await getAuthUser(request, env));
  const route = `${request.method} ${url.pathname}`;
  if (route === "POST /api/assistant/token") {
    const token = `br_${base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)))}`;
    const expiresAt = now + 30 * 86400000;
    await db
      .prepare(
        `INSERT OR REPLACE INTO mcp_access(userId,tokenHash,sessionVersion,expiresAt)
     SELECT id,?,sessionVersion,? FROM users WHERE id=? AND active=1`,
      )
      .bind(await digest(token), expiresAt, user.id)
      .run();
    return json({ token, expiresAt }, { status: 201, headers: noStore });
  }
  if (route === "DELETE /api/assistant/token") {
    await db.prepare("DELETE FROM mcp_access WHERE userId=?").bind(user.id).run();
    return noContent();
  }
  if (route === "GET /api/assistant") {
    const row = await db
      .prepare(`SELECT a.expiresAt, a.draft, a.draftExpiresAt ${validAccess} AND a.userId=?`)
      .bind(now, user.id)
      .first<{ expiresAt: number; draft: string | null; draftExpiresAt: number | null }>();
    return json(
      {
        expiresAt: row?.expiresAt ?? null,
        draft: row?.draft && (row.draftExpiresAt ?? 0) > now ? JSON.parse(row.draft) : null,
      },
      { headers: noStore },
    );
  }
  if (route === "DELETE /api/assistant/draft") {
    await db
      .prepare("UPDATE mcp_access SET draft=NULL,draftExpiresAt=NULL WHERE userId=? AND json_extract(draft,'$.id')=?")
      .bind(user.id, url.searchParams.get("id"))
      .run();
    return noContent();
  }
  if (route === "POST /api/assistant/chat") {
    await limit(db, user.id, "chat");
    return json(await chat(request, env, user.id, local), { headers: noStore });
  }
  throw new ApiError(404, "Not found");
}
