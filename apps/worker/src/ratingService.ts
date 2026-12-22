import { hasLiveRank } from "@beach-ranker/domain";
import {
  listMatches,
  findMatch,
  loadReplayWindow,
  clearReplayWindow,
  listPlayers,
  listSetsForMatches,
  listSnapshots,
  snapshotsForMatches,
  prepareMatchInsert,
  prepareMatchDelete,
  prepareMatchUpdate,
  prepareAuditLog,
  snapshotStatements,
} from "./db";
import type { D1Database } from "./env";
import { calculateElo, STARTING_RATING } from "./elo";
import { ApiError } from "./http";
import type { MatchInput, TeamSide, MatchPageQuery, MatchRow, MatchSet, PlayerGender, RatingSnapshot } from "./types";

export async function recalculateRatings(db: D1Database) {
  const [matches, players] = await Promise.all([listMatches(db), listPlayers(db)]);
  await db.batch([
    db.prepare("DELETE FROM rating_snapshots"),
    ...snapshotStatements(db, replay(matches.reverse(), players)),
  ]);
}

type ReplayRow = Omit<
  MatchRow,
  | "enteredByUserId"
  | "enteredByDisplayName"
  | "teamAPlayer1Name"
  | "teamAPlayer2Name"
  | "teamBPlayer1Name"
  | "teamBPlayer2Name"
>;
type Roster = Awaited<ReturnType<typeof listPlayers>>;
function replay(matches: ReplayRow[], players: Roster, ratings = new Map<string, number>()) {
  for (const player of players) if (!ratings.has(player.id)) ratings.set(player.id, player.initialRating);
  const snapshots: RatingSnapshot[] = [];

  for (const match of matches) {
    if (!isRatedMatch(match)) {
      continue;
    }

    const teamA = [match.teamAPlayer1Id, match.teamAPlayer2Id].map((id) => ({
      id,
      rating: ratings.get(id) ?? STARTING_RATING,
    }));
    const teamB = [match.teamBPlayer1Id, match.teamBPlayer2Id].map((id) => ({
      id,
      rating: ratings.get(id) ?? STARTING_RATING,
    }));
    const results = calculateElo({
      teamA,
      teamB,
      winningTeam: match.winningTeam,
      isTiebreak: match.isTiebreak === 1,
    });
    snapshots.push(...results.map((result) => ({ matchId: match.id, ...result })));
    results.forEach((result) => ratings.set(result.playerId, result.postRating));
  }

  return snapshots;
}

type Change =
  | { action: "DELETE"; id: string }
  | ({ input: MatchInput; winningTeam: TeamSide } & ({ action: "CREATE" } | { action: "UPDATE"; id: string }));

function compareOrder(
  a: Pick<MatchRow, "playedAt" | "createdAt" | "id">,
  b: Pick<MatchRow, "playedAt" | "createdAt" | "id">,
) {
  for (const field of ["playedAt", "createdAt", "id"] as const) {
    if (a[field] !== b[field]) return a[field] < b[field] ? -1 : 1;
  }
  return 0;
}

async function prepareChange(db: D1Database, actor: string, change: Change) {
  if (change.action === "CREATE") {
    const insert = await prepareMatchInsert(db, change.input, change.winningTeam, actor);
    const key = { id: insert.matchId, playedAt: change.input.playedAt, createdAt: insert.createdAt };
    return { key, start: key, statements: insert.statements };
  }
  const original = await findMatch(db, change.id);
  if (!original) throw new ApiError(404, "Match not found");
  if (change.action === "DELETE")
    return { key: original, start: original, statements: [prepareMatchDelete(db, change.id)] };
  const key = { id: change.id, createdAt: original.createdAt, playedAt: change.input.playedAt };
  return {
    key,
    start: compareOrder(key, original) < 0 ? key : original,
    statements: prepareMatchUpdate(db, change.id, change.input, change.winningTeam),
  };
}

// Called under the rating write lock. Project the post-edit match order before
// executing anything so score, receipt, Elo and audit all commit in one D1 batch.
export async function recordMatchChange(db: D1Database, actorUserId: string, change: Change) {
  const { key, start, statements } = await prepareChange(db, actorUserId, change);
  const { id: matchId } = key;
  const [{ matches, ratings }, players] = await Promise.all([loadReplayWindow(db, start), listPlayers(db)]);
  const ordered: ReplayRow[] = matches.filter((row) => row.id !== matchId);
  if (change.action !== "DELETE") {
    const { input, winningTeam } = change;
    const [a, b, c, d] = [...input.teamAPlayerIds, ...input.teamBPlayerIds];
    const gender = (id: string) => players.find((p) => p.id === id)!.gender;
    ordered.push({
      id: matchId,
      playedAt: input.playedAt,
      createdAt: key.createdAt,
      winningTeam,
      isRanked: input.isRanked === false ? 0 : 1,
      isTiebreak: input.sets.length === 3 ? 1 : 0,
      teamAPlayer1Id: a,
      teamAPlayer2Id: b,
      teamBPlayer1Id: c,
      teamBPlayer2Id: d,
      teamAPlayer1Gender: gender(a),
      teamAPlayer2Gender: gender(b),
      teamBPlayer1Gender: gender(c),
      teamBPlayer2Gender: gender(d),
    });
  }
  await db.batch([
    ...(matches.length ? [clearReplayWindow(db, start)] : []),
    ...statements,
    ...snapshotStatements(db, replay(ordered.sort(compareOrder), players, ratings)),
    prepareAuditLog(db, { actorUserId, action: change.action, entityType: "MATCH", entityId: matchId }),
  ]);
  return matchId;
}

