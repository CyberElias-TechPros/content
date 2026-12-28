-- 0013_rate_limits.sql
-- Fixed-window counters used by middleware/rate-limit.ts.
-- Rows are cheap and pruned by a scheduled job (jobs/prune.ts).

PRAGMA foreign_keys = ON;

CREATE TABLE rate_limits (
  id TEXT PRIMARY KEY,
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_rate_limits_window ON rate_limits(window_start);

-- Async job bookkeeping (Queues on free tier have limited throughput; jobs are idempotent).
CREATE TABLE job_runs (
  id TEXT PRIMARY KEY,
  job_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','succeeded','failed')),
  payload TEXT NOT NULL DEFAULT '{}',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_job_runs_status ON job_runs(status, created_at);
