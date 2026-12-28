import { Database as BunDatabase } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDatabase } from '../database'

const tempDirs: string[] = []

function newTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'storage-sqlite-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('openDatabase', () => {
  test('DB-1 文件库的 PRAGMA 设置', () => {
    const db = openDatabase(path.join(newTempDir(), 'test.db'))
    try {
      expect(db.raw.query('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' })
      expect(db.raw.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
      expect(db.raw.query('PRAGMA busy_timeout').values()).toEqual([[5000]])
      expect(db.raw.query('PRAGMA journal_size_limit').values()).toEqual([[67108864]])
      expect(db.raw.query('PRAGMA analysis_limit').values()).toEqual([[400]])
    } finally {
      db.close()
    }
  })

  test('DB-2 本模块前缀的表通过、别的模块的表抛错', () => {
    const db = openDatabase(':memory:')
    try {
      const mdb = db.forModule('agent-settings')
      expect(mdb.moduleId).toBe('agent-settings')
      expect(mdb.prefix).toBe('agent_settings')
      expect(db.forModule('agent-settings')).toBe(mdb)
      mdb.exec('CREATE TABLE agent_settings_x (id TEXT PRIMARY KEY, n INTEGER NOT NULL)')
      mdb.prepare('INSERT INTO agent_settings_x (id, n) VALUES (?, ?)').run('a', 1)
      expect(mdb.prepare('SELECT * FROM agent_settings_x').all()).toEqual([{ id: 'a', n: 1 }])
      expect(() => mdb.prepare('SELECT * FROM conversation_threads')).toThrow(/只能访问 agent_settings_\* 表/)
      expect(() => mdb.exec('SELECT * FROM conversation_threads')).toThrow(/只能访问 agent_settings_\* 表/)
    } finally {
      db.close()
    }
  })

  test('DB-4 PRAGMA、ATTACH 被拒绝', () => {
    const db = openDatabase(':memory:')
    try {
      const mdb = db.forModule('agent-settings')
      expect(() => mdb.exec('PRAGMA table_info(agent_settings_x)')).toThrow(/不允许执行 ATTACH\/DETACH\/PRAGMA\/VACUUM/)
      expect(() => mdb.prepare('ATTACH DATABASE ? AS extra')).toThrow(/不允许执行 ATTACH\/DETACH\/PRAGMA\/VACUUM/)
      expect(() => mdb.exec('DETACH DATABASE extra')).toThrow(/不允许执行 ATTACH\/DETACH\/PRAGMA\/VACUUM/)
      expect(() => mdb.exec('VACUUM')).toThrow(/不允许执行 ATTACH\/DETACH\/PRAGMA\/VACUUM/)
      expect(db.raw.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
    } finally {
      db.close()
    }
  })

  test('DB-5 关库时刷新查询统计', () => {
    const file = path.join(newTempDir(), 'stat.db')
    const db = openDatabase(file)
    const mdb = db.forModule('agent-settings')
    mdb.exec('CREATE TABLE agent_settings_x (id TEXT PRIMARY KEY, k TEXT NOT NULL)')
    mdb.exec('CREATE INDEX agent_settings_x_by_k ON agent_settings_x (k)')
    mdb.transaction(() => {
      for (let i = 0; i < 200; i++)
        mdb.prepare('INSERT INTO agent_settings_x (id, k) VALUES (?, ?)').run(`id${i}`, `k${i % 5}`)
    })
    expect(mdb.prepare('SELECT id FROM agent_settings_x WHERE k = ?').all('k1')).toHaveLength(40)
    db.close()

    const plain = new BunDatabase(file, { readonly: true })
    try {
      expect(plain.query("SELECT tbl FROM sqlite_stat1 WHERE tbl = 'agent_settings_x'").all().length).toBeGreaterThan(0)
    } finally {
      plain.close()
    }
  })

  test('事务提交与回滚', () => {
    const db = openDatabase(':memory:')
    try {
      const mdb = db.forModule('usage')
      mdb.exec('CREATE TABLE usage_x (id TEXT PRIMARY KEY)')
      mdb.transaction(() => {
        mdb.prepare('INSERT INTO usage_x (id) VALUES (?)').run('kept')
      })
      expect(() => {
        mdb.transaction(() => {
          mdb.prepare('INSERT INTO usage_x (id) VALUES (?)').run('rolled-back')
          throw new Error('boom')
        })
      }).toThrow('boom')
      expect(mdb.prepare('SELECT id FROM usage_x').all()).toEqual([{ id: 'kept' }])
    } finally {
      db.close()
    }
  })
})
