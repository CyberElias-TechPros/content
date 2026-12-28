-- 0012_analytics.sql
-- Product analytics WITHOUT third-party trackers (privacy-first, $0).
-- Events are aggregate-oriented; no PII in properties. Retention is computed from these.

PRAGMA foreign_keys = ON;

CREATE TABLE analytics_events (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  session_id TEXT,
  event_name TEXT NOT NULL,   -- session_start, post_created, lesson_completed, ...
  entity_type TEXT,
  entity_id TEXT,
  properties TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_analytics_name_time ON analytics_events(event_name, occurred_at DESC);
CREATE INDEX idx_analytics_user_time ON analytics_events(user_id, occurred_at DESC);

CREATE TABLE daily_metrics (
  metric_date TEXT NOT NULL,
  metric_key TEXT NOT NULL,     -- dau | wau | mau | wmam | signups | posts | lessons_completed
  metric_value INTEGER NOT NULL DEFAULT 0,
  dimensions TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (metric_date, metric_key)
);

CREATE TABLE weekly_active_members (
  week_start TEXT NOT NULL,     -- ISO Monday
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  qualifying_actions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (week_start, user_id)
);
CREATE INDEX idx_wam_week ON weekly_active_members(week_start, qualifying_actions DESC);

-- Feature flags: lets us roll out monetisation/AI incrementally with zero cost.
CREATE TABLE feature_flags (
  key TEXT PRIMARY KEY,
  description TEXT,
  enabled INTEGER NOT NULL DEFAULT 0,
  rollout_percent INTEGER NOT NULL DEFAULT 0 CHECK (rollout_percent BETWEEN 0 AND 100),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO feature_flags (key, description, enabled, rollout_percent) VALUES
  ('studio_guided_workflows', 'Creator Studio guided workflows (P0)', 1, 100),
  ('word_search_game', 'Daily word-search game (P1)', 1, 100),
  ('coins_shop', 'Coin shop', 0, 0),
  ('premium_subscriptions', 'Premium tier billing', 0, 0),
  ('ads', 'Advertising placements', 0, 0),
  ('marketplace', 'Marketplace listings', 0, 0),
  ('native_ai_generation', 'Native AI generation (P2)', 0, 0);
