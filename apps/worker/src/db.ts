import { base64UrlEncode, createId, nowIso } from "./crypto";
import type { D1Database, D1PreparedStatement } from "./env";
import { STARTING_RATING } from "./elo";
import { ApiError } from "./http";
import type {
  MatchInput,
  MatchPageQuery,
  MatchRow,
  MatchSet,
  Player,
  PlayerGender,
  RatingSnapshot,
  User,
} from "./types";

export async function findUserByEmail(db: D1Database, email: string) {
  return db
    .prepare("SELECT id, email, displayName, passwordHash, role, active FROM users WHERE email = ?")
    .bind(email.trim().toLowerCase())
    .first<User>();
}

export async function listPlayers(db: D1Database) {
  const { results } = await db
    .prepare("SELECT id, name, active, initialRating, gender, userId FROM players ORDER BY name ASC")
    .all<Player>();
  return results.map(formatPlayer);
}

export async function findPlayerByUserId(db: D1Database, userId: string) {
  return db
    .prepare("SELECT id, name, active, initialRating, gender, userId FROM players WHERE userId = ?")
    .bind(userId)
    .first<Player>();
}

export async function createPlayer(
  db: D1Database,
  input: { name: string; active?: boolean; initialRating?: number; gender: PlayerGender },
) {
  const player = {
    id: createId(),
    name: input.name,
    active: input.active === false ? 0 : 1,
    initialRating: input.initialRating ?? STARTING_RATING,
    gender: input.gender,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  await db
    .prepare(
      "INSERT INTO players (id, name, active, initialRating, gender, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      player.id,
      player.name,
      player.active,
      player.initialRating,
      player.gender,
      player.createdAt,
      player.updatedAt,
    )
    .run();
  return formatPlayer(player);
}

export async function createUser(
  db: D1Database,
  input: { email: string; displayName: string; passwordHash: string; role: string; playerId?: string },
) {
  if (input.playerId) {
    const player = await db
      .prepare("SELECT id, active, userId FROM players WHERE id = ?")
      .bind(input.playerId)
      .first<{ id: string; active: number; userId?: string | null }>();
    if (!player) {
      throw new ApiError(400, "Linked player not found");
    }
    if (player.active !== 1) {
      throw new ApiError(400, "Linked player must be active");
    }
    if (player.userId) {
      throw new ApiError(409, "Player is already linked to a user");
    }
  }

  const user = {
    id: createId(),
    email: input.email,
    displayName: input.displayName,
    passwordHash: input.passwordHash,
    role: input.role,
    active: 1,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  await db.batch([
    db
      .prepare(
        "INSERT INTO users (id, email, displayName, passwordHash, role, active, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        user.id,
        user.email,
        user.displayName,
        user.passwordHash,
        user.role,
        user.active,
        user.createdAt,
        user.updatedAt,
      ),
    ...(input.playerId
      ? [
          db
            .prepare("UPDATE players SET userId = ?, updatedAt = ? WHERE id = ? AND userId IS NULL")
            .bind(user.id, nowIso(), input.playerId),
        ]
      : []),
  ]);
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    active: true,
  };
}

export async function updatePlayer(db: D1Database, playerId: string, input: { name?: string; active?: boolean }) {
  const current = await db
    .prepare("SELECT id, name, active, initialRating, gender, userId FROM players WHERE id = ?")
    .bind(playerId)
    .first<Player>();
  if (!current) {
    return null;
  }
  const next = {
    name: input.name ?? current.name,
    active: input.active === undefined ? current.active : input.active ? 1 : 0,
  };
  await db
    .prepare("UPDATE players SET name = ?, active = ?, updatedAt = ? WHERE id = ?")
    .bind(next.name, next.active, nowIso(), playerId)
    .run();
  return formatPlayer({ ...current, ...next });
}

export async function updateUserPassword(db: D1Database, userId: string, passwordHash: string) {
  await db
    .prepare("UPDATE users SET passwordHash = ?, sessionVersion = sessionVersion + 1, updatedAt = ? WHERE id = ?")
    .bind(passwordHash, nowIso(), userId)
    .run();
  return db
    .prepare("SELECT id, email, displayName, passwordHash, role, active, sessionVersion FROM users WHERE id = ?")
    .bind(userId)
    .first<User>();
}

export async function revokeUserSessions(db: D1Database, userId: string) {
  await db
    .prepare("UPDATE users SET sessionVersion = sessionVersion + 1, updatedAt = ? WHERE id = ?")
    .bind(nowIso(), userId)
    .run();
}

export async function countActivePlayers(db: D1Database, playerIds: string[]) {
  const placeholders = playerIds.map(() => "?").join(", ");
  const row = await db
    .prepare(`SELECT COUNT(*) as count FROM players WHERE active = 1 AND id IN (${placeholders})`)
    .bind(...playerIds)
    .first<{ count: number }>();
  return Number(row?.count ?? 0);
}

export async function createMatch(db: D1Database, input: MatchInput, winningTeam: "A" | "B", enteredByUserId: string) {
  const { matchId, statements } = await prepareMatchInsert(db, input, winningTeam, enteredByUserId);
  await db.batch(statements);
  return matchId;
}

export async function prepareMatchInsert(
  db: D1Database,
  input: MatchInput,
  winningTeam: "A" | "B",
  enteredByUserId: string,
) {
  const matchId = createId();
  const isTiebreak = input.isTiebreak ?? input.sets.length >= 3;
  const isRanked = input.isRanked ?? true;
  const timestamp = nowIso();

  const statements = [
    db
      .prepare(
        "INSERT INTO matches (id, playedAt, winningTeam, isTiebreak, isRanked, enteredByUserId, teamAPlayer1Id, teamAPlayer2Id, teamBPlayer1Id, teamBPlayer2Id, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        matchId,
        input.playedAt,
        winningTeam,
        isTiebreak ? 1 : 0,
        isRanked ? 1 : 0,
        enteredByUserId,
        input.teamAPlayerIds[0],
        input.teamAPlayerIds[1],
        input.teamBPlayerIds[0],
        input.teamBPlayerIds[1],
        timestamp,
        timestamp,
      ),
    ...(input.idempotencyKey
      ? [
          db
            .prepare("INSERT INTO match_idempotency (key, userId, matchId, requestHash) VALUES (?, ?, ?, ?)")
            .bind(input.idempotencyKey, enteredByUserId, matchId, await requestHash(input)),
        ]
      : []),
    ...input.sets.map((set, index) => insertSetStatement(db, matchId, index + 1, set)),
  ];
  return { matchId, createdAt: timestamp, statements };
}

async function requestHash(input: MatchInput) {
  const payload = JSON.stringify([
    input.playedAt,
    input.teamAPlayerIds,
    input.teamBPlayerIds,
    input.sets.map((s) => [s.teamAPoints, s.teamBPoints]),
    input.isRanked ?? true,
  ]);
  return base64UrlEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload))));
}

