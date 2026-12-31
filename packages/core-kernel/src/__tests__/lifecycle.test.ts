import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { openDatabase } from '@poietica/storage/sqlite'
import { tempDir } from '@poietica/testing/core'
import { type CoreModule, defineCoreModule } from '../module'
import { makeKernel } from './helpers'

const hookModule = (level: 'core' | 'degradable' | undefined, run: () => void | Promise<void>): CoreModule =>
  defineCoreModule({
    id: 'alpha',
    setup: (ctx) => {
      ctx.lifecycle.onReady(run, level)
    },
  })

describe('内核生命周期', () => {
  test('核心级就绪步骤失败时中止启动，不发出 core.ready', async () => {
    const h = await makeKernel(
      [
        hookModule('core', () => {
          throw new Error('工作树无法对账')
        }),
      ],
      { start: false },
    )
    try {
      await h.kernel.start()
      throw new Error('应当抛错')
    } catch (e) {
      expect(e).toBeInstanceOf(AppError)
      expect((e as AppError).code).toBe(SystemErrorCode.startupFailed)
      expect((e as AppError).message).toContain('alpha')
    }
    expect(h.notifications('core.ready')).toEqual([])
    await h.dispose()
  })

  test('可降级就绪步骤失败仍就绪，并发出告警通知', async () => {
    const h = await makeKernel([
      hookModule(undefined, () => {
        throw new Error('清理失败')
      }),
    ])
    expect(h.failed).toBe(false)
    expect(h.notifications('core.ready')).toHaveLength(1)
    expect(h.notifications('core.notice')).toContainEqual(
      expect.objectContaining({ level: 'error', message: expect.stringContaining('alpha') }),
    )
    await h.dispose()
  })

  test('只读数据模式下跳过核心级就绪步骤', async () => {
    const dir = await tempDir('core-lifecycle-')
    const ran: string[] = []
    const modules = (label: string): CoreModule[] => [
      defineCoreModule({
        id: 'alpha',
        migrations: [
          { version: 1, name: 'init', sql: 'CREATE TABLE IF NOT EXISTS alpha_notes (id INTEGER PRIMARY KEY)' },
        ],
        setup: (ctx) => {
          ctx.lifecycle.onReady(() => {
            ran.push(label)
          }, 'core')
        },
      }),
    ]
    const first = await makeKernel(modules('first'), { dataDir: dir.path, databaseFile: 'core.db' })
    expect(first.failed).toBe(false)
    await first.dispose()

    const db = openDatabase(join(dir.path, 'core.db'))
    db.raw.exec('UPDATE kernel_migrations SET version = version + 1')
    db.close()

    const second = await makeKernel(modules('second'), { dataDir: dir.path, databaseFile: 'core.db' })
    expect(second.failed).toBe(false)
    expect(ran).toEqual(['first'])
    expect(second.notifications('core.ready')).toHaveLength(1)
    await second.dispose()
    await dir.dispose()
  })

  test('关闭等待进行中的 outbox 投递', async () => {
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let delivered = false
    const h = await makeKernel(
      [
        defineCoreModule({
          id: 'alpha',
          setup: (ctx) => {
            ctx.outboxHandlers.register('alpha.topic', async () => {
              await gate
              delivered = true
            })
            ctx.outbox.enqueue({ topic: 'alpha.topic', payload: null })
          },
        }),
      ],
      { outboxDispatch: true },
    )
    await h.clock.advanceAsync(300)

    let stopped = false
    const stopping = h.kernel.shutdown('test').then(() => {
      stopped = true
    })
    await h.clock.advanceAsync(0)
    expect(stopped).toBe(false)

    release()
    await stopping
    expect(delivered).toBe(true)
    await h.dispose()
  })
})
