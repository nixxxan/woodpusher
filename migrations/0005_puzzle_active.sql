-- The puzzle the server has handed each signed-in player: a result is only
-- accepted for this one.
CREATE TABLE puzzle_active (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  puzzle_id TEXT NOT NULL,
  band INTEGER NOT NULL,
  assigned_at INTEGER NOT NULL
);
