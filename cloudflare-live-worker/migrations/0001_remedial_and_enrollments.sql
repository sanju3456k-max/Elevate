-- Phase 2: Remedial Directives & Batch Enrollments on Cloudflare D1 (SQLite)

CREATE TABLE IF NOT EXISTS remedial_directives (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'primary',
  batch_id TEXT NOT NULL DEFAULT '',
  student_id TEXT NOT NULL DEFAULT '',
  student_email TEXT NOT NULL DEFAULT '',
  is_shared INTEGER NOT NULL DEFAULT 1,
  is_unassigned INTEGER NOT NULL DEFAULT 0,
  deleted_from_master INTEGER NOT NULL DEFAULT 0,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_remedial_batch_active
  ON remedial_directives (batch_id, is_deleted, deleted_from_master, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_remedial_student
  ON remedial_directives (student_id, student_email, is_deleted);

CREATE TABLE IF NOT EXISTS remedial_purges (
  scope_key TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'primary',
  purged_before_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batch_enrollments (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  batch_title TEXT NOT NULL DEFAULT '',
  workspace_id TEXT NOT NULL DEFAULT 'primary',
  user_id TEXT NOT NULL DEFAULT '',
  student_name TEXT NOT NULL,
  student_email TEXT NOT NULL DEFAULT '',
  student_phone TEXT NOT NULL DEFAULT '',
  enrolled_at TEXT NOT NULL,
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_enrollments_email
  ON batch_enrollments (student_email, status);

CREATE INDEX IF NOT EXISTS idx_enrollments_phone
  ON batch_enrollments (student_phone, status);

CREATE INDEX IF NOT EXISTS idx_enrollments_batch
  ON batch_enrollments (batch_id, status);

CREATE TABLE IF NOT EXISTS workspace_admins (
  workspace_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, email)
);
