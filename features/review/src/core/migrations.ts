import type { Migration } from '@poietica/storage-sqlite'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `CREATE TABLE review_turn_files (
  thread_id  TEXT NOT NULL,
  turn       INTEGER NOT NULL,
  path       TEXT NOT NULL,
  before     TEXT,
  after      TEXT,
  state      TEXT NOT NULL CHECK (state IN ('applied', 'reverted')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (thread_id, turn, path)
);
CREATE INDEX review_turn_files_by_turn ON review_turn_files (thread_id, turn);`,
  },
  {
    version: 2,
    name: 'reverted_turns',
    sql: `CREATE TABLE review_reverted_turns (
  thread_id  TEXT NOT NULL,
  turn       INTEGER NOT NULL,
  reverted_at INTEGER NOT NULL,
  PRIMARY KEY (thread_id, turn)
);`,
  },
  {
    version: 3,
    name: 'drop_turn_files',
    sql: `DROP INDEX IF EXISTS review_turn_files_by_turn;
DROP TABLE IF EXISTS review_turn_files;`,
  },
]