export async function getRankings(db: D1Database) {
  const [players, snapshots, matches] = await Promise.all([listPlayers(db), listSnapshots(db), listMatches(db)]);
  const rows = players.map((player) => ({
    ...player,
    rating: player.initialRating,
    rank: 0,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    recentDelta: 0,
    recentResults: [] as ("W" | "L")[],
  }));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ratedMatches = matches.filter(isRatedMatch);
  const ratedIds = new Set(ratedMatches.map((match) => match.id));
  for (const snapshot of snapshots) {
    const row = byId.get(snapshot.playerId);
    if (row && ratedIds.has(snapshot.matchId)) {
      row.rating = snapshot.postRating;
      row.recentDelta = snapshot.delta;
    }
  }

  // Matches arrive newest first. Display the last five from left to right, newest last.
  for (const match of ratedMatches) {
    const teamA = [match.teamAPlayer1Id, match.teamAPlayer2Id];
    for (const id of [...teamA, match.teamBPlayer1Id, match.teamBPlayer2Id]) {
      const row = byId.get(id);
      if (!row) continue;
      const won = teamA.includes(id) === (match.winningTeam === "A");
      row.matchesPlayed++;
      if (won) row.wins++;
      else row.losses++;
      if (row.recentResults.length < 5) row.recentResults.unshift(won ? "W" : "L");
    }
  }

  rows.sort(
    (left, right) =>
      left.gender.localeCompare(right.gender) ||
      Number(hasLiveRank(right)) - Number(hasLiveRank(left)) ||
      right.rating - left.rating ||
      left.name.localeCompare(right.name),
  );
  let divisionStart = 0;
  rows.forEach((row, index) => {
    if (!hasLiveRank(row)) return;
    const previous = rows[index - 1];
    if (previous?.gender !== row.gender) divisionStart = index;
    row.rank = index > divisionStart && previous.rating === row.rating ? previous.rank : index - divisionStart + 1;
  });
  return rows;
}

export async function getPlayerInsights(db: D1Database, playerId: string) {
  const [players, matches, snapshots] = await Promise.all([listPlayers(db), listMatches(db), listSnapshots(db)]);
  const player = players.find((candidate) => candidate.id === playerId);
  if (!player) {
    return null;
  }

  const snapshotsByMatch = new Map<string, RatingSnapshot[]>();
  snapshots.forEach((snapshot) => {
    const matchSnapshots = snapshotsByMatch.get(snapshot.matchId) ?? [];
    matchSnapshots.push(snapshot);
    snapshotsByMatch.set(snapshot.matchId, matchSnapshots);
  });

  const ratedMatches = matches.filter((match) => isRatedMatch(match) && includesPlayer(match, playerId)).reverse();
  const ratingHistory = ratedMatches.flatMap((match) => {
    const snapshot = snapshotsByMatch.get(match.id)?.find((candidate) => candidate.playerId === playerId);
    return snapshot
      ? [{ matchId: match.id, playedAt: match.playedAt, rating: snapshot.postRating, delta: snapshot.delta }]
      : [];
  });
  const headToHead = new Map<string, { playerId: string; playerName: string; wins: number; losses: number }>();

  ratedMatches.forEach((match) => {
    const targetOnTeamA = [match.teamAPlayer1Id, match.teamAPlayer2Id].includes(playerId);
    const opponents = targetOnTeamA
      ? [
          { id: match.teamBPlayer1Id, name: match.teamBPlayer1Name },
          { id: match.teamBPlayer2Id, name: match.teamBPlayer2Name },
        ]
      : [
          { id: match.teamAPlayer1Id, name: match.teamAPlayer1Name },
          { id: match.teamAPlayer2Id, name: match.teamAPlayer2Name },
        ];
    const won = (targetOnTeamA && match.winningTeam === "A") || (!targetOnTeamA && match.winningTeam === "B");

    opponents.forEach((opponent) => {
      const record = headToHead.get(opponent.id) ?? {
        playerId: opponent.id,
        playerName: opponent.name,
        wins: 0,
        losses: 0,
      };
      if (won) {
        record.wins += 1;
      } else {
        record.losses += 1;
      }
      headToHead.set(opponent.id, record);
    });
  });

  return {
    summary: {
      currentRating: ratingHistory.at(-1)?.rating ?? player.initialRating,
      peakRating: Math.max(player.initialRating, ...ratingHistory.map((point) => point.rating)),
      ratedMatches: ratingHistory.length,
    },
    ratingHistory,
    headToHead: [...headToHead.values()]
      .map((record) => ({ ...record, matchesPlayed: record.wins + record.losses }))
      .sort(
        (left, right) =>
          right.matchesPlayed - left.matchesPlayed ||
          right.wins - left.wins ||
          left.playerName.localeCompare(right.playerName),
      ),
  };
}

