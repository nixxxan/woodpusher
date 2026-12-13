-- Accounts, sessions, per-speed Glicko-2 ratings and game history.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_lc TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,          -- base64 PBKDF2-SHA256
  pass_salt TEXT NOT NULL,          -- base64
  pass_iter INTEGER NOT NULL,
  created_at INTEGER NOT NULL,      -- ms since epoch
  seen_at INTEGER NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  flagged INTEGER NOT NULL DEFAULT 0,   -- anti-cheat review flag
  disabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,      -- SHA-256 of the cookie token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE ratings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  speed TEXT NOT NULL,              -- bullet | blitz | rapid | classical | correspondence
  rating REAL NOT NULL,
  rd REAL NOT NULL,
  vol REAL NOT NULL,
  games INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  best REAL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, speed)
);
CREATE INDEX ratings_board ON ratings(speed, rating DESC);

CREATE TABLE games (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,               -- online | bot | coach | local
  rated INTEGER NOT NULL DEFAULT 0,
  speed TEXT NOT NULL,
  tc TEXT NOT NULL,                 -- "300+3" or "-"
  white_id TEXT,
  black_id TEXT,
  white_name TEXT NOT NULL,
  black_name TEXT NOT NULL,
  white_rating INTEGER,
  black_rating INTEGER,
  white_diff INTEGER,
  black_diff INTEGER,
  result TEXT NOT NULL,             -- 1-0 | 0-1 | 1/2-1/2 | *
  reason TEXT NOT NULL,
  start_fen TEXT NOT NULL,
  moves TEXT NOT NULL,              -- space-separated UCI
  clocks TEXT,                      -- JSON array of ms left after each move
  created_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL
);
CREATE INDEX games_white ON games(white_id, ended_at DESC);
CREATE INDEX games_black ON games(black_id, ended_at DESC);
CREATE INDEX games_ended ON games(ended_at DESC);

-- Fixed-window counters for login / signup throttling.
CREATE TABLE throttle (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
