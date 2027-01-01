import type { Migration } from '@poietica/storage/sqlite'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `CREATE TABLE conversation_threads (
  id                     TEXT PRIMARY KEY,
  workspace_id           TEXT NOT NULL,
  title                  TEXT NOT NULL,
  title_source           TEXT NOT NULL CHECK (title_source IN ('pending', 'auto', 'user')),
  posture                TEXT NOT NULL,
  origin                 TEXT NOT NULL CHECK (origin IN ('user', 'automation')),
  session_id             TEXT,
  session_file           TEXT,
  initial_model_provider TEXT,
  initial_model_id       TEXT,
  initial_thinking       TEXT,
  forked_from            TEXT,
  pinned                 INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  archived               INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at             INTEGER NOT NULL,
  updated_at             INTEGER NOT NULL,
  controls_snapshot      TEXT,
  CHECK ((initial_model_provider IS NULL) = (initial_model_id IS NULL)),
  CHECK ((session_id IS NULL) = (session_file IS NULL))
);
CREATE INDEX conversation_threads_by_workspace ON conversation_threads (workspace_id, archived, pinned DESC, updated_at DESC);
CREATE UNIQUE INDEX conversation_threads_by_session_file ON conversation_threads (session_file) WHERE session_file IS NOT NULL;
CREATE TABLE conversation_submissions (
  client_turn_id   TEXT PRIMARY KEY,
  thread_id        TEXT NOT NULL REFERENCES conversation_threads (id) ON DELETE CASCADE,
  text             TEXT NOT NULL,
  attachments      TEXT NOT NULL,
  skills           TEXT NOT NULL,
  requested_as     TEXT NOT NULL CHECK (requested_as IN ('turn', 'steer', 'followUp')),
  status           TEXT NOT NULL CHECK (status IN ('pending', 'started', 'queued', 'failed')),
  turn_id          TEXT,
  error_code       TEXT,
  error_message    TEXT,
  rev              INTEGER NOT NULL DEFAULT 1,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  origin           TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user', 'automation'))
);
CREATE INDEX conversation_submissions_by_thread ON conversation_submissions (thread_id, created_at);
CREATE INDEX conversation_submissions_by_turn ON conversation_submissions (thread_id, turn_id, client_turn_id) WHERE turn_id IS NOT NULL;
CREATE TABLE conversation_reclaim (
  session_file TEXT PRIMARY KEY,
  thread_id    TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);`,
  },
  {
    version: 2,
    name: 'worktrees',
    sql: `ALTER TABLE conversation_threads ADD COLUMN source_workspace_id TEXT;
ALTER TABLE conversation_threads ADD COLUMN worktree_requested INTEGER NOT NULL DEFAULT 0 CHECK (worktree_requested IN (0, 1));
ALTER TABLE conversation_threads ADD COLUMN worktree_from TEXT;
ALTER TABLE conversation_threads ADD COLUMN worktree_name TEXT;
ALTER TABLE conversation_threads ADD COLUMN worktree_path TEXT;
ALTER TABLE conversation_threads ADD COLUMN worktree_branch TEXT;
ALTER TABLE conversation_threads ADD COLUMN worktree_base_commit TEXT;
ALTER TABLE conversation_threads ADD COLUMN worktree_repository_root TEXT;
ALTER TABLE conversation_threads ADD COLUMN worktree_workspace_id TEXT;
ALTER TABLE conversation_threads ADD COLUMN worktree_locked INTEGER NOT NULL DEFAULT 0 CHECK (worktree_locked IN (0, 1));
ALTER TABLE conversation_threads ADD COLUMN worktree_owned INTEGER NOT NULL DEFAULT 1 CHECK (worktree_owned IN (0, 1));
ALTER TABLE conversation_threads ADD COLUMN worktree_restoring INTEGER NOT NULL DEFAULT 0 CHECK (worktree_restoring IN (0, 1));
CREATE INDEX conversation_threads_by_source ON conversation_threads (source_workspace_id, archived, pinned DESC, updated_at DESC);`,
  },
]
