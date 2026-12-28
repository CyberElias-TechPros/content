-- 0008_rewards_economy.sql
-- Rewards + economy. NON-NEGOTIABLE INVARIANTS:
--   * XP, coins, credits and reputation are SEPARATE systems and separate tables.
--   * Every balance is DERIVED from an append-only ledger. No UPDATE of a ledger row, ever.
--   * Reputation is never purchasable. Coins are not cash-redeemable.
--   * All award writes require an idempotency key (UNIQUE) so retries cannot double-credit.

PRAGMA foreign_keys = ON;

-- ---------- XP (progression; cosmetic/title only, never spendable) ----------
CREATE TABLE xp_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,          -- lesson_completed, post_published, ...
  source_type TEXT NOT NULL,         -- lesson | post | comment | game_result | workflow | mission | achievement
  source_id TEXT NOT NULL,
  xp_amount INTEGER NOT NULL CHECK (xp_amount <> 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_xp_events_user ON xp_events(user_id, created_at DESC);
CREATE INDEX idx_xp_events_type ON xp_events(event_type);
CREATE INDEX idx_xp_events_source ON xp_events(source_type, source_id);

CREATE TABLE user_progress (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total_xp INTEGER NOT NULL DEFAULT 0 CHECK (total_xp >= 0),
  current_level INTEGER NOT NULL DEFAULT 1,
  current_streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  last_activity_date TEXT,
  last_qualifying_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_progress_level ON user_progress(current_level DESC, total_xp DESC);

-- ---------- Coins (spendable, earned, not cash-redeemable) ----------
CREATE TABLE coin_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount <> 0), -- positive = earn, negative = spend
  reason TEXT NOT NULL,
  reference_type TEXT,
  reference_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_coins_user ON coin_transactions(user_id, created_at DESC);

CREATE TABLE coin_balances (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  lifetime_earned INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE shop_items (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  item_type TEXT NOT NULL CHECK (item_type IN ('avatar_frame','theme','badge','title','emoji_pack')),
  price_coins INTEGER NOT NULL CHECK (price_coins > 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE user_inventory (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop_item_id TEXT NOT NULL REFERENCES shop_items(id) ON DELETE CASCADE,
  acquired_via TEXT NOT NULL DEFAULT 'purchase' CHECK (acquired_via IN ('purchase','achievement','gift')),
  equipped INTEGER NOT NULL DEFAULT 0,
  acquired_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, shop_item_id)
);

-- ---------- Paid credits (future AI usage quota; real money, ledger-true) ----------
CREATE TABLE credit_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  reason TEXT NOT NULL CHECK (reason IN ('purchase','grant','reserve','consume','refund','expire')),
  reference_type TEXT,
  reference_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_credits_user ON credit_transactions(user_id, created_at DESC);

CREATE TABLE credit_balances (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- Reputation (trust signals only; NEVER purchasable) ----------
CREATE TABLE reputation_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  reason TEXT NOT NULL,        -- accepted_answer, moderation_penalty, ...
  source_type TEXT,
  source_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_rep_user ON reputation_events(user_id, created_at DESC);

CREATE TABLE reputation_scores (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  score INTEGER NOT NULL DEFAULT 0,
  trust_tier TEXT NOT NULL DEFAULT 'new' CHECK (trust_tier IN ('new','member','trusted','steward')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- Achievements ----------
CREATE TABLE achievements (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  icon TEXT,
  xp_reward INTEGER NOT NULL DEFAULT 0,
  coin_reward INTEGER NOT NULL DEFAULT 0,
  category TEXT NOT NULL DEFAULT 'general',
  is_hidden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE user_achievements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
  unlocked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, achievement_id)
);
CREATE INDEX idx_user_achievements_user ON user_achievements(user_id, unlocked_at DESC);

-- ---------- Missions (daily / weekly engagement loop) ----------
CREATE TABLE missions (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  mission_type TEXT NOT NULL CHECK (mission_type IN ('daily','weekly','monthly','seasonal')),
  action_type TEXT NOT NULL,        -- complete_lesson | publish_post | play_game | help_member | create_project
  target_count INTEGER NOT NULL DEFAULT 1,
  reward_xp INTEGER NOT NULL DEFAULT 0,
  reward_coins INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('scheduled','active','ended')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (key, starts_at)
);
CREATE INDEX idx_missions_window ON missions(status, starts_at, ends_at);

CREATE TABLE mission_progress (
  id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  progress_count INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  claimed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (mission_id, user_id)
);
CREATE INDEX idx_mission_progress_user ON mission_progress(user_id, completed_at);

-- ---------- Daily caps guard (anti-farm) ----------
CREATE TABLE xp_daily_totals (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cap_key TEXT NOT NULL,        -- post_published | comment_published | ...
  activity_date TEXT NOT NULL,  -- YYYY-MM-DD (user timezone)
  xp_total INTEGER NOT NULL DEFAULT 0,
  event_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, cap_key, activity_date)
);

-- Seed achievements matching @createsphere/shared-config ACHIEVEMENTS
INSERT INTO achievements (id, key, name, description, xp_reward, coin_reward, category) VALUES
  ('ach_first_contribution', 'first_contribution', 'First Contribution', 'Publish your first post, comment, or resource.', 20, 10, 'getting_started'),
  ('ach_seven_day_streak', 'seven_day_streak', 'Seven-Day Streak', 'Qualifying activity on 7 consecutive days.', 75, 50, 'consistency'),
  ('ach_helpful_member', 'helpful_member', 'Helpful Member', 'Give 10 helpful answers.', 50, 25, 'community'),
  ('ach_creative_explorer', 'creative_explorer', 'Creative Explorer', 'Complete 3 Creator Studio workflows.', 60, 30, 'creation'),
  ('ach_puzzle_champion', 'puzzle_champion', 'Puzzle Champion', 'Complete 10 word-search games.', 60, 30, 'play'),
  ('ach_knowledge_sharer', 'knowledge_sharer', 'Knowledge Sharer', 'Publish 5 approved resources.', 80, 40, 'community'),
  ('ach_community_builder', 'community_builder', 'Community Builder', 'Create a community with 50 members.', 150, 100, 'community'),
  ('ach_master_creator', 'master_creator', 'Master Creator', 'Reach Level 8.', 200, 150, 'progression'),
  ('ach_challenge_winner', 'challenge_winner', 'Challenge Winner', 'Win a weekly challenge.', 150, 100, 'play'),
  ('ach_resource_publisher', 'resource_publisher', 'Resource Publisher', 'Publish your first resource.', 30, 15, 'community');

-- Seed the launch word-search game
INSERT INTO games (id, slug, name, description, game_type, xp_reward, daily_limit, config) VALUES
  ('game_wordsearch', 'word-search', 'Daily Word Search', 'Find every hidden word before the timer runs out. New puzzle every day.', 'word_search', 15, 3,
   '{"categories":["animals","colors","nature","food","space"],"sizes":[8,10,12]}');
