import { describe, expect, test } from 'bun:test'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ARP_VERSION } from '@poietica/runtime-protocol'
import { createTestLogger } from '@poietica/testing/core'
import { RuntimeProcess } from '../index'

const worker = path.join(import.meta.dir, 'fixtures', 'worker.ts')

async function waitUntil(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
}

describe('RuntimeProcess', () => {
  test('Worker 意外退出被标成 failed', async () => {
    const runtime = new RuntimeProcess({
      launch: {
        command: process.execPath,
        args: [worker],
        env: { RUNTIME_FIXTURE_EXIT_MS: '120' },
      },
      logger: createTestLogger(),
      readyTimeoutMs: 5_000,
    })
    await runtime.start()
    expect(runtime.status.state).toBe('ready')
    await waitUntil(() => runtime.status.state === 'failed')
    expect(runtime.status.state).toBe('failed')
    expect(runtime.status.error).toContain('Worker 退出')
    await runtime.stop()
  })

  test('一个 Worker 被杀不影响另一个 Worker', async () => {
    const make = () =>
      new RuntimeProcess({
        launch: { command: process.execPath, args: [worker] },
        logger: createTestLogger(),
        readyTimeoutMs: 5_000,
      })
    const a = make()
    const b = make()
    await a.start()
    await b.start()
    await a.kill()
    await waitUntil(() => a.status.state === 'failed')
    expect(a.status.state).toBe('failed')
    expect(await b.request('session.ping', {})).toEqual({ ok: true })
    expect(b.status.state).toBe('ready')
    await b.stop()
  })

  test('并发 start 共享同一次启动，后到者等就绪后才返回', async () => {
    const runtime = new RuntimeProcess({
      launch: { command: process.execPath, args: [worker] },
      logger: createTestLogger(),
      readyTimeoutMs: 5_000,
    })
    try {
      const first = runtime.start()
      const second = runtime.start()
      await second
      expect(runtime.status.state).toBe('ready')
      await first
      expect(await runtime.request('session.ping', {})).toEqual({ ok: true })
    } finally {
      await runtime.stop()
    }
  })

  test('握手失败后状态保持 failed，不被清理步骤改写成 stopped', async () => {
    const runtime = new RuntimeProcess({
      launch: { command: process.execPath, args: [worker] },
      logger: createTestLogger(),
      readyTimeoutMs: 5_000,
      protocolVersion: ARP_VERSION + 1,
    })
    await expect(runtime.start()).rejects.toThrow('版本不一致')
    expect(runtime.status.state).toBe('failed')
    await runtime.stop()
  })

  test('启动过程中 stop 会取消启动并停在 stopped', async () => {
    const runtime = new RuntimeProcess({
      launch: { command: process.execPath, args: [worker] },
      logger: createTestLogger(),
      readyTimeoutMs: 5_000,
    })
    const starting = runtime.start()
    const rejected = expect(starting).rejects.toBeDefined()
    await runtime.stop()
    await rejected
    expect(runtime.status.state).toBe('stopped')
  })

  test('意外退出后按退避自动重启', async () => {
    const flag = path.join(tmpdir(), `poietica-exit-${process.pid}-${Date.now()}.flag`)
    writeFileSync(flag, '1')
    const runtime = new RuntimeProcess({
      launch: {
        command: process.execPath,
        args: [worker],
        env: { RUNTIME_FIXTURE_EXIT_ONCE: flag },
      },
      logger: createTestLogger(),
      readyTimeoutMs: 5_000,
      autoRestart: true,
      backoffMs: [20],
    })
    try {
      await runtime.start()
      await waitUntil(() => runtime.status.attempt === 1 && runtime.status.state === 'ready')
      expect(runtime.status.state).toBe('ready')
      expect(runtime.status.attempt).toBe(1)
    } finally {
      await runtime.stop()
      rmSync(flag, { force: true })
    }
  })
})
