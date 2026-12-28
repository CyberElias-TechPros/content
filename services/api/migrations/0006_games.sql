-- 0006_games.sql
-- Games: word-search first. Server issues sessions and verifies results; engine runs client-side.

PRAGMA foreign_keys = ON;

CREATE TABLE games (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  game_type TEXT NOT NULL DEFAULT 'word_search',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','beta','disabled')),
  xp_reward INTEGER NOT NULL DEFAULT 15,
  daily_limit INTEGER NOT NULL DEFAULT 3,
  config TEXT NOT NULL DEFAULT '{}', -- JSON: {categories:[], sizes:[]}
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE game_sessions (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seed TEXT NOT NULL,
  difficulty TEXT NOT NULL DEFAULT 'normal' CHECK (difficulty IN ('easy','normal','hard')),
  puzzle_date TEXT NOT NULL, -- YYYY-MM-DD
  status TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started','submitted','expired','abandoned')),
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  submitted_at TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_game_sessions_user ON game_sessions(user_id, started_at DESC);
CREATE INDEX idx_game_sessions_open ON game_sessions(user_id, status);

CREATE TABLE game_results (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE REFERENCES game_sessions(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score >= 0),
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  words_found INTEGER NOT NULL DEFAULT 0,
  words_total INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL UNIQUE,
  verification_status TEXT NOT NULL DEFAULT 'accepted'
    CHECK (verification_status IN ('accepted','flagged','rejected')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_results_leaderboard ON game_results(game_id, score DESC, duration_seconds ASC);
CREATE INDEX idx_results_user ON game_results(user_id, created_at DESC);

CREATE TABLE game_challenges (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  reward_xp INTEGER NOT NULL DEFAULT 30,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','ended')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE game_challenge_entries (
  challenge_id TEXT NOT NULL REFERENCES game_challenges(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  best_score INTEGER NOT NULL DEFAULT 0,
  rank INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (challenge_id, user_id)
);
