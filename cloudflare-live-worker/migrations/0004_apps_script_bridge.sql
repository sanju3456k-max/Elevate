-- Migration 0004: Zero-Trust Google Apps Script Bridge nonces & audit logs

CREATE TABLE IF NOT EXISTS apps_script_nonces (
  nonce TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_apps_script_nonces_expires
  ON apps_script_nonces (expires_at);

CREATE TABLE IF NOT EXISTS apps_script_audit_logs (
  id TEXT PRIMARY KEY,
  direction TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_email TEXT,
  status TEXT NOT NULL,
  detail_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_apps_script_audit_created
  ON apps_script_audit_logs (created_at DESC);
