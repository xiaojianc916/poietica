import type { Migration } from '@poietica/storage-sqlite'

const dedupeMigration: Migration = {
  version: 2,
  name: 'usage-event-ids',
  sql: `ALTER TABLE usage_events ADD COLUMN event_id TEXT;
        UPDATE usage_events SET event_id = 'legacy-' || id;
        CREATE UNIQUE INDEX usage_events_event ON usage_events (event_id);
        ALTER TABLE usage_messages ADD COLUMN event_id TEXT;
        UPDATE usage_messages SET event_id = 'legacy-' || id;
        CREATE UNIQUE INDEX usage_messages_event ON usage_messages (event_id);`,
}

const canonicalModelMigration: Migration = {
  version: 3,
  name: 'usage-canonical-models',
  sql: `CREATE TABLE usage_daily_canonical (
  day         TEXT NOT NULL,
  provider    TEXT NOT NULL,
  model       TEXT NOT NULL,
  input       INTEGER NOT NULL,
  output      INTEGER NOT NULL,
  cache_read  INTEGER NOT NULL,
  cache_write INTEGER NOT NULL,
  cost        REAL NOT NULL,
  PRIMARY KEY (day, provider, model)
) WITHOUT ROWID;
WITH RECURSIVE usage_stripped (day, provider, model, input, output, cache_read, cache_write, cost, base) AS (
  SELECT day, provider, model, input, output, cache_read, cache_write, cost, model FROM usage_daily
  UNION ALL
  SELECT day, provider, model, input, output, cache_read, cache_write, cost,
         CASE
           WHEN base GLOB '*:minimal' THEN substr(base, 1, length(base) - 8)
           WHEN base GLOB '*:medium' THEN substr(base, 1, length(base) - 7)
           WHEN base GLOB '*:xhigh' THEN substr(base, 1, length(base) - 6)
           WHEN base GLOB '*:high' THEN substr(base, 1, length(base) - 5)
           WHEN base GLOB '*:low' THEN substr(base, 1, length(base) - 4)
           WHEN base GLOB '*:max' THEN substr(base, 1, length(base) - 4)
           WHEN base GLOB '*:off' THEN substr(base, 1, length(base) - 4)
           WHEN base GLOB '*:auto' THEN substr(base, 1, length(base) - 5)
         END
  FROM usage_stripped
  WHERE base GLOB '*:minimal' OR base GLOB '*:medium' OR base GLOB '*:xhigh' OR base GLOB '*:high'
     OR base GLOB '*:low' OR base GLOB '*:max' OR base GLOB '*:off' OR base GLOB '*:auto'
)
INSERT INTO usage_daily_canonical (day, provider, model, input, output, cache_read, cache_write, cost)
SELECT day, provider, base, SUM(input), SUM(output), SUM(cache_read), SUM(cache_write), SUM(cost)
FROM usage_stripped
WHERE NOT (base GLOB '*:minimal' OR base GLOB '*:medium' OR base GLOB '*:xhigh' OR base GLOB '*:high'
        OR base GLOB '*:low' OR base GLOB '*:max' OR base GLOB '*:off' OR base GLOB '*:auto')
GROUP BY day, provider, base;
DROP TABLE usage_daily;
ALTER TABLE usage_daily_canonical RENAME TO usage_daily;`,
}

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
  cost        REAL NOT NULL
);
CREATE TABLE usage_messages (
  id INTEGER PRIMARY KEY,
  thread_id TEXT NOT NULL,
  day TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX usage_messages_by_day ON usage_messages (day);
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
  dedupeMigration,
  canonicalModelMigration,
]
