-- Phase 4: Consolidated Public Bootstrap Config & Batch Curriculum on Cloudflare D1 + Edge Cache

CREATE TABLE IF NOT EXISTS public_config (
  scope_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batch_curriculum (
  batch_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'primary',
  curriculum_revision INTEGER NOT NULL DEFAULT 1,
  chapters_json TEXT NOT NULL DEFAULT '[]',
  lectures_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_batch_curriculum_workspace
  ON batch_curriculum (workspace_id, updated_at DESC);
