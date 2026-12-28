-- 0005_studio.sql
-- Creator Studio: guided workflow definitions (no AI generation in MVP).
-- A workflow = ordered steps + optional prompt templates + fields. Projects snapshot answers.

PRAGMA foreign_keys = ON;

CREATE TABLE workflow_definitions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  output_type TEXT NOT NULL, -- idea | script | storyboard | design_brief | content_plan | business_plan
  version INTEGER NOT NULL DEFAULT 1,
  access_level TEXT NOT NULL DEFAULT 'free' CHECK (access_level IN ('free','premium')),
  estimated_minutes INTEGER NOT NULL DEFAULT 20,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published','archived')),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_workflows_status ON workflow_definitions(status, position);

CREATE TABLE workflow_steps (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
  step_key TEXT NOT NULL,
  title TEXT NOT NULL,
  instructions TEXT NOT NULL,
  prompt_template TEXT,        -- guided prompt the member can copy into any external AI tool
  input_fields TEXT NOT NULL DEFAULT '[]', -- JSON: [{key,label,type,placeholder,required,options?}]
  output_field TEXT,            -- key under which the answer is stored
  position INTEGER NOT NULL,
  xp_reward INTEGER NOT NULL DEFAULT 5,
  is_optional INTEGER NOT NULL DEFAULT 0,
  UNIQUE (workflow_id, step_key)
);
CREATE INDEX idx_workflow_steps_workflow ON workflow_steps(workflow_id, position);

CREATE TABLE studio_projects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workflow_definition_id TEXT NOT NULL REFERENCES workflow_definitions(id) ON DELETE RESTRICT,
  workflow_version INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_progress','completed','shared','archived')),
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  answers TEXT NOT NULL DEFAULT '{}', -- JSON: {step_key: {field: value}}
  shared_post_id TEXT,               -- optional community post created from project
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
);
CREATE INDEX idx_projects_user ON studio_projects(user_id, updated_at DESC);
CREATE INDEX idx_projects_status ON studio_projects(status);

CREATE TABLE studio_project_steps (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES studio_projects(id) ON DELETE CASCADE,
  step_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','completed','skipped')),
  response TEXT NOT NULL DEFAULT '{}', -- JSON
  completed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (project_id, step_key)
);

CREATE TABLE studio_templates (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES workflow_definitions(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'markdown',
  access_level TEXT NOT NULL DEFAULT 'free' CHECK (access_level IN ('free','premium')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
