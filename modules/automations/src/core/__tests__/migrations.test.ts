import { describe, expect, test } from 'bun:test'
import { migrationChecksum, openDatabase, runMigrations } from '@poietica/storage/sqlite'
import { migrations } from '../migrations'

describe('automations migrations', () => {
  test('已执行 v1 的数据库追加 timeout_seconds 迁移并保留原有任务', () => {
    const db = openDatabase(':memory:')
    try {
      runMigrations(db, [{ moduleId: 'automations', migrations: [migrations[0]!] }], () => 1000)
      const moduleDb = db.forModule('automations')
      moduleDb
        .prepare(
          `INSERT INTO automations_automations
             (id, title, prompt, time_zone, workspace_id, posture, enabled, created_at, updated_at)
           VALUES ('a1', '旧任务', '检查', 'UTC', 'ws', 'auto-edit', 1, 1, 1)`,
        )
        .run()

      runMigrations(db, [{ moduleId: 'automations', migrations }], () => 2000)

      const row = moduleDb
        .prepare("SELECT id, timeout_seconds AS timeoutSeconds FROM automations_automations WHERE id = 'a1'")
        .get() as { id: string; timeoutSeconds: number }
      expect(row).toEqual({ id: 'a1', timeoutSeconds: 600 })
      const applied = db.raw
        .query('SELECT version, checksum FROM kernel_migrations WHERE module = ?')
        .get('automations') as { version: number; checksum: string }
      expect(applied).toEqual({ version: 2, checksum: migrationChecksum(migrations) })
    } finally {
      db.close()
    }
  })
})
