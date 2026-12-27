-- A player is the stable owner of all records. Guests and (later) signed-in
-- accounts are both just ways of reaching a player row.
CREATE TABLE players (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- One row per browser that can act as a player. The cookie holds a random
-- token; only its SHA-256 hash is stored. A future account sign-in adds a
-- session row pointing at the same player, so guest records carry over.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE races (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  passage_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  player_count INTEGER NOT NULL
);

CREATE TABLE race_results (
  race_id TEXT NOT NULL REFERENCES races(id),
  player_id TEXT NOT NULL REFERENCES players(id),
  kind TEXT NOT NULL,
  player_count INTEGER NOT NULL,
  wpm REAL NOT NULL,
  accuracy REAL NOT NULL,
  place INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  finished_at INTEGER NOT NULL,
  PRIMARY KEY (race_id, player_id)
);

CREATE INDEX idx_results_player ON race_results (player_id, finished_at DESC);
CREATE INDEX idx_results_board ON race_results (kind, finished_at);
