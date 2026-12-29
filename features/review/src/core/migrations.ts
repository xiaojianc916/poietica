import type { Migration } from '@poietica/storage-sqlite'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `CREATE TABLE review_reverted_turns (
  thread_id  TEXT NOT NULL,
  turn       INTEGER NOT NULL,
  reverted_at INTEGER NOT NULL,
  PRIMARY KEY (thread_id, turn)
);`,
  },
]