export async function formatMatch(db: D1Database, match: MatchRow) {
  const [formatted] = await formatMatches(db, [match]);
  return formatted;
}

async function formatMatches(db: D1Database, matches: MatchRow[]) {
  // D1 permits 100 bound parameters per query; each lookup binds one per match.
  const batches = [];
  for (let i = 0; i < matches.length; i += 100) {
    batches.push(formatMatchBatch(db, matches.slice(i, i + 100)));
  }
  return (await Promise.all(batches)).flat();
}

async function formatMatchBatch(db: D1Database, matches: MatchRow[]) {
  const matchIds = matches.map((match) => match.id);
  const [sets, snapshots] = await Promise.all([listSetsForMatches(db, matchIds), snapshotsForMatches(db, matchIds)]);
  const setsByMatch = new Map<string, MatchSetRow[]>();
  const snapshotsByMatch = new Map<string, RatingSnapshot[]>();
  sets.forEach((set) => {
    const matchSets = setsByMatch.get(set.matchId) ?? [];
    matchSets.push(set);
    setsByMatch.set(set.matchId, matchSets);
  });
  snapshots.forEach((snapshot) => {
    const matchSnapshots = snapshotsByMatch.get(snapshot.matchId) ?? [];
    matchSnapshots.push(snapshot);
    snapshotsByMatch.set(snapshot.matchId, matchSnapshots);
  });

  return matches.map((match) =>
    formatMatchData(match, setsByMatch.get(match.id) ?? [], snapshotsByMatch.get(match.id) ?? []),
  );
}

function formatMatchData(match: MatchRow, sets: MatchSetRow[], snapshots: RatingSnapshot[]) {
  const rated = isRatedMatch(match);
  const ratingSnapshots = rated ? snapshots : [];
  return {
    id: match.id,
    playedAt: match.playedAt,
    winningTeam: match.winningTeam,
    isTiebreak: match.isTiebreak === 1,
    isRanked: match.isRanked !== 0,
    rated,
    teamA: [
      { id: match.teamAPlayer1Id, name: match.teamAPlayer1Name, deltaFor: ratingSnapshots },
      { id: match.teamAPlayer2Id, name: match.teamAPlayer2Name, deltaFor: ratingSnapshots },
    ].map(formatMatchPlayer),
    teamB: [
      { id: match.teamBPlayer1Id, name: match.teamBPlayer1Name, deltaFor: ratingSnapshots },
      { id: match.teamBPlayer2Id, name: match.teamBPlayer2Name, deltaFor: ratingSnapshots },
    ].map(formatMatchPlayer),
    sets: sets.map(({ matchId: _matchId, ...set }) => set),
    enteredBy: {
      id: match.enteredByUserId,
      displayName: match.enteredByDisplayName,
    },
  };
}

export async function getMatchesForPlayer(db: D1Database, playerId: string, page: MatchPageQuery) {
  return getMatches(db, page, playerId);
}

export async function getMatches(db: D1Database, page: MatchPageQuery, playerId?: string) {
  const rows = await listMatches(db, playerId, { ...page, limit: page.limit + 1 });
  return {
    matches: await formatMatches(db, rows.slice(0, page.limit)),
    hasMore: rows.length > page.limit,
  };
}

function formatMatchPlayer(player: { id: string; name: string; deltaFor: RatingSnapshot[] }) {
  return {
    id: player.id,
    name: player.name,
    delta: player.deltaFor.find((snapshot) => snapshot.playerId === player.id)?.delta ?? 0,
  };
}

function isRatedMatch(match: ReplayRow) {
  if (match.isRanked === 0) {
    return false;
  }
  const genders: PlayerGender[] = [
    match.teamAPlayer1Gender ?? "MEN",
    match.teamAPlayer2Gender ?? "MEN",
    match.teamBPlayer1Gender ?? "MEN",
    match.teamBPlayer2Gender ?? "MEN",
  ];
  return genders.every((gender) => gender === genders[0]);
}

function includesPlayer(match: MatchRow, playerId: string) {
  return [match.teamAPlayer1Id, match.teamAPlayer2Id, match.teamBPlayer1Id, match.teamBPlayer2Id].includes(playerId);
}

type MatchSetRow = Required<Pick<MatchSet, "id" | "setNumber" | "teamAPoints" | "teamBPoints">> & {
  matchId: string;
};
