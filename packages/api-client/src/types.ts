export type Role = "ADMIN" | "PLAYER";
export type TeamSide = "A" | "B";
export type PlayerGender = "MEN" | "WOMEN";

export type User = {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  active: boolean;
};

export type Player = {
  id: string;
  name: string;
  active: boolean;
  initialRating: number;
  gender: PlayerGender;
};

export type Ranking = Player & {
  /** One-based competition rank in the division, or zero for an unranked profile. */
  rank: number;
  rating: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  recentDelta: number;
  recentResults?: ("W" | "L")[];
};

export type RatingHistoryPoint = {
  matchId: string;
  playedAt: string;
  rating: number;
  delta: number;
};

export type HeadToHeadRecord = {
  playerId: string;
  playerName: string;
  wins: number;
  losses: number;
  matchesPlayed: number;
};

export type PlayerInsights = {
  summary: {
    currentRating: number;
    peakRating: number;
    ratedMatches: number;
  };
  ratingHistory: RatingHistoryPoint[];
  headToHead: HeadToHeadRecord[];
};

export type MatchSet = {
  id?: string;
  setNumber?: number;
  teamAPoints: number;
  teamBPoints: number;
};

export type MatchPlayer = {
  id: string;
  name: string;
  delta: number;
};

export type Match = {
  id: string;
  playedAt: string;
  winningTeam: TeamSide;
  isTiebreak: boolean;
  isRanked: boolean;
  rated: boolean;
  teamA: MatchPlayer[];
  teamB: MatchPlayer[];
  sets: MatchSet[];
  enteredBy: {
    id: string;
    displayName: string;
  };
};

export type MatchPayload = {
  playedAt: string;
  teamAPlayerIds: string[];
  teamBPlayerIds: string[];
  sets: MatchSet[];
  isTiebreak: boolean;
  isRanked?: boolean;
};

export type CreateUserPayload = {
  email: string;
  displayName: string;
  password: string;
  role: Role;
  playerId?: string;
};
