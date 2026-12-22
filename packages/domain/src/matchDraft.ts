import { deriveWinnerFromSets, validateMatchSets, type MatchSetScore } from "./matchRules.js";

type Player = { id: string; name: string; gender: string; active: boolean };
type Context = { players: readonly Player[]; viewerPlayerId: string | null; now: Date };
export type MatchDraft = {
  playedOn: string;
  teamAPlayerIds: string[];
  teamBPlayerIds: string[];
  sets: MatchSetScore[];
  isRanked: boolean;
};
export type MatchDraftError = "format" | "player" | "ambiguous" | "scores" | "outcome" | "date";

function normalize(text: string) {
  return text.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
}

function localDay(now: Date, marker?: string) {
  if (marker && /^\d/.test(marker)) {
    const date = new Date(`${marker}T12:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(marker) ? marker : null;
  }
  const yesterday = marker === "yesterday" || marker === "i går" || marker === "igår";
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - Number(yesterday));
  return new Date(day).toISOString().slice(0, 10);
}

function parseSets(text: string, ranked: boolean) {
  const sets: MatchSetScore[] = [];
  // Consume the entire score list, including separators. Never skip an incomplete or extra set.
  while (text) {
    const pair = text.match(/^(\d{1,3})(?: ?[-–—−:] ?| (?:to |til )?)(\d{1,3})(?!\d)/);
    if (!pair || sets.length === 3) return null;
    const teamAPoints = Number(pair[1]);
    const teamBPoints = Number(pair[2]);
    if (Math.max(teamAPoints, teamBPoints) <= 2) return null; // Set tally, not points.
    sets.push({ teamAPoints, teamBPoints });
    text = text.slice(pair[0].length);
    if (text) {
      const separator = text.match(/^(?:[,;.] ?| )(?:(?:and|og) )?(?=\d)/);
      if (!separator) return null;
      text = text.slice(separator[0].length);
    }
  }
  return validateMatchSets(sets, ranked) ? null : sets;
}

function resolvePlayer(name: string, active: Player[], viewerPlayerId: string | null) {
  if (["me", "i", "jeg", "meg"].includes(name)) return active.filter((player) => player.id === viewerPlayerId);
  const prefixes = name.split(" ").map((part) => part.replace(/\.$/, ""));
  if (prefixes.some((part) => !part)) return [];
  const matches = active.filter((player) => {
    const parts = normalize(player.name).split(" ");
    return prefixes.every((prefix, index) => parts[index]?.startsWith(prefix));
  });
  const exact = matches.filter((player) => normalize(player.name) === name);
  return exact.length ? exact : matches;
}

/** Scores always follow the order in which the teams were named. */
export function parseMatchDraft(
  input: string,
  { players, viewerPlayerId, now }: Context,
): { draft: MatchDraft } | { error: MatchDraftError } {
  if (input.length > 500) return { error: "format" };
  let text = normalize(input).replace(/[.!]$/, "");
  let date: string | undefined;
  let training = false;
  // Date and training markers can precede or follow the match, in either order.
  const marker =
    /today|yesterday|i dag|i går|igår|\d{4}-\d{2}-\d{2}|training|practice|trening|treningskamp|unranked|unrated|uranket|urangert/;
  const prefix = new RegExp(`^(${marker.source})[,:.]? `);
  const suffix = new RegExp(`[,.]? (${marker.source})$`);
  for (let match; (match = text.match(prefix) ?? text.match(suffix));) {
    if (/^(today|yesterday|i |igår|\d)/.test(match[1])) {
      if (date) return { error: "date" };
      date = match[1];
    } else {
      training = true;
    }
    text = match.index === 0 ? text.slice(match[0].length) : text.slice(0, -match[0].length);
  }
  const playedOn = localDay(now, date);
  if (!playedOn) return { error: "date" };
  const scoreStart = text.search(/\d/);
  if (scoreStart < 0) return { error: "scores" };
  let matchup = text
    .slice(0, scoreStart)
    .replace(/[,.:]? ?$/, "")
    .replace(/,? (?:med|with|by)(?: a score of)?$/, "");
  let scores = text.slice(scoreStart);
  // In “lost 17 to 21 to …”, only the connector after the last digit introduces the opponents.
  const inline = scores.match(/^(.*\d),? ((?:mot|over|for|against|to|vs\.?|versus) [^\d]+)$/);
  if (inline && / (?:vant|tapte|won|lost)$/.test(matchup)) {
    scores = inline[1];
    matchup += ` ${inline[2]}`;
  }
  const teams = matchup.split(
    / (vant (?:mot|over)|slo|tapte (?:mot|for)|mot|beat|won (?:against|over|vs\.?|versus)|lost (?:to|against|vs\.?|versus)|against|vs\.?|versus) /,
  );
  if (teams.length !== 3) return { error: "format" };
  const [first, outcome, second] = teams;
  const partners = / (?:and|og) | ?[&+/] ?/;
  const teamA = first.split(partners);
  const teamB = second.split(partners);
  if (teamA.length !== 2 || teamB.length !== 2) return { error: "format" };

  const active = players.filter((player) => player.active);
  const lineup: Player[] = [];
  for (const name of [...teamA, ...teamB]) {
    const matches = resolvePlayer(name, active, viewerPlayerId);
    if (!matches.length) return { error: "player" };
    if (matches.length > 1) return { error: "ambiguous" };
    lineup.push(matches[0]);
  }

  if (new Set(lineup.map((player) => player.id)).size !== 4) return { error: "player" };
  const isRanked = !training && new Set(lineup.map((player) => player.gender)).size === 1;
  const sets = parseSets(scores, isRanked);
  const winner = sets && deriveWinnerFromSets(sets);
  if (!sets || !winner) return { error: "scores" };
  if ((winner === "A" && /^(lost|tapte)/.test(outcome)) || (winner === "B" && /^(beat|won|vant|slo)/.test(outcome))) {
    return { error: "outcome" };
  }
  return {
    draft: {
      playedOn,
      teamAPlayerIds: lineup.slice(0, 2).map((player) => player.id),
      teamBPlayerIds: lineup.slice(2).map((player) => player.id),
      sets,
      isRanked,
    },
  };
}