export async function findMatchIdByIdempotencyKey(db: D1Database, userId: string, key: string, input: MatchInput) {
  const receipt = await db
    .prepare("SELECT matchId, requestHash FROM match_idempotency WHERE key = ? AND userId = ?")
    .bind(key, userId)
    .first<{ matchId: string | null; requestHash: string | null }>();
  if (!receipt) return null;
  if (!receipt.matchId || receipt.requestHash !== (await requestHash(input)))
    throw new ApiError(409, "Submission key already used for a different or deleted match");
  return receipt.matchId;
}

export function prepareMatchUpdate(db: D1Database, matchId: string, input: MatchInput, winningTeam: "A" | "B") {
  const isTiebreak = input.isTiebreak ?? input.sets.length >= 3;
  const isRanked = input.isRanked ?? true;
  return [
    db
      .prepare(
        "UPDATE matches SET playedAt = ?, winningTeam = ?, isTiebreak = ?, isRanked = ?, teamAPlayer1Id = ?, teamAPlayer2Id = ?, teamBPlayer1Id = ?, teamBPlayer2Id = ?, updatedAt = ? WHERE id = ?",
      )
      .bind(
        input.playedAt,
        winningTeam,
        isTiebreak ? 1 : 0,
        isRanked ? 1 : 0,
        input.teamAPlayerIds[0],
        input.teamAPlayerIds[1],
        input.teamBPlayerIds[0],
        input.teamBPlayerIds[1],
        nowIso(),
        matchId,
      ),
    db.prepare("DELETE FROM match_sets WHERE matchId = ?").bind(matchId),
    ...input.sets.map((set, index) => insertSetStatement(db, matchId, index + 1, set)),
  ];
}

