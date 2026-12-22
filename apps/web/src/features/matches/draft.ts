import type { Match } from "../../types";
import { emptySets, type EditableMatchSet } from "./model";

export type MatchFields = {
  playedAt: string;
  teamAPlayerIds: string[];
  teamBPlayerIds: string[];
  sets: EditableMatchSet[];
  isRanked: boolean;
};

export function initialFields(match?: Match | null): MatchFields {
  const today = new Date();
  return {
    playedAt: match
      ? match.playedAt.slice(0, 10)
      : new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10),
    teamAPlayerIds: match?.teamA.map((player) => player.id) ?? ["", ""],
    teamBPlayerIds: match?.teamB.map((player) => player.id) ?? ["", ""],
    sets: match?.sets.map(({ teamAPoints, teamBPoints }) => ({ teamAPoints, teamBPoints })) ?? emptySets,
    isRanked: match?.isRanked ?? true,
  };
}

function draftKey(userId: string) {
  return `beachranker.draft.v1.${userId}`;
}

function validTeam(ids: unknown) {
  return Array.isArray(ids) && ids.length === 2 && ids.every((id) => typeof id === "string");
}

function validScore(score: unknown) {
  return score === "" || Number.isFinite(score);
}

export function readDraft(userId: string): MatchFields | null {
  try {
    const draft: MatchFields = JSON.parse(window.localStorage.getItem(draftKey(userId)) ?? "null");
    if (
      typeof draft?.playedAt === "string" &&
      /^(?:\d{4}-\d{2}-\d{2})?$/.test(draft.playedAt) &&
      typeof draft.isRanked === "boolean" &&
      validTeam(draft.teamAPlayerIds) &&
      validTeam(draft.teamBPlayerIds) &&
      Array.isArray(draft.sets) &&
      draft.sets.length >= 1 &&
      draft.sets.length <= 3 &&
      draft.sets.every((set) => validScore(set?.teamAPoints) && validScore(set?.teamBPoints))
    ) {
      return draft;
    }
  } catch {
    // Unavailable storage or malformed draft. The form can still be used.
  }
  return null;
}

export function storeDraft(userId: string, draft: MatchFields | null) {
  try {
    if (draft) window.localStorage.setItem(draftKey(userId), JSON.stringify(draft));
    else window.localStorage.removeItem(draftKey(userId));
  } catch {
    // Draft persistence is best-effort, unlike the required submission key.
  }
}
