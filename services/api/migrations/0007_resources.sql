-- 0007_resources.sql
-- Resource Library: prompts, templates, guides, checklists. Moderated publishing.

PRAGMA foreign_keys = ON;

CREATE TABLE resources (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  body TEXT,
  resource_type TEXT NOT NULL DEFAULT 'guide'
    CHECK (resource_type IN ('guide','template','prompt','checklist','tool','dataset','course_notes')),
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  file_key TEXT,
  external_url TEXT,
  licence TEXT NOT NULL DEFAULT 'all_rights_reserved',
  access_level TEXT NOT NULL DEFAULT 'free' CHECK (access_level IN ('free','premium')),
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('draft','pending_review','published','rejected','archived')),
  download_count INTEGER NOT NULL DEFAULT 0,
  save_count INTEGER NOT NULL DEFAULT 0,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  rejection_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_resources_status ON resources(status, created_at DESC);
CREATE INDEX idx_resources_type ON resources(resource_type);
CREATE INDEX idx_resources_author ON resources(author_id);

CREATE TABLE resource_tags (
  resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (resource_id, tag)
);
CREATE INDEX idx_resource_tags_tag ON resource_tags(tag);

CREATE TABLE resource_collections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE resource_collection_items (
  collection_id TEXT NOT NULL REFERENCES resource_collections(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, resource_id)
);
