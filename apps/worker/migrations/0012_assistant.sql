CREATE TABLE IF NOT EXISTS mcp_access (
  userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tokenHash TEXT NOT NULL UNIQUE,
  sessionVersion INTEGER NOT NULL,
  expiresAt INTEGER NOT NULL,
  draft TEXT,
  draftExpiresAt INTEGER
);

CREATE TABLE IF NOT EXISTS assistant_usage (
  userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  window INTEGER NOT NULL,
  requests INTEGER NOT NULL,
  PRIMARY KEY (userId, channel)
);
