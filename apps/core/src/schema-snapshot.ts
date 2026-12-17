import type { CoreModule } from '@poietica/core-kernel'
import { type Database, migrationChecksum, openDatabase, planMigrations, runMigrations } from '@poietica/storage-sqlite'

export interface SchemaSnapshot {
  readonly coreVersion: string
  readonly modules: Readonly<Record<string, { readonly version: number; readonly checksum: string }>>
  readonly objects: readonly SchemaObject[]
}

export interface SchemaObject {
  readonly type: string
  readonly name: string
  readonly sql: string
}

const toPlan = (modules: readonly CoreModule[]) =>
  modules.map((m) => ({ moduleId: m.id, migrations: m.migrations ?? [] }))

export function buildSchemaSnapshot(coreVersion: string, modules: readonly CoreModule[]): SchemaSnapshot {
  const db = openDatabase(':memory:')
  try {
    runMigrations(db, toPlan(modules), () => 0)
    const versions: Record<string, { version: number; checksum: string }> = {}
    for (const m of modules) {
      const migrations = m.migrations ?? []
      if (migrations.length === 0) continue
      versions[m.id] = { version: migrations.length, checksum: migrationChecksum(migrations) }
    }
    return { coreVersion, modules: versions, objects: dumpObjects(db) }
  } finally {
    db.close()
  }
}

export function restoreSchemaSnapshot(snapshot: SchemaSnapshot): Database {
  const db = openDatabase(':memory:')
  db.raw.exec(
    'CREATE TABLE kernel_migrations (module TEXT PRIMARY KEY, version INTEGER NOT NULL, applied_at INTEGER NOT NULL, checksum TEXT)',
  )
  for (const object of snapshot.objects) db.raw.exec(object.sql)
  const insert = db.raw.query(
    'INSERT INTO kernel_migrations (module, version, applied_at, checksum) VALUES (?, ?, 0, ?)',
  )
  for (const [module, row] of Object.entries(snapshot.modules)) insert.run(module, row.version, row.checksum)
  return db
}

export function upgradeSnapshot(snapshot: SchemaSnapshot, modules: readonly CoreModule[]): readonly SchemaObject[] {
  const db = restoreSchemaSnapshot(snapshot)
  try {
    const plan = planMigrations(db, toPlan(modules))
    if (plan.tooNew.length > 0) {
      throw new Error(`v${snapshot.coreVersion} 的库比当前代码新：${plan.tooNew.map((t) => t.moduleId).join(', ')}`)
    }
    runMigrations(db, toPlan(modules), () => 0)
    return dumpObjects(db)
  } finally {
    db.close()
  }
}

function dumpObjects(db: Database): SchemaObject[] {
  const rows = db.raw
    .query(
      "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name <> 'kernel_migrations' ORDER BY rowid",
    )
    .all() as { type: string; name: string; sql: string }[]
  return rows.map((r) => ({ type: r.type, name: r.name, sql: r.sql }))
}

export function byName(objects: readonly SchemaObject[]): SchemaObject[] {
  return objects
    .map((o) => ({ ...o, sql: o.sql.replace(/[ \t]+$/gm, '') }))
    .sort((a, b) => (a.type + a.name < b.type + b.name ? -1 : a.type + a.name > b.type + b.name ? 1 : 0))
}
