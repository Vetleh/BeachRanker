import { parseMatchDraft } from "@beach-ranker/domain";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker-provider.js";
import { z } from "zod";
import { findPlayerByUserId, listPlayers } from "./db";
import type { D1Database } from "./env";
import { getMatchesForPlayer, getRankings, getPlayerInsights } from "./ratingService";

function result(value: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], isError };
}
async function tool(work: () => Promise<ReturnType<typeof result>>) {
  try {
    return await work();
  } catch {
    return result({ error: "BeachRanker request failed" }, true);
  }
}

// Each POST gets its own server. No global session, tool callbacks or user data are shared across requests.
export async function serveMcp(request: Request, db: D1Database, userId: string, hash: string) {
  const server = new McpServer(
    { name: "beachranker", version: "1.0.0" },
    { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() },
  );
  const annotations = { readOnlyHint: true, openWorldHint: false };
  server.registerTool(
    "rankings",
    {
      description: "Current active players, Elo and standings. Rank zero means unranked. Use id for player_stats.",
      annotations,
      inputSchema: { division: z.enum(["MEN", "WOMEN"]).optional() },
    },
    ({ division }) =>
      tool(async () => {
        const rows = await getRankings(db);
        return result(
          rows
            .filter((r) => r.active && (!division || r.gender === division))
            .map(({ id, name, gender, rank, rating, wins, losses }) => ({
              id,
              name,
              gender,
              rank,
              rating,
              wins,
              losses,
            })),
        );
      }),
  );
  server.registerTool(
    "player_stats",
    {
      description: "Player overview, recent Elo changes and head-to-head records.",
      annotations,
      inputSchema: { playerId: z.string().min(1).max(128) },
    },
    ({ playerId }) =>
      tool(async () => {
        const insights = await getPlayerInsights(db, playerId);
        return insights
          ? result({
              ...insights,
              ratingHistory: insights.ratingHistory.slice(-10),
              headToHead: insights.headToHead.slice(0, 20),
            })
          : result({ error: "Player not found" }, true);
      }),
  );
  server.registerTool(
    "my_matches",
    {
      description: "Recent matches for my own linked player, newest first.",
      annotations,
      inputSchema: {
        limit: z.number().int().min(1).max(20).default(5),
        offset: z.number().int().min(0).max(100000).default(0),
      },
    },
    ({ limit, offset }) =>
      tool(async () => {
        const player = await findPlayerByUserId(db, userId);
        if (!player?.active) return result({ error: "No active linked player" }, true);
        const page = await getMatchesForPlayer(db, player.id, { limit, offset });
        return result({
          hasMore: page.hasMore,
          matches: page.matches.map(({ playedAt, teamA, teamB, rated, winningTeam, sets }) => ({
            playedAt,
            teamA,
            teamB,
            rated,
            winningTeam,
            sets,
          })),
        });
      }),
  );
  server.registerTool(
    "draft_match",
    {
      description:
        "Prepare one private match for in-app review, replacing your last pending draft. Never saves a match or changes Elo. Use names in team order, numeric scores, optional ISO date; e.g. 2026-07-12 Liv/Håkon vs Andreas/Magnus 21-17. Defaults to today in Norway. Open reviewUrl and explicitly save in BeachRanker.",
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      inputSchema: { text: z.string().trim().min(1).max(500) },
    },
    ({ text }) =>
      tool(async () => {
        const [players, viewer] = await Promise.all([listPlayers(db), findPlayerByUserId(db, userId)]);
        const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date());
        const parsed = parseMatchDraft(text, {
          players,
          viewerPlayerId: viewer?.id ?? null,
          now: new Date(day + "T12:00:00Z"),
        });
        if ("error" in parsed)
          return result(
            { error: parsed.error, hint: "Check names, date and scores. Try: Liv/Håkon vs Andreas/Magnus 21-17" },
            true,
          );
        const id = crypto.randomUUID();
        const saved = await db
          .prepare("UPDATE mcp_access SET draft=?,draftExpiresAt=? WHERE userId=? AND tokenHash=? RETURNING userId")
          .bind(JSON.stringify({ id, value: parsed.draft }), Date.now() + 86400000, userId, hash)
          .first();
        if (!saved) return result({ error: "Reconnect BeachRanker" }, true);
        return result({
          status: "needs_review",
          draft: parsed.draft,
          reviewUrl: new URL("/matches/new#review=" + id, request.url).href,
        });
      }),
  );
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 16384,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