export function prepareMatchDelete(db: D1Database, matchId: string) {
  return db.prepare("DELETE FROM matches WHERE id = ?").bind(matchId);
}

type AuditEntry = { actorUserId: string; action: string; entityType: string; entityId: string };
export async function addAuditLog(db: D1Database, input: AuditEntry) {
  await prepareAuditLog(db, input).run();
}
export function prepareAuditLog(db: D1Database, input: AuditEntry) {
  return db
    .prepare("INSERT INTO audit_log (id, actorUserId, action, entityType, entityId) VALUES (?, ?, ?, ?, ?)")
    .bind(createId(), input.actorUserId, input.action, input.entityType, input.entityId);
}

export async function listAuditLog(db: D1Database) {
  const { results } = await db
    .prepare(
      "SELECT a.id, a.actorUserId, a.action, a.entityType, a.entityId, a.createdAt, u.displayName as actorDisplayName FROM audit_log a JOIN users u ON u.id = a.actorUserId ORDER BY a.createdAt DESC LIMIT 200",
    )
    .all();
  return results;
}

export async function listMatches(db: D1Database, playerId?: string, page?: MatchPageQuery) {
  const conditions: string[] = [];
  const bindValues: (string | number)[] = [];
  if (playerId) {
    conditions.push("? IN (m.teamAPlayer1Id, m.teamAPlayer2Id, m.teamBPlayer1Id, m.teamBPlayer2Id)");
    bindValues.push(playerId);
  }
  if (page?.search) {
    // SQLite lower() only folds ASCII. Match the roster in JS, not the paginated history.
    const term = page.search.toLowerCase();
    const ids = (await listPlayers(db))
      .filter((player) => player.name.toLowerCase().includes(term))
      .map((player) => player.id);
    if (!ids.length) return [];
    conditions.push(`EXISTS (SELECT 1 FROM json_each(?) WHERE value IN
      (m.teamAPlayer1Id, m.teamAPlayer2Id, m.teamBPlayer1Id, m.teamBPlayer2Id))`);
    bindValues.push(JSON.stringify(ids));
  }
  if (page?.fromDate) {
    conditions.push("m.playedAt >= ?");
    bindValues.push(page.fromDate);
  }
  if (page?.toDate) {
    conditions.push("substr(m.playedAt, 1, 10) <= ?");
    bindValues.push(page.toDate);
  }
  if (page?.rating) {
    // Mirror isRatedMatch: mixed divisions are never rated, even with the flag set.
    conditions.push(
      "(m.isRanked <> 0 AND p1.gender = p2.gender AND p1.gender = p3.gender AND p1.gender = p4.gender) = ?",
    );
    bindValues.push(page.rating === "rated" ? 1 : 0);
  }
  const pagination = page ? " LIMIT ? OFFSET ?" : "";
  const statement = db.prepare(
    `${matchSelect}
      ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
      ORDER BY m.playedAt DESC, m.createdAt DESC, m.id DESC${pagination}`,
  );
  if (page) bindValues.push(page.limit, page.offset);
  const { results } =
    bindValues.length > 0 ? await statement.bind(...bindValues).all<MatchRow>() : await statement.all<MatchRow>();
  return results;
}

