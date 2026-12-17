import { describe, expect, test } from 'bun:test'
import { type Database, openDatabase } from '../database'
import { DataTooNewError, MigrationError, runMigrations, SchemaDriftError } from '../migrations'

const M1 = { version: 1, name: 'init', sql: 'CREATE TABLE a_one (id TEXT PRIMARY KEY)' }
const M2 = { version: 2, name: 'add-two', sql: 'CREATE TABLE a_two (id TEXT PRIMARY KEY)' }
const M3 = { version: 3, name: 'add-three', sql: 'CREATE TABLE a_three (id TEXT PRIMARY KEY)' }
const B1 = { version: 1, name: 'init', sql: 'CREATE TABLE b_one (id TEXT PRIMARY KEY)' }

function versionOf(db: Database, moduleId: string): number | null {
  const row = db.raw.query('SELECT version FROM kernel_migrations WHERE module = ?').get(moduleId) as {
    version: number
  } | null
  return row?.version ?? null
}

function appliedAt(db: Database, moduleId: string): number | null {
  const row = db.raw.query('SELECT applied_at FROM kernel_migrations WHERE module = ?').get(moduleId) as {
    applied_at: number
  } | null
  return row?.applied_at ?? null
}

function tableNames(db: Database): string[] {
  return (db.raw.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
    (r) => r.name,
  )
}

