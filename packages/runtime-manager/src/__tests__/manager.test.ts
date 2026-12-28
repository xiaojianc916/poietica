import { describe, expect, test } from 'bun:test'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { arpMethods } from '@poietica/runtime-protocol'
import { createTestLogger } from '@poietica/test-kit'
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

  test('起进程、ARP 握手、注入方法、关停', async () => {
    const runtime = new RuntimeProcess({
      launch: { command: process.execPath, args: [worker] },
      logger: createTestLogger(),
      readyTimeoutMs: 5_000,
    })
    await runtime.start()
    expect(runtime.status.state).toBe('ready')
    expect(await runtime.request('session.ping', {})).toEqual({ ok: true })
    expect(await runtime.request(arpMethods.ping, {})).toMatchObject({ at: expect.any(String) })
    await runtime.stop()
    expect(runtime.status.state).toBe('stopped')
  })
})
