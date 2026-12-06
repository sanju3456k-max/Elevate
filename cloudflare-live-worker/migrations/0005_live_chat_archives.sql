CREATE TABLE IF NOT EXISTS live_chat_archives (
  live_class_id TEXT PRIMARY KEY,
  institute_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS live_chat_archive_chunks (
  live_class_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  messages_json TEXT NOT NULL,
  PRIMARY KEY (live_class_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_live_chat_archives_institute
  ON live_chat_archives (institute_id, updated_at DESC);
