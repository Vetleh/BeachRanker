import type { MatchSet } from "@beach-ranker/api-client";

export const emptySets: EditableMatchSet[] = [
  { teamAPoints: "", teamBPoints: "" },
  { teamAPoints: "", teamBPoints: "" },
];

export type EditableScore = number | "";
export type ScoreField = "teamAPoints" | "teamBPoints";
export type EditableMatchSet = {
  teamAPoints: EditableScore;
  teamBPoints: EditableScore;
};

export function parseEditableScore(value: string): EditableScore {
  if (value === "") {
    return "";
  }
  const score = Number(value);
  return Number.isFinite(score) ? score : "";
}

export function normalizeSets(sets: EditableMatchSet[]): MatchSet[] | null {
  const scores: MatchSet[] = [];
  for (const { teamAPoints, teamBPoints } of sets) {
    if (teamAPoints === "" || teamBPoints === "") return null;
    scores.push({ teamAPoints, teamBPoints });
  }
  return scores;
}
