-- 0015_recovery_codes.sql
-- Offline recovery codes — the zero-dependency answer to "I lost every passkey".
--
-- Why not email magic links: sending recovery email needs a provider. Firebase Spark
-- allows only 5 email-link sign-ins per day (verified from Firebase's own limits page),
-- which is not a recovery system, and every provider that is genuinely usable needs
-- either a verified domain or a billing instrument. Recovery codes need neither.
--
-- Security model:
--  * 10 single-use codes, 73 bits of entropy each, shown exactly once at generation.
--  * Only a SHA-256 hash is stored. 73 bits is far beyond brute force, so a fast hash is
--    correct here — deliberately NOT PBKDF2, which would reintroduce the CPU cost that
--    passkeys exist to avoid.
--  * Using a code yields a SCOPED session that can only add a new credential. It cannot
--    read content, post, or change settings until a real passkey or password is set.

PRAGMA foreign_keys = ON;

CREATE TABLE recovery_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  used_at TEXT,
  used_ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_recovery_codes_user ON recovery_codes(user_id, used_at);
CREATE INDEX idx_recovery_codes_hash ON recovery_codes(code_hash);

-- Sessions gain a scope. A 'recovery' session is deliberately crippled: the API refuses
-- everything except the handful of endpoints that let the member install a new passkey.
ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'full'
  CHECK (scope IN ('full','recovery'));
