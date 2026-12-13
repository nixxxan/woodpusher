-- Puzzle attempts: one rated result per player per puzzle.
CREATE TABLE puzzle_attempts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  puzzle_id TEXT NOT NULL,
  win INTEGER NOT NULL,
  rating_before INTEGER NOT NULL,
  rating_after INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, puzzle_id)
);
CREATE INDEX puzzle_attempts_recent ON puzzle_attempts(user_id, created_at DESC);
