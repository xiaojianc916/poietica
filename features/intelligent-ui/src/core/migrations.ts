import type { Migration } from '@poietica/storage-sqlite'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `CREATE TABLE intelligent_ui_states (
  thread_id          TEXT NOT NULL,
  call_id            TEXT NOT NULL,
  title              TEXT NOT NULL,
  model_json         TEXT,
  view_json          TEXT,
  model_revision     INTEGER NOT NULL,
  delivered_revision INTEGER NOT NULL DEFAULT 0,
  updated_at         INTEGER NOT NULL,
  tweaks_json        TEXT,
  PRIMARY KEY (thread_id, call_id)
);`,
  },
]
