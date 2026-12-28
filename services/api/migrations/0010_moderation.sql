-- 0010_moderation.sql
-- Trust & safety is a LAUNCH requirement. Reports -> queue -> action -> audit trail.
-- Audit logs and moderation actions are append-only.

PRAGMA foreign_keys = ON;

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('post','comment','resource','profile','community')),
  target_id TEXT NOT NULL,
  target_owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','triaged','actioned','dismissed','escalated')),
  priority INTEGER NOT NULL DEFAULT 0, -- higher = more urgent
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  resolution_note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_reports_status ON reports(status, priority DESC, created_at);
CREATE INDEX idx_reports_target ON reports(target_type, target_id);
CREATE UNIQUE INDEX idx_reports_dedupe ON reports(reporter_id, target_type, target_id);

CREATE TABLE moderation_actions (
  id TEXT PRIMARY KEY,
  moderator_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  report_id TEXT REFERENCES reports(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('warn','remove_content','restore_content','mute','suspend','ban','unban','approve','reject','escalate')),
  reason TEXT NOT NULL,
  duration_hours INTEGER,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_mod_actions_target ON moderation_actions(target_type, target_id);
CREATE INDEX idx_mod_actions_owner ON moderation_actions(target_owner_id, created_at DESC);

CREATE TABLE user_sanctions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sanction_type TEXT NOT NULL CHECK (sanction_type IN ('warning','mute','suspension','ban')),
  reason TEXT NOT NULL,
  issued_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  starts_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_sanctions_user ON user_sanctions(user_id, expires_at);

CREATE TABLE blocked_users (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, blocked_user_id)
);

CREATE TABLE content_flags (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  flag_source TEXT NOT NULL CHECK (flag_source IN ('automated','user','moderator')),
  flag_type TEXT NOT NULL, -- profanity | spam | nsfw | hate | scam | duplicate
  severity INTEGER NOT NULL DEFAULT 1,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_flags_unresolved ON content_flags(resolved, severity DESC);

-- Append-only audit trail for privileged/domain-critical actions
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_state TEXT,
  after_state TEXT,
  ip_hash TEXT,
  request_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX idx_audit_actor ON audit_logs(actor_id, created_at DESC);

-- Admin review queue helper view
CREATE VIEW v_moderation_queue AS
SELECT
  r.id AS report_id,
  r.target_type,
  r.target_id,
  r.reason,
  r.priority,
  r.created_at,
  r.status,
  u.username AS reporter_username
FROM reports r
JOIN users u ON u.id = r.reporter_id
WHERE r.status IN ('open','escalated')
ORDER BY r.priority DESC, r.created_at ASC;
