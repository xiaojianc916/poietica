import type { Migration } from '@poietica/storage/sqlite'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `CREATE TABLE usage_events (
  id          INTEGER PRIMARY KEY,
  thread_id   TEXT NOT NULL,                                    -- 无外键；线程删除后保留
  day         TEXT NOT NULL,                                    -- Core 本地时区日期 YYYY-MM-DD
  at          INTEGER NOT NULL,
  provider    TEXT NOT NULL,
  model       TEXT NOT NULL,
  input       INTEGER NOT NULL,
  output      INTEGER NOT NULL,
  cache_read  INTEGER NOT NULL,
  cache_write INTEGER NOT NULL,
  cost        REAL NOT NULL,
  event_id    TEXT
);
CREATE UNIQUE INDEX usage_events_event ON usage_events (event_id);
CREATE TABLE usage_messages (
  id        INTEGER PRIMARY KEY,
  thread_id TEXT NOT NULL,
  day       TEXT NOT NULL,
  at        INTEGER NOT NULL,
  event_id  TEXT
);
CREATE INDEX usage_messages_by_day ON usage_messages (day);
CREATE UNIQUE INDEX usage_messages_event ON usage_messages (event_id);
CREATE TABLE usage_daily (
  day         TEXT NOT NULL,
  provider    TEXT NOT NULL,
  model       TEXT NOT NULL,
  input       INTEGER NOT NULL,
  output      INTEGER NOT NULL,
  cache_read  INTEGER NOT NULL,
  cache_write INTEGER NOT NULL,
  cost        REAL NOT NULL,
  PRIMARY KEY (day, provider, model)
) WITHOUT ROWID;`,
  },
]
