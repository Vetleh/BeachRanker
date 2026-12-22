import type { Match } from "@beach-ranker/api-client";

export function mergeMatches(current: Match[], next: Match[]) {
  const existing = new Set(current.map((match) => match.id));
  const merged = [...current];
  for (const match of next) {
    if (existing.has(match.id)) continue;
    existing.add(match.id);
    merged.push(match);
  }
  return merged;
}
