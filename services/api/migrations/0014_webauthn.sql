-- 0014_webauthn.sql
-- Passkeys (WebAuthn) as the PRIMARY authentication method.
--
-- Why: PBKDF2 costs ~35 ms of CPU per password check. Workers Free allows 10 ms CPU
-- per invocation, so password auth cannot be the hot path on the $0 stack. Passkey
-- verification is an ECDSA signature check — roughly 1 ms — and is phishing-resistant.
--
-- Passwords remain supported as a fallback, but an account can exist with no password
-- at all (`has_password = 0`). Nothing in the product may assume a password exists.

PRAGMA foreign_keys = ON;

ALTER TABLE users ADD COLUMN has_password INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN primary_auth TEXT NOT NULL DEFAULT 'password'
  CHECK (primary_auth IN ('password','passkey'));

-- One row per registered authenticator. A member may have several (laptop + phone).
-- public_key is the COSE-encoded key, stored base64url — never re-derivable, never logged.
CREATE TABLE webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,        -- base64url, as returned by the authenticator
  public_key TEXT NOT NULL,                  -- base64url COSE public key
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',     -- JSON array: usb | nfc | ble | internal | hybrid
  device_type TEXT NOT NULL DEFAULT 'singleDevice'
    CHECK (device_type IN ('singleDevice','multiDevice')),
  backed_up INTEGER NOT NULL DEFAULT 0,
  aaguid TEXT,
  nickname TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT
);
CREATE INDEX idx_webauthn_credentials_user ON webauthn_credentials(user_id);

-- Short-lived, single-use ceremony challenges. Stored server-side so a replay of a
-- captured assertion cannot succeed even if an attacker controls the client.
CREATE TABLE webauthn_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,
  ceremony TEXT NOT NULL CHECK (ceremony IN ('registration','authentication')),
  metadata TEXT NOT NULL DEFAULT '{}',       -- JSON: pending signup details, request context
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_webauthn_challenges_user ON webauthn_challenges(user_id, ceremony);
CREATE INDEX idx_webauthn_challenges_expiry ON webauthn_challenges(expires_at);

-- Passkey-only accounts: password_hash is an empty string and has_password = 0.
-- Any code that logs a member in must check has_password before verifying a password.
UPDATE users SET has_password = CASE WHEN password_hash = '' THEN 0 ELSE 1 END;