const matchSelect = `SELECT
        m.id,
        m.playedAt,
        m.createdAt,
        m.winningTeam,
        m.isTiebreak,
        m.isRanked,
        m.enteredByUserId,
        m.teamAPlayer1Id,
        m.teamAPlayer2Id,
        m.teamBPlayer1Id,
        m.teamBPlayer2Id,
        p1.name as teamAPlayer1Name,
        p2.name as teamAPlayer2Name,
        p3.name as teamBPlayer1Name,
        p4.name as teamBPlayer2Name,
        p1.gender as teamAPlayer1Gender,
        p2.gender as teamAPlayer2Gender,
        p3.gender as teamBPlayer1Gender,
        p4.gender as teamBPlayer2Gender,
        u.displayName as enteredByDisplayName
      FROM matches m
      JOIN players p1 ON p1.id = m.teamAPlayer1Id
      JOIN players p2 ON p2.id = m.teamAPlayer2Id
      JOIN players p3 ON p3.id = m.teamBPlayer1Id
      JOIN players p4 ON p4.id = m.teamBPlayer2Id
      JOIN users u ON u.id = m.enteredByUserId`;
export function findMatch(db: D1Database, id: string) {
  return db.prepare(`${matchSelect} WHERE m.id = ?`).bind(id).first<MatchRow>();
}

export async function findDuplicateMatch(db: D1Database, input: MatchInput) {
  const day = input.playedAt.slice(0, 10);
  const { teamAPlayerIds: teamA, teamBPlayerIds: teamB } = input;
  // Keep the date range indexable. Order by submission, not the time the game was played.
  const { results } = await db
    .prepare(
      `${matchSelect}
       WHERE ? IN (m.teamAPlayer1Id, m.teamAPlayer2Id, m.teamBPlayer1Id, m.teamBPlayer2Id)
         AND m.playedAt >= ? AND m.playedAt < ?
       ORDER BY m.createdAt DESC, m.rowid DESC`,
    )
    .bind(teamA[0], day, `${day}T24`)
    .all<MatchRow>();

  const samePair = (pair: string[], first: string, second: string) =>
    (pair[0] === first && pair[1] === second) || (pair[0] === second && pair[1] === first);
  const candidates = results.filter((row) => {
    const [a, b] = teamA.includes(row.teamAPlayer1Id) ? [teamA, teamB] : [teamB, teamA];
    return samePair(a, row.teamAPlayer1Id, row.teamAPlayer2Id) && samePair(b, row.teamBPlayer1Id, row.teamBPlayer2Id);
  });
  // D1 accepts up to 100 bound match IDs per query.
  for (let i = 0; i < candidates.length; i += 100) {
    const batch = candidates.slice(i, i + 100);
    const sets = await listSetsForMatches(
      db,
      batch.map((row) => row.id),
    );
    for (const row of batch) {
      const scores = sets.filter((set) => set.matchId === row.id);
      if (scores.length !== input.sets.length) continue;
      const flipped = teamB.includes(row.teamAPlayer1Id);
      const sameScores = scores.every(({ teamAPoints, teamBPoints }, index) => {
        const expected = input.sets[index];
        return flipped
          ? teamAPoints === expected.teamBPoints && teamBPoints === expected.teamAPoints
          : teamAPoints === expected.teamAPoints && teamBPoints === expected.teamBPoints;
      });
      if (sameScores) return row;
    }
  }
  return null;
}

type OrderKey = Pick<MatchRow, "playedAt" | "createdAt" | "id">;
export async function loadReplayWindow(db: D1Database, start: OrderKey) {
  const key = [start.playedAt, start.createdAt, start.id];
  const [matches, before] = await Promise.all([
    db
      .prepare(`${matchSelect} WHERE (m.playedAt,m.createdAt,m.id) >= (?,?,?) ORDER BY m.playedAt,m.createdAt,m.id`)
      .bind(...key)
      .all<MatchRow>(),
    db
      .prepare(
        `SELECT playerId, postRating FROM (
           SELECT rs.playerId, rs.postRating, ROW_NUMBER() OVER (
             PARTITION BY rs.playerId ORDER BY m.playedAt DESC, m.createdAt DESC, m.id DESC
           ) AS position
           FROM rating_snapshots rs JOIN matches m ON m.id = rs.matchId
           WHERE (m.playedAt,m.createdAt,m.id) < (?,?,?)
         ) WHERE position = 1`,
      )
      .bind(...key)
      .all<{ playerId: string; postRating: number }>(),
  ]);
  return { matches: matches.results, ratings: new Map(before.results.map((row) => [row.playerId, row.postRating])) };
}

