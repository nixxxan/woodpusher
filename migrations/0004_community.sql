-- Friends, clubs and arena tournaments.

-- One row per pair, user_a < user_b.
CREATE TABLE friendships (
  user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL,              -- pending | accepted
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_a, user_b)
);
CREATE INDEX friendships_b ON friendships(user_b);

CREATE TABLE clubs (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  members INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX clubs_members ON clubs(members DESC);

CREATE TABLE club_members (
  club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                -- owner | member
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (club_id, user_id)
);
CREATE INDEX club_members_user ON club_members(user_id);

CREATE TABLE tournaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tc TEXT NOT NULL,                  -- "180+2"
  rated INTEGER NOT NULL,
  starts_at INTEGER NOT NULL,
  minutes INTEGER NOT NULL,
  status TEXT NOT NULL,              -- upcoming | running | finished
  created_by TEXT,                   -- NULL for the site's own scheduled ones
  club_id TEXT REFERENCES clubs(id) ON DELETE CASCADE,
  players INTEGER NOT NULL DEFAULT 0,
  winner TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX tournaments_time ON tournaments(status, starts_at);
CREATE INDEX tournaments_club ON tournaments(club_id, starts_at);

CREATE TABLE tournament_players (
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  rating INTEGER NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  games INTEGER NOT NULL DEFAULT 0,
  rank INTEGER,
  PRIMARY KEY (tournament_id, user_id)
);

ALTER TABLE games ADD COLUMN tournament_id TEXT;
