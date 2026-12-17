import { createHash } from 'node:crypto'
import type { Database } from './database'
import { tablePrefix } from './sql-guard'

export interface Migration {
  readonly version: number
  readonly name: string
  readonly sql: string
}

export interface ModuleMigrations {
  readonly moduleId: string
  readonly migrations: readonly Migration[]
}

export class MigrationError extends Error {
  override readonly name: string = 'MigrationError'
}

export class DataTooNewError extends MigrationError {
  override readonly name: string = 'DataTooNewError'
}

export class SchemaDriftError extends MigrationError {
  override readonly name: string = 'SchemaDriftError'
}

const KERNEL_DDL = `CREATE TABLE IF NOT EXISTS kernel_migrations (
  module     TEXT PRIMARY KEY,
  version    INTEGER NOT NULL,
  applied_at INTEGER NOT NULL,
  checksum   TEXT
)`

function ensureChecksumColumn(db: Database): void {
  const columns = db.raw.query('PRAGMA table_info(kernel_migrations)').all() as { name: string }[]
  if (!columns.some((c) => c.name === 'checksum')) db.raw.exec('ALTER TABLE kernel_migrations ADD COLUMN checksum TEXT')
}

export function migrationChecksum(migrations: readonly Migration[]): string {
  const hash = createHash('sha256')
  for (const m of migrations) {
    const sql = m.sql
      .replace(/--[^\n]*/g, ' ')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/ ?([(),;]) ?/g, '$1')
      .trim()
    hash.update(`${m.version}\u0000${sql}\u0000`)
  }
  return hash.digest('hex')
}

export interface PendingMigration {
  readonly moduleId: string
  readonly from: number
  readonly to: number
}

export interface TooNewModule {
  readonly moduleId: string
  readonly dbVersion: number
  readonly codeVersion: number
}

export interface MigrationPlan {
  readonly pending: readonly PendingMigration[]
  readonly tooNew: readonly TooNewModule[]
}

function ensureKernelTable(db: Database): void {
  db.raw.exec(KERNEL_DDL)
  ensureChecksumColumn(db)
}

function assertConsecutive(moduleId: string, migrations: readonly Migration[]): void {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1)
      throw new MigrationError(`模块 ${moduleId} 的迁移版本必须从 1 连续递增，第 ${i + 1} 个是 ${m.version}`)
  })
}

interface AppliedRow {
  readonly version: number
  readonly checksum: string | null
}

function appliedRowOf(db: Database, moduleId: string): AppliedRow | null {
  return (db.raw.query('SELECT version, checksum FROM kernel_migrations WHERE module = ?').get(moduleId) ??
    null) as AppliedRow | null
}

function readAppliedRow(db: Database, moduleId: string, hasTable: boolean, hasChecksum: boolean): AppliedRow | null {
  if (!hasTable) return null
  return (db.raw
    .query(`SELECT version, ${hasChecksum ? 'checksum' : 'NULL AS checksum'} FROM kernel_migrations WHERE module = ?`)
    .get(moduleId) ?? null) as AppliedRow | null
}

export function planMigrations(db: Database, modules: readonly ModuleMigrations[]): MigrationPlan {
  const hasKernelTable =
    db.raw.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kernel_migrations'").get() !== null
  const hasChecksum =
    hasKernelTable &&
    (db.raw.query('PRAGMA table_info(kernel_migrations)').all() as { name: string }[]).some(
      (c) => c.name === 'checksum',
    )
  const pending: PendingMigration[] = []
  const tooNew: TooNewModule[] = []
  for (const { moduleId, migrations } of modules) {
    assertConsecutive(moduleId, migrations)
    const row = readAppliedRow(db, moduleId, hasKernelTable, hasChecksum)
    const current = row?.version ?? 0
    if (current > migrations.length) {
      tooNew.push({ moduleId, dbVersion: current, codeVersion: migrations.length })
      continue
    }
    if (row?.checksum && row.checksum !== migrationChecksum(migrations.slice(0, current))) {
      throw new SchemaDriftError(
        `模块 ${moduleId} 的前 ${current} 条迁移与数据库里已执行的不一致（多半是直接改了已发布的迁移）：` +
          '已有的库不会再执行它，表结构与代码对不上。已发布的迁移只能追加，不能修改（ADR-004）',
      )
    }
    if (current < migrations.length) pending.push({ moduleId, from: current, to: migrations.length })
  }
  return { pending, tooNew }
}

export function runMigrations(db: Database, modules: readonly ModuleMigrations[], now: () => number = Date.now): void {
  ensureKernelTable(db)
  const plan = planMigrations(db, modules)
  const firstTooNew = plan.tooNew[0]
  if (firstTooNew !== undefined) {
    throw new DataTooNewError(
      `数据库中模块 ${firstTooNew.moduleId} 的版本 ${firstTooNew.dbVersion} 高于程序已知的 ${firstTooNew.codeVersion}：数据库来自更新的 Poietica 版本`,
    )
  }
  const setVersion = db.raw.query(
    'INSERT INTO kernel_migrations (module, version, applied_at, checksum) VALUES (?, ?, ?, ?) ON CONFLICT(module) DO UPDATE SET version = excluded.version, applied_at = excluded.applied_at, checksum = excluded.checksum',
  )
  const setChecksum = db.raw.query('UPDATE kernel_migrations SET checksum = ? WHERE module = ?')
  const pendingOf = new Map(plan.pending.map((p) => [p.moduleId, p]))
  db.raw.transaction(() => {
    for (const { moduleId, migrations } of modules) {
      const pending = pendingOf.get(moduleId)
      if (pending === undefined) {
        const row = appliedRowOf(db, moduleId)
        if (row !== null && row.checksum === null) setChecksum.run(migrationChecksum(migrations), moduleId)
        continue
      }
      const mdb = db.forModule(moduleId)
      for (const m of migrations.slice(pending.from)) mdb.exec(m.sql)
      setVersion.run(moduleId, migrations.length, now(), migrationChecksum(migrations))
    }
  })()
}

export function purgeRetiredModules(db: Database, moduleIds: readonly string[]): readonly string[] {
  if (moduleIds.length === 0) return []
  const purged: string[] = []
  const hasKernelTable =
    db.raw.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kernel_migrations'").get() !== null
  db.raw.exec('PRAGMA secure_delete = ON')
  try {
    db.raw.transaction(() => {
      for (const moduleId of moduleIds) {
        if (purgeOneRetiredModule(db, moduleId, hasKernelTable)) purged.push(moduleId)
      }
    })()
    if (purged.length > 0) db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    db.raw.exec('PRAGMA secure_delete = OFF')
  }
  return purged
}

function purgeOneRetiredModule(db: Database, moduleId: string, hasKernelTable: boolean): boolean {
  const prefix = `${tablePrefix(moduleId)}_`
  const objects = db.raw
    .query(
      "SELECT type, name FROM sqlite_master WHERE type IN ('table', 'view') AND substr(name, 1, length(?)) = ? ORDER BY type",
    )
    .all(prefix, prefix) as { type: 'table' | 'view'; name: string }[]
  const hadRow =
    hasKernelTable && db.raw.query('SELECT 1 FROM kernel_migrations WHERE module = ?').get(moduleId) !== null
  if (objects.length === 0 && !hadRow) return false
  for (const o of objects) db.raw.exec(`DROP ${o.type === 'view' ? 'VIEW' : 'TABLE'} IF EXISTS "${o.name}"`)
  if (hadRow) db.raw.query('DELETE FROM kernel_migrations WHERE module = ?').run(moduleId)
  return true
}
