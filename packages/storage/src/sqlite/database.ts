import { Database as BunDatabase, type Statement } from 'bun:sqlite'
import { assertOwnTables, tablePrefix } from './sql-guard'

export type SqlValue = string | number | bigint | boolean | null | Uint8Array

export interface ModuleDatabase {
  readonly moduleId: string
  readonly prefix: string
  prepare<Row = unknown>(sql: string): Statement<Row>
  exec(sql: string): void
  transaction<T>(fn: () => T): T
}

export interface Database {
  readonly readonly: boolean
  readonly raw: BunDatabase
  forModule(moduleId: string, prefixOverride?: string): ModuleDatabase
  close(): void
}

export interface OpenDatabaseOptions {
  readonly readonly?: boolean
}

export function openDatabase(file: string, opts: OpenDatabaseOptions = {}): Database {
  if (opts.readonly === true) return openReadonly(file)
  const raw = new BunDatabase(file, { create: true, strict: true })
  raw.exec('PRAGMA journal_mode = WAL')
  raw.exec('PRAGMA synchronous = NORMAL')
  raw.exec('PRAGMA foreign_keys = ON')
  raw.exec('PRAGMA busy_timeout = 5000')
  raw.exec('PRAGMA journal_size_limit = 67108864')
  raw.exec('PRAGMA analysis_limit = 400')
  raw.exec('PRAGMA optimize = 0x10002')
  return wrap(raw, true)
}

function openReadonly(file: string): Database {
  const raw = new BunDatabase(file, { readonly: true, strict: true })
  raw.exec('PRAGMA query_only = ON')
  raw.exec('PRAGMA busy_timeout = 5000')
  return wrap(raw, false)
}

function wrap(raw: BunDatabase, writable: boolean): Database {
  const modules = new Map<string, ModuleDatabase>()
  return {
    readonly: !writable,
    raw,
    forModule(moduleId, prefixOverride) {
      const key = prefixOverride === undefined ? moduleId : `${moduleId}:${prefixOverride}`
      let m = modules.get(key)
      if (m === undefined) {
        m = createModuleDatabase(raw, moduleId, prefixOverride)
        modules.set(key, m)
      }
      return m
    },
    close() {
      try {
        if (writable) raw.exec('PRAGMA optimize')
      } catch {}
      raw.close()
    },
  }
}

function createModuleDatabase(raw: BunDatabase, moduleId: string, prefixOverride?: string): ModuleDatabase {
  const prefix = prefixOverride ?? tablePrefix(moduleId)
  const checked = new Set<string>()
  const guard = (sql: string) => {
    if (checked.has(sql)) return
    assertOwnTables(sql, prefix, moduleId)
    checked.add(sql)
  }
  return {
    moduleId,
    prefix,
    prepare<Row>(sql: string) {
      guard(sql)
      return raw.query(sql) as unknown as Statement<Row>
    },
    exec(sql) {
      guard(sql)
      raw.exec(sql)
    },
    transaction(fn) {
      return raw.transaction(fn)()
    },
  }
}
