import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { createTestLogger } from '@poietica/testing/core'
import { ArpSession, RuntimeProcess } from '../index'

const worker = path.join(import.meta.dir, 'fixtures', 'worker.ts')

async function withSession(
  work: (session: Awaited<ReturnType<typeof ArpSession.open>>) => Promise<void>,
): Promise<void> {
  const runtime = new RuntimeProcess({
    launch: { command: process.execPath, args: [worker] },
    logger: createTestLogger(),
    readyTimeoutMs: 5_000,
  })
  await runtime.start()
  try {
    const session = await ArpSession.open({
      spec: {
        key: 'fixture',
        cwd: 'C:\\work',
        sessionFile: null,
        posture: 'ask',
        model: null,
        thinking: null,
      },
      request: (method, params, timeoutMs) => runtime.request(method, params, timeoutMs),
      onError: () => undefined,
    })
    await work(session)
    await session.dispose()
  } finally {
    await runtime.stop()
  }
}

describe('控制命令等待 Worker 确认', () => {
  test('Worker 拒绝改姿态：调用方收到错误，本地控件表不变', async () => {
    await withSession(async (session) => {
      expect(session.controls().posture).toBe('ask')
      await expect(session.setPosture('full-access')).rejects.toThrow('运行时拒绝改姿态')
      expect(session.controls().posture).toBe('ask')
    })
  })

  test('Worker 应用成功：返回 Worker 给的权威控件表', async () => {
    await withSession(async (session) => {
      const controls = await session.setThinking('high')
      expect(controls.thinking.current).toBe('high')
      expect(session.controls().thinking.current).toBe('high')
    })
  })
})
