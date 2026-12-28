import { describe, expect, test } from 'bun:test'
import { openDatabase } from '../database'

describe('openDatabase', () => {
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
})
