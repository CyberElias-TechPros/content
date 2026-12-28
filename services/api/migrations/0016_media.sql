-- Media objects: metadata only. The bytes live in R2 (Class F — the owner already has the free tier).
-- Every row here is the authoritative record of what we have stored, because R2's own listing API is a
-- Class A operation and we will not burn the write budget listing buckets.
CREATE TABLE IF NOT EXISTS media_objects (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  storage_key   TEXT NOT NULL UNIQUE,          -- R2 object key; never derived from user input
  content_type  TEXT NOT NULL,
  byte_size     INTEGER NOT NULL CHECK (byte_size > 0),
  purpose       TEXT NOT NULL DEFAULT 'post',  -- post | avatar | community | resource | studio
  original_name TEXT,
  width         INTEGER,
  height        INTEGER,
  created_at    TEXT NOT NULL,
  deleted_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_media_owner    ON media_objects(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_created  ON media_objects(created_at DESC);
-- Sum-of-bytes queries back the storage ceiling check, so keep the covering path cheap.
CREATE INDEX IF NOT EXISTS idx_media_live     ON media_objects(deleted_at, byte_size);
