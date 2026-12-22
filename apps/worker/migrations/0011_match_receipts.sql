-- Retain a receipt on deletion so a delayed retry cannot recreate a result.
ALTER TABLE match_idempotency RENAME TO previous_match_idempotency;

CREATE TABLE IF NOT EXISTS match_idempotency (
  key TEXT NOT NULL,
  userId TEXT NOT NULL,
  matchId TEXT,
  requestHash TEXT,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (key, userId),
  FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (matchId) REFERENCES matches(id) ON DELETE SET NULL
);

INSERT INTO match_idempotency (key, userId, matchId, createdAt)
SELECT key, userId, matchId, createdAt FROM previous_match_idempotency;

DROP TABLE previous_match_idempotency;
