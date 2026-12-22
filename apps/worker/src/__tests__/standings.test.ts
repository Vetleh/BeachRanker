import { describe, expect, it, vi } from "vitest";
import { createMatch, createPlayer } from "../db";
import { getPlayerInsights, getRankings, recalculateRatings } from "../ratingService";
import { applySchema, createTestD1 } from "./helpers";

async function league() {
  const db = createTestD1();
  await applySchema(db);
  const ids = [];
  for (const name of ["Alex", "Bo", "Cam", "Dan"]) {
    ids.push((await createPlayer(db, { name, gender: "MEN" })).id);
  }
  const match = {
    playedAt: "2026-06-01T12:00:00.000Z",
    teamAPlayerIds: ids.slice(0, 2),
    teamBPlayerIds: ids.slice(2),
    sets: [{ teamAPoints: 21, teamBPoints: 16 }],
  };
  return { db, match, playerId: ids[0] };
}

describe("division standings", () => {
  it("shares positions for equal Elo and resets rank in each division without counting unplayed players", async () => {
    const { db, match } = await league();
    await createPlayer(db, { name: "Seed", gender: "MEN", initialRating: 1800 });
    const women = [];
    for (const name of ["Eve", "Fay", "Gina", "Hanna"]) {
      women.push((await createPlayer(db, { name, gender: "WOMEN" })).id);
    }
    await createMatch(db, { ...match, teamAPlayerIds: women.slice(0, 2), teamBPlayerIds: women.slice(2) }, "A", "user");
    await createMatch(db, match, "A", "user");
    await recalculateRatings(db);
    expect((await getRankings(db)).map(({ rank, rating }) => [rank, rating])).toEqual([
      [1, 1516],
      [1, 1516],
      [3, 1484],
      [3, 1484],
      [0, 1800],
      [1, 1516],
      [1, 1516],
      [3, 1484],
      [3, 1484],
    ]);
  });

  it("keeps same-day history in replay order and reports only the latest five rated results", async () => {
    const { db, match, playerId } = await league();
    const order = [];
    vi.useFakeTimers({ toFake: ["Date"] });
    const uuid = vi.spyOn(crypto, "randomUUID");
    try {
      for (const [index, winner] of (["B", "A", "A", "B", "A", "B"] as const).entries()) {
        vi.setSystemTime(new Date(2026, 5, 1, 12, index));
        uuid.mockReturnValueOnce(`00000000-0000-4000-8000-00000000000${9 - index}`);
        order.push(await createMatch(db, match, winner, "user"));
      }
    } finally {
      uuid.mockRestore();
      vi.useRealTimers();
    }
    await createMatch(db, { ...match, isRanked: false }, "A", "user");
    await recalculateRatings(db);
    const insights = await getPlayerInsights(db, playerId);
    expect(insights?.ratingHistory.map((point) => point.matchId)).toEqual(order);
    expect((await getRankings(db)).find((player) => player.id === playerId)).toMatchObject({
      matchesPlayed: 6,
      recentResults: ["W", "W", "L", "W", "L"],
      rating: insights?.summary.currentRating,
      recentDelta: insights?.ratingHistory.at(-1)?.delta,
    });
  });
});
