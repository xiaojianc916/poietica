import type { Migration } from '@poietica/storage-sqlite'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'grants',
    sql: `CREATE TABLE policy_grants (
  id          TEXT PRIMARY KEY,
  session_key TEXT NOT NULL,
  tool_name   TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  UNIQUE (session_key, tool_name)
);
CREATE INDEX policy_grants_by_expiry ON policy_grants (expires_at);`,
  },
  {
    version: 2,
    name: 'drop-grants',
    sql: 'DROP TABLE IF EXISTS policy_grants;',
  },
]
