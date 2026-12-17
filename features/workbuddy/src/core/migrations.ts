import type { Migration } from '@poietica/storage-sqlite'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `CREATE TABLE workbuddy_accounts (
  id                   TEXT PRIMARY KEY,
  label                TEXT NOT NULL,
  auth_type            TEXT NOT NULL CHECK (auth_type IN ('oauth', 'api')),
  access               TEXT NOT NULL,
  refresh              TEXT NOT NULL DEFAULT '',
  expires              INTEGER NOT NULL DEFAULT 0,
  refresh_expires_at   INTEGER NOT NULL DEFAULT 0,
  uid                  TEXT NOT NULL DEFAULT '',
  domain               TEXT NOT NULL DEFAULT '',
  token_type           TEXT NOT NULL DEFAULT '',
  enterprise_id        TEXT NOT NULL DEFAULT '',
  api_key              TEXT NOT NULL DEFAULT '',
  plan                 TEXT NOT NULL DEFAULT '',
  status               TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'expired', 'error')),
  status_message       TEXT,
  usage_json           TEXT,
  usage_at             INTEGER,
  last_checkin_day     TEXT,
  last_checkin_at      INTEGER,
  last_checkin_outcome TEXT,
  last_checkin_message TEXT,
  last_checkin_credit  REAL,
  last_checkin_streak  INTEGER,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);
CREATE INDEX workbuddy_accounts_uid ON workbuddy_accounts (uid);
CREATE TABLE workbuddy_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);`,
  },
  {
    version: 2,
    name: 'account-rest-and-checkin-retry',
    sql: `ALTER TABLE workbuddy_accounts ADD COLUMN rest_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workbuddy_accounts ADD COLUMN rest_reason TEXT;
ALTER TABLE workbuddy_accounts ADD COLUMN last_checkin_next_try_at INTEGER NOT NULL DEFAULT 0;`,
  },
]