export function clearReplayWindow(db: D1Database, start: OrderKey) {
  return db
    .prepare(
      "DELETE FROM rating_snapshots WHERE matchId IN (SELECT id FROM matches WHERE (playedAt,createdAt,id) >= (?,?,?))",
    )
    .bind(start.playedAt, start.createdAt, start.id);
}

export async function listSets(db: D1Database, matchId: string) {
  const { results } = await db
    .prepare("SELECT id, setNumber, teamAPoints, teamBPoints FROM match_sets WHERE matchId = ? ORDER BY setNumber ASC")
    .bind(matchId)
    .all<Required<MatchSet>>();
  return results;
}

export async function listSetsForMatches(db: D1Database, matchIds: string[]) {
  if (matchIds.length === 0) {
    return [];
  }
  const placeholders = matchIds.map(() => "?").join(", ");
  const { results } = await db
    .prepare(
      `SELECT id, matchId, setNumber, teamAPoints, teamBPoints
       FROM match_sets
       WHERE matchId IN (${placeholders})
       ORDER BY matchId ASC, setNumber ASC`,
    )
    .bind(...matchIds)
    .all<Required<MatchSet> & { matchId: string }>();
  return results;
}

export async function listSnapshots(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT
          rs.matchId,
          rs.playerId,
          rs.preRating,
          rs.postRating,
          rs.delta
        FROM rating_snapshots rs
        JOIN matches m ON m.id = rs.matchId
        ORDER BY m.playedAt ASC, m.createdAt ASC, m.id ASC, rs.playerId ASC`,
    )
    .all<RatingSnapshot>();
  return results;
}

export async function snapshotsForMatch(db: D1Database, matchId: string) {
  const { results } = await db
    .prepare("SELECT matchId, playerId, preRating, postRating, delta FROM rating_snapshots WHERE matchId = ?")
    .bind(matchId)
    .all<RatingSnapshot>();
  return results;
}

export async function snapshotsForMatches(db: D1Database, matchIds: string[]) {
  if (matchIds.length === 0) {
    return [];
  }
  const placeholders = matchIds.map(() => "?").join(", ");
  const { results } = await db
    .prepare(
      `SELECT matchId, playerId, preRating, postRating, delta
       FROM rating_snapshots
       WHERE matchId IN (${placeholders})`,
    )
    .bind(...matchIds)
    .all<RatingSnapshot>();
  return results;
}

export function snapshotStatements(db: D1Database, snapshots: RatingSnapshot[]) {
  return snapshots.map((snapshot) =>
    db
      .prepare(
        "INSERT INTO rating_snapshots (id, matchId, playerId, preRating, postRating, delta) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(createId(), snapshot.matchId, snapshot.playerId, snapshot.preRating, snapshot.postRating, snapshot.delta),
  );
}

function insertSetStatement(db: D1Database, matchId: string, setNumber: number, set: MatchSet): D1PreparedStatement {
  return db
    .prepare("INSERT INTO match_sets (id, matchId, setNumber, teamAPoints, teamBPoints) VALUES (?, ?, ?, ?, ?)")
    .bind(createId(), matchId, setNumber, set.teamAPoints, set.teamBPoints);
}

function formatPlayer(
  player: Player | { id: string; name: string; active: number; initialRating?: number; gender?: PlayerGender },
) {
  return {
    id: player.id,
    name: player.name,
    active: player.active === 1,
    initialRating: player.initialRating ?? STARTING_RATING,
    gender: player.gender ?? "MEN",
  };
}
