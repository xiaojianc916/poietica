import type { Migration } from '@poietica/storage/sqlite'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `CREATE TABLE workspaces_workspaces (
  id             TEXT PRIMARY KEY,
  path           TEXT NOT NULL,
  path_key       TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  last_opened_at INTEGER NOT NULL,
  mode           TEXT NOT NULL DEFAULT 'local',
  source_path    TEXT,
  base_ref       TEXT,
  branch         TEXT
);
CREATE INDEX workspaces_workspaces_by_opened ON workspaces_workspaces (last_opened_at DESC);`,
  },
]