describe('runMigrations', () => {
  test('DB-5 首次执行、重复执行、追加迁移', () => {
    const db = openDatabase(':memory:')
    try {
      runMigrations(db, [{ moduleId: 'a', migrations: [M1, M2] }], () => 1000)
      expect(versionOf(db, 'a')).toBe(2)
      expect(appliedAt(db, 'a')).toBe(1000)
      expect(tableNames(db)).toContain('a_one')
      expect(tableNames(db)).toContain('a_two')

      runMigrations(db, [{ moduleId: 'a', migrations: [M1, M2] }], () => 2000)
      expect(versionOf(db, 'a')).toBe(2)
      expect(appliedAt(db, 'a')).toBe(1000)

      runMigrations(db, [{ moduleId: 'a', migrations: [M1, M2, M3] }], () => 3000)
      expect(versionOf(db, 'a')).toBe(3)
      expect(appliedAt(db, 'a')).toBe(3000)
      expect(tableNames(db)).toContain('a_three')
    } finally {
      db.close()
    }
  })

  test('DB-6 版本号不从 1 开始 → MigrationError', () => {
    const db = openDatabase(':memory:')
    try {
      expect(() =>
        runMigrations(db, [
          { moduleId: 'a', migrations: [{ version: 2, name: 'skip', sql: 'CREATE TABLE a_two (id TEXT)' }] },
        ]),
      ).toThrow(MigrationError)
      expect(versionOf(db, 'a')).toBeNull()
      expect(tableNames(db)).not.toContain('a_two')
    } finally {
      db.close()
    }
  })

  test('DB-6 版本号中间断号 → MigrationError，且一条都没执行', () => {
    const db = openDatabase(':memory:')
    try {
      expect(() => runMigrations(db, [{ moduleId: 'a', migrations: [M1, M3] }])).toThrow(MigrationError)
      expect(versionOf(db, 'a')).toBeNull()
      expect(tableNames(db)).not.toContain('a_one')
      expect(tableNames(db)).not.toContain('a_three')
    } finally {
      db.close()
    }
  })

  const BROKEN = {
    version: 2,
    name: 'broken',
    sql: 'CREATE TABLE a_two (id TEXT PRIMARY KEY); INSERT INTO a_missing (id) VALUES (1)',
  }

  test('DB-7 同一次执行内失败：整批回到未迁移状态', () => {
    const db = openDatabase(':memory:')
    try {
      expect(() =>
        runMigrations(db, [
          { moduleId: 'b', migrations: [B1] },
          { moduleId: 'a', migrations: [M1, BROKEN] },
        ]),
      ).toThrow()
      expect(versionOf(db, 'a')).toBeNull()
      expect(tableNames(db)).not.toContain('a_one')
      expect(tableNames(db)).not.toContain('a_two')
      expect(versionOf(db, 'b')).toBeNull()
      expect(tableNames(db)).not.toContain('b_one')
    } finally {
      db.close()
    }
  })

  test('DB-7 追加迁移失败：版本停在 1，迁移 2 的表不存在', () => {
    const db = openDatabase(':memory:')
    try {
      runMigrations(
        db,
        [
          { moduleId: 'a', migrations: [M1] },
          { moduleId: 'b', migrations: [B1] },
        ],
        () => 1000,
      )
      expect(() =>
        runMigrations(
          db,
          [
            { moduleId: 'a', migrations: [M1, BROKEN] },
            { moduleId: 'b', migrations: [B1] },
          ],
          () => 2000,
        ),
      ).toThrow()
      expect(versionOf(db, 'a')).toBe(1)
      expect(appliedAt(db, 'a')).toBe(1000)
      expect(tableNames(db)).toContain('a_one')
      expect(tableNames(db)).not.toContain('a_two')
      expect(versionOf(db, 'b')).toBe(1)
      expect(tableNames(db)).toContain('b_one')
    } finally {
      db.close()
    }
  })

  test('DB-8 数据库来自更新的版本 → DataTooNewError（且是 MigrationError 的子类）', () => {
    const db = openDatabase(':memory:')
    try {
      runMigrations(db, [{ moduleId: 'a', migrations: [M1, M2, M3] }], () => 1000)
      expect(versionOf(db, 'a')).toBe(3)
      let thrown: unknown = null
      try {
        runMigrations(db, [{ moduleId: 'a', migrations: [M1, M2] }], () => 2000)
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(DataTooNewError)
      expect(thrown).toBeInstanceOf(MigrationError)
      expect(versionOf(db, 'a')).toBe(3)
      expect(appliedAt(db, 'a')).toBe(1000)
    } finally {
      db.close()
    }
  })

  test('DB-8 单条 init 的模块遇到版本 2 的旧库 → DataTooNewError', () => {
    const db = openDatabase(':memory:')
    try {
      runMigrations(db, [{ moduleId: 'a', migrations: [M1, M2] }], () => 1000)
      expect(() => runMigrations(db, [{ moduleId: 'a', migrations: [M1] }], () => 2000)).toThrow(DataTooNewError)
      expect(versionOf(db, 'a')).toBe(2)
    } finally {
      db.close()
    }
  })

  test('DB-10 已执行的 init 被改过 → SchemaDriftError，库不动', () => {
    const db = openDatabase(':memory:')
    try {
      runMigrations(db, [{ moduleId: 'a', migrations: [M1] }], () => 1000)
      const edited = { ...M1, sql: 'CREATE TABLE a_one (id TEXT PRIMARY KEY, extra TEXT)' }
      let thrown: unknown = null
      try {
        runMigrations(db, [{ moduleId: 'a', migrations: [edited] }], () => 2000)
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(SchemaDriftError)
      expect(thrown).toBeInstanceOf(MigrationError)
      expect(thrown).not.toBeInstanceOf(DataTooNewError)
      expect(appliedAt(db, 'a')).toBe(1000)
    } finally {
      db.close()
    }
  })

  test('DB-10 追加迁移之前先核对已执行的那一段', () => {
    const db = openDatabase(':memory:')
    try {
      runMigrations(db, [{ moduleId: 'a', migrations: [M1] }], () => 1000)
      const edited = { ...M1, sql: 'CREATE TABLE a_one (id INTEGER PRIMARY KEY)' }
      expect(() => runMigrations(db, [{ moduleId: 'a', migrations: [edited, M2] }])).toThrow(SchemaDriftError)
      expect(versionOf(db, 'a')).toBe(1)
      expect(tableNames(db)).not.toContain('a_two')
    } finally {
      db.close()
    }
  })

  test('DB-10 只改注释与空白不算改表', () => {
    const db = openDatabase(':memory:')
    try {
      runMigrations(db, [{ moduleId: 'a', migrations: [M1] }], () => 1000)
      const cosmetic = { ...M1, sql: '-- 说明\nCREATE TABLE   a_one (\n  id TEXT PRIMARY KEY /* 主键 */\n)' }
      expect(() => runMigrations(db, [{ moduleId: 'a', migrations: [cosmetic] }])).not.toThrow()
    } finally {
      db.close()
    }
  })

  test('DB-10 早于指纹列的库：补列、补记指纹，之后照常核对', () => {
    const db = openDatabase(':memory:')
    try {
      db.raw.exec(
        'CREATE TABLE kernel_migrations (module TEXT PRIMARY KEY, version INTEGER NOT NULL, applied_at INTEGER NOT NULL)',
      )
      db.raw.exec(M1.sql)
      db.raw.exec("INSERT INTO kernel_migrations (module, version, applied_at) VALUES ('a', 1, 1000)")
      runMigrations(db, [{ moduleId: 'a', migrations: [M1] }], () => 2000)
      const row = db.raw.query("SELECT checksum FROM kernel_migrations WHERE module = 'a'").get() as {
        checksum: string | null
      }
      expect(row.checksum).toMatch(/^[0-9a-f]{64}$/)
      const edited = { ...M1, sql: 'CREATE TABLE a_one (id TEXT PRIMARY KEY, extra TEXT)' }
      expect(() => runMigrations(db, [{ moduleId: 'a', migrations: [edited] }])).toThrow(SchemaDriftError)
    } finally {
      db.close()
    }
  })

  test('DB-9 嵌套事务内层回滚，外层提交', () => {
    const db = openDatabase(':memory:')
    try {
      const mdb = db.forModule('a')
      mdb.exec('CREATE TABLE a_x (id TEXT PRIMARY KEY, n INTEGER NOT NULL)')
      mdb.transaction(() => {
        mdb.prepare('INSERT INTO a_x (id, n) VALUES (?, ?)').run('outer', 1)
        try {
          mdb.transaction(() => {
            mdb.prepare('INSERT INTO a_x (id, n) VALUES (?, ?)').run('inner', 2)
            throw new Error('inner boom')
          })
        } catch (error) {
          expect((error as Error).message).toBe('inner boom')
        }
      })
      expect(mdb.prepare('SELECT id FROM a_x ORDER BY id').all()).toEqual([{ id: 'outer' }])
    } finally {
      db.close()
    }
  })
})
