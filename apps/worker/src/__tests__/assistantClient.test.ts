import { expect, it, vi } from "vitest";
import { createBeachRankerApi, DuplicateMatchError } from "@beach-ranker/api-client";

it("keeps the request identity across explicit duplicate confirmation and scopes admin history", async () => {
  const match = { id: "old" };
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: "DUPLICATE_MATCH", match }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ match }))
    .mockResolvedValueOnce(Response.json({ matches: [] }));
  const api = createBeachRankerApi({ fetchImpl });
  const input = {
    playedAt: "2026-01-01T12:00:00Z",
    teamAPlayerIds: ["a", "b"],
    teamBPlayerIds: ["c", "d"],
    sets: [{ teamAPoints: 21, teamBPoints: 16 }],
    isTiebreak: false,
  };
  await expect(api.createMatch(input, "intent")).rejects.toBeInstanceOf(DuplicateMatchError);
  await api.createMatch(input, "intent", match.id);
  const headers = new Headers(fetchImpl.mock.calls[1][1]?.headers);
  expect(headers.get("Idempotency-Key")).toBe("intent");
  expect(headers.get("X-Confirm-Duplicate")).toBe(match.id);
  await api.matches(undefined, { scope: "all" });
  expect(fetchImpl.mock.calls[2][0]).toBe("/api/matches?scope=all");
});
