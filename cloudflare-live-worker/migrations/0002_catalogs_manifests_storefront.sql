-- Phase 3: Question Catalogs, Batch Test Manifests, App Storefront & Announcements on Cloudflare D1 ($0, no card required)

CREATE TABLE IF NOT EXISTS batch_manifests (
  batch_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'primary',
  catalog_revision INTEGER NOT NULL DEFAULT 1,
  tests_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_batch_manifests_workspace
  ON batch_manifests (workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS batch_tests (
  test_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL DEFAULT '',
  workspace_id TEXT NOT NULL DEFAULT 'primary',
  chunk_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_batch_tests_batch
  ON batch_tests (batch_id, updated_at DESC);

-- Transparent multi-row overflow storage when serialized test payload > 800 KB
CREATE TABLE IF NOT EXISTS batch_test_chunks (
  test_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  chunk_data TEXT NOT NULL,
  PRIMARY KEY (test_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS storefront_overrides (
  institute_id TEXT PRIMARY KEY,
  app_name TEXT NOT NULL DEFAULT '',
  apk_version TEXT NOT NULL DEFAULT '',
  store_page_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS lms_announcements (
  scope_key TEXT PRIMARY KEY,
  list_json TEXT NOT NULL,
  deleted_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);
