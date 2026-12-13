-- Online play: challenge links, blocks, reports and fair-play signals.

CREATE TABLE challenges (
  id TEXT PRIMARY KEY,
  from_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tc TEXT NOT NULL,                 -- "300+3"
  color TEXT NOT NULL,              -- white | black | random (the challenger's side)
  rated INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,             -- open | accepted | cancelled
  game_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX challenges_from ON challenges(from_id, created_at DESC);

CREATE TABLE blocks (
  blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id TEXT,
  reason TEXT NOT NULL,             -- cheating | abuse | other
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (reporter_id, reported_id, game_id)
);
CREATE INDEX reports_reported ON reports(reported_id);

-- Automatic signals from finished games (move-time patterns, focus loss).
CREATE TABLE fairplay (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX fairplay_user ON fairplay(user_id);
