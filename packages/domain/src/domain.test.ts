import { describe, expect, it } from "vitest";
import { calculateEloUpdate } from "./elo.js";
import { rankingStatus } from "./policy.js";
import {
  deriveWinnerFromSets,
  findTiedSetNumber,
  formatScore,
  hasUniquePlayers,
  rotatePartners,
  validateMatchSets,
} from "./matchRules.js";

describe("domain rules", () => {
  it("rotates the other three players around the first without changing the source lineup", () => {
    const lineup = ["a", "b", "c", "d"];
    expect(rotatePartners(lineup)).toEqual({ teamAPlayerIds: ["a", "c"], teamBPlayerIds: ["d", "b"] });
    expect(lineup).toEqual(["a", "b", "c", "d"]);
    expect(rotatePartners(["a", "b", "", "d"])).toBeNull();
    expect(rotatePartners(["a", "b", "b", "d"])).toBeNull();
    expect(rotatePartners(["a", "b", "c"])).toBeNull();
  });

  it.each([
    [false, 0, "inactive"],
    [false, 4, "inactive"],
    [false, 10, "inactive"],
    [true, 0, "unplayed"],
    [true, 1, "provisional"],
    [true, 4, "provisional"],
    [true, 5, "ranked"],
  ] as const)("classifies active=%s after %i rated results as %s", (active, matchesPlayed, expected) => {
    expect(rankingStatus({ active, matchesPlayed })).toBe(expected);
  });

  it("calculates Elo updates for a normal match", () => {
    expect(
      calculateEloUpdate({
        teamA: [
          { id: "a1", rating: 1500 },
          { id: "a2", rating: 1500 },
        ],
        teamB: [
          { id: "b1", rating: 1500 },
          { id: "b2", rating: 1500 },
        ],
        winningTeam: "A",
        isTiebreak: false,
      }),
    ).toEqual([
      { playerId: "a1", preRating: 1500, postRating: 1516, delta: 16 },
      { playerId: "a2", preRating: 1500, postRating: 1516, delta: 16 },
      { playerId: "b1", preRating: 1500, postRating: 1484, delta: -16 },
      { playerId: "b2", preRating: 1500, postRating: 1484, delta: -16 },
    ]);
  });

  it("derives match rules from set scores", () => {
    const sets = [
      { teamAPoints: 21, teamBPoints: 19 },
      { teamAPoints: 18, teamBPoints: 21 },
      { teamAPoints: 15, teamBPoints: 12 },
    ];

    expect(deriveWinnerFromSets(sets)).toBe("A");
    expect(findTiedSetNumber(sets)).toBeNull();
    expect(formatScore(sets)).toBe("21-19, 18-21, 15-12");
    expect(hasUniquePlayers(["a", "b"], ["c", "d"])).toBe(true);
    expect(hasUniquePlayers(["a", "b"], ["a", "d"])).toBe(false);
  });

  it("requires decisive scores within a best-of-three match", () => {
    expect(validateMatchSets([{ teamAPoints: 21, teamBPoints: 19 }])).toBeNull();
    expect(validateMatchSets([{ teamAPoints: 101, teamBPoints: 99 }])).toContain("too high");
    expect(
      validateMatchSets([
        { teamAPoints: 21, teamBPoints: 19 },
        { teamAPoints: 18, teamBPoints: 21 },
        { teamAPoints: 15, teamBPoints: 13 },
        { teamAPoints: 21, teamBPoints: 17 },
      ]),
    ).toContain("more than three");
    expect(validateMatchSets([{ teamAPoints: 21, teamBPoints: 20 }])).not.toBeNull();
  });
});

it("accepts completed single sets, deuce and deciding sets without treating set counts as points", () => {
  const score = (teamAPoints: number, teamBPoints: number) => ({ teamAPoints, teamBPoints });
  expect(validateMatchSets([score(11, 8)], false)).toBeNull();
  expect(validateMatchSets([score(2, 0)], false)).not.toBeNull();
  const a = score(21, 17),
    b = score(19, 21),
    final = score(16, 14);
  for (const sets of [[score(15, 0)], [score(21, 0)], [score(17, 15)], [score(22, 20)], [a, a], [a, b, final]])
    expect(validateMatchSets(sets)).toBeNull();
  for (const sets of [
    [score(2, 0)],
    [score(22, 18)],
    [score(14, 9)],
    [a, a, final],
    [b, b, final],
    [a, b, score(21, 10)],
    [score(15, 8), a],
  ])
    expect(validateMatchSets(sets)).not.toBeNull();
});
