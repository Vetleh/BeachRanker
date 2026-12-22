import type { MatchSet } from "@beach-ranker/api-client";

export type EditableScore = number | "";
export type ScoreField = "teamAPoints" | "teamBPoints";
export type EditableMatchSet = {
  teamAPoints: EditableScore;
  teamBPoints: EditableScore;
};

export function blankSet(): EditableMatchSet {
  return { teamAPoints: "", teamBPoints: "" };
}

export const emptySets = [blankSet(), blankSet()];

export function parseEditableScore(value: string): EditableScore {
  if (value.trim() === "") {
    return "";
  }
  const score = Number(value);
  return Number.isFinite(score) ? score : "";
}

export function normalizeSets(sets: EditableMatchSet[]): MatchSet[] | null {
  const scores: MatchSet[] = [];
  for (const { teamAPoints, teamBPoints } of sets) {
    if (teamAPoints === "" || teamBPoints === "") {
      return null;
    }
    scores.push({ teamAPoints, teamBPoints });
  }
  return scores;
}
export function dateFromPlayedAt(value?: string) {
  if (!value) {
    return new Date();
  }

  const parsed = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

export function toMatchPlayedAtIso(value: Date, original?: string) {
  const noon = new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate(), 12)).toISOString();
  return original && original.slice(0, 10) === noon.slice(0, 10) ? original : noon;
}
