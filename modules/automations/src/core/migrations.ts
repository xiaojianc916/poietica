import type { Migration } from '@poietica/storage/sqlite'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `CREATE TABLE automations_automations (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  prompt            TEXT NOT NULL,
  cron              TEXT,
  time_zone         TEXT NOT NULL,
  workspace_id      TEXT NOT NULL,
  posture           TEXT NOT NULL,
  model_provider    TEXT,
  model_id          TEXT,
  thinking          TEXT,
  enabled           INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  next_run_at       INTEGER,
  issue             TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  run_at            INTEGER,
  thread_mode       TEXT NOT NULL DEFAULT 'new' CHECK (thread_mode IN ('new', 'continue')),
  thread_id         TEXT,
  notify            TEXT NOT NULL DEFAULT 'attention' CHECK (notify IN ('always', 'attention', 'never')),
  catch_up          INTEGER NOT NULL DEFAULT 1 CHECK (catch_up IN (0, 1)),
  run_count         INTEGER NOT NULL DEFAULT 0,
  dispatch_status   TEXT NOT NULL DEFAULT 'idle',
  dispatch_attempts INTEGER NOT NULL DEFAULT 0,
  retry_at          INTEGER,
  last_error        TEXT,
  claimed_at        INTEGER,
  schedule_rule     TEXT,
  max_runs          INTEGER,
  end_at            INTEGER,
  CHECK ((model_provider IS NULL) = (model_id IS NULL))
);
CREATE INDEX automations_automations_due ON automations_automations (enabled, next_run_at) WHERE issue IS NULL;
CREATE INDEX automations_automations_retry ON automations_automations (enabled, retry_at);
CREATE INDEX automations_automations_claimed ON automations_automations (claimed_at) WHERE claimed_at IS NOT NULL;
CREATE TABLE automations_runs (
  id              TEXT PRIMARY KEY,
  automation_id   TEXT NOT NULL REFERENCES automations_automations (id) ON DELETE CASCADE,
  thread_id       TEXT,
  triggered_by    TEXT NOT NULL CHECK (triggered_by IN ('schedule', 'manual', 'catch_up')),
  scheduled_for   INTEGER,
  started_at      INTEGER NOT NULL,
  settled_at      INTEGER,
  outcome         TEXT NOT NULL CHECK (outcome IN ('running', 'awaiting', 'succeeded', 'failed', 'cancelled', 'skipped')),
  message         TEXT,
  summary         TEXT,
  attention       INTEGER NOT NULL DEFAULT 0 CHECK (attention IN (0, 1)),
  dispatch_status TEXT NOT NULL DEFAULT 'dispatched',
  attempts        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX automations_runs_by_automation ON automations_runs (automation_id, started_at DESC);
CREATE INDEX automations_runs_open ON automations_runs (outcome) WHERE outcome IN ('running', 'awaiting');
CREATE INDEX automations_runs_by_thread ON automations_runs (thread_id) WHERE thread_id IS NOT NULL;`,
  },
  {
    version: 2,
    name: 'add_timeout_seconds',
    sql: `ALTER TABLE automations_automations ADD COLUMN timeout_seconds INTEGER NOT NULL DEFAULT 600;`,
  },
]
