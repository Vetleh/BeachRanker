export const loginRateLimit = {
  windowMs: 15 * 60 * 1000,
  lockMs: 15 * 60 * 1000,
  maxAttempts: 5,
} as const;

type Standing = { active: boolean; matchesPlayed: number };

/** Standings count only rated matches, not every result in a player's history. */
export function rankingStatus({ active, matchesPlayed }: Standing) {
  if (!active) return "inactive";
  if (matchesPlayed === 0) return "unplayed";
  return matchesPlayed < 5 ? "provisional" : "ranked";
}

export function hasLiveRank(player: Standing) {
  const status = rankingStatus(player);
  return status === "ranked" || status === "provisional";
}
