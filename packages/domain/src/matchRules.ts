import type { TeamSide } from "./elo.js";

export type MatchSetScore = {
  teamAPoints: number;
  teamBPoints: number;
};

export function validateMatchSets(sets: MatchSetScore[], ranked = true): string | null {
  if (sets.length === 0) {
    return "A match must contain at least one set.";
  }
  if (sets.length > 3) {
    return "A match cannot contain more than three sets.";
  }

  for (const [index, set] of sets.entries()) {
    const high = Math.max(set.teamAPoints, set.teamBPoints);
    const low = Math.min(set.teamAPoints, set.teamBPoints);

    if (!Number.isInteger(set.teamAPoints) || !Number.isInteger(set.teamBPoints) || low < 0) {
      return `Set ${index + 1} must contain whole, non-negative scores.`;
    }
    if (high > 100) {
      return `Set ${index + 1} scores are too high.`;
    }
    if (set.teamAPoints === set.teamBPoints || high - low < 2) {
      return `Set ${index + 1} must have a winner by at least two points.`;
    }
    // Unranked single-set drills may use a custom target, not a match total.
    if (!ranked && sets.length === 1 && high >= 3) continue;
    const complete = (target: number) => high === target || (high > target && high - low === 2);
    if (!complete(index === 2 ? 15 : 21) && !(sets.length === 1 && complete(15))) {
      return `Set ${index + 1} must end at the target score or after a two-point deuce win.`;
    }
  }
  if (sets.length === 3 && deriveWinnerFromSets(sets.slice(0, 2)) !== null) {
    return "A third set is only played after splitting the first two sets.";
  }

  return null;
}

export function deriveWinnerFromSets(sets: MatchSetScore[]): TeamSide | null {
  let teamAWins = 0;
  let teamBWins = 0;

  for (const set of sets) {
    if (set.teamAPoints === set.teamBPoints) {
      continue;
    }
    if (set.teamAPoints > set.teamBPoints) {
      teamAWins += 1;
    } else {
      teamBWins += 1;
    }
  }

  if (teamAWins === teamBWins) {
    return null;
  }

  return teamAWins > teamBWins ? "A" : "B";
}

export function findTiedSetNumber(sets: MatchSetScore[]) {
  const tiedSetIndex = sets.findIndex((set) => set.teamAPoints === set.teamBPoints);
  return tiedSetIndex === -1 ? null : tiedSetIndex + 1;
}

export function hasUniquePlayers(teamAPlayerIds: string[], teamBPlayerIds: string[]) {
  const playerIds = [...teamAPlayerIds, ...teamBPlayerIds];
  return new Set(playerIds).size === playerIds.length;
}

export function formatScore(sets: MatchSetScore[]) {
  return sets.map((set) => `${set.teamAPoints}-${set.teamBPoints}`).join(", ");
}

/** Keep the first player fixed and cycle through all three possible partnerships. */
export function rotatePartners(playerIds: readonly string[]) {
  if (playerIds.length !== 4 || playerIds.includes("") || new Set(playerIds).size !== 4) return null;
  const [first, partner, opponent, other] = playerIds;
  return { teamAPlayerIds: [first, opponent], teamBPlayerIds: [other, partner] };
}

/** Advisory only: the same four players may play several matches on a given day. */
export function hasSameDayLineup(
  matches: { id: string; playedAt: string; teamA: { id: string }[]; teamB: { id: string }[] }[],
  playedOn: string,
  playerIds: string[],
  editingId?: string,
) {
  const selected = new Set(playerIds);
  if (selected.size !== 4 || selected.has("")) return false;
  return matches.some((match) => {
    if (match.id === editingId || match.playedAt.slice(0, 10) !== playedOn) return false;
    const lineup = [...match.teamA, ...match.teamB].map((player) => player.id);
    return new Set(lineup).size === 4 && lineup.every((id) => selected.has(id));
  });
}
