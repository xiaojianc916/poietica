import { describe, expect, test } from 'bun:test'
import { RpcPeer } from '@poietica/rpc'
import { transportPair } from '@poietica/rpc/testing'
import { ARP_VERSION, arpMethods } from '@poietica/runtime/contract'
import { createRuntimeKernel } from '@poietica/runtime/kernel'
import { createTestLogger, fakeClock, tempDir } from '@poietica/testing/core'
import { createFakeEngine } from '@poietica/testing/runtime'
import { createArpHandlers } from '../handlers'
import { createOmpRuntimeWorker } from '../runtime'

describe('omp ARP over runtime-kernel', () => {
  test('session.call submit 后的 AgentEvent 经 runtime.event 流出', async () => {
    const clock = fakeClock()
    const engine = createFakeEngine({ clock })
    engine.freezeTools()
    const [workerSide, coreSide] = transportPair()
    const worker = createOmpRuntimeWorker({
      engine,
      transport: workerSide,
      logger: createTestLogger(),
      info: { runtimeVersion: 'test', engineVersion: 'fake' },
    })
    const events: { key: string; event: { type: string } }[] = []
    const core = new RpcPeer({
      name: 'arp-event-core',
      transport: coreSide,
      logger: createTestLogger(),
      onNotification: (method, params) => {
        if (method !== 'runtime.event') return
        const value = params as { key: string; event: { type: string } }
        events.push(value)
      },
    })
    const dir = await tempDir('omp-arp-events-')
    try {
      await core.request(arpMethods.sessionOpen, {
        key: 'k',
        cwd: dir.path,
        sessionFile: null,
        posture: 'auto-edit',
        model: null,
        thinking: null,
      })
      await core.request(arpMethods.sessionCall, {
        key: 'k',
        method: 'submit',
        args: [
          {
            text: '你好',
            images: [],
            files: [],
            skills: [],
            deliverAs: 'turn',
          },
        ],
      })
      for (let i = 0; i < 10; i += 1) await clock.advanceAsync(20)
      expect(events.some((entry) => entry.key === 'k' && entry.event.type === 'timeline')).toBe(true)
      await core.request(arpMethods.sessionClose, { key: 'k' })
    } finally {
      core.dispose()
      await worker.dispose()
      await dir.dispose()
    }
  })

  test('session.call 交回方法返回值：命令表与侧问查询不是空对象', async () => {
    const engine = createFakeEngine()
    engine.freezeTools()
    const [workerSide, coreSide] = transportPair()
    const arp = createArpHandlers({ engine, callCore: async () => ({}), emit: () => undefined })
    const kernel = createRuntimeKernel({
      transport: workerSide,
      logger: createTestLogger(),
      info: { runtimeVersion: 'test', engineVersion: 'fake' },
      handlers: arp.handlers,
    })
    const core = new RpcPeer({ name: 'arp-return-core', transport: coreSide, logger: createTestLogger() })
    const dir = await tempDir('omp-arp-return-')
    try {
      await core.request(arpMethods.sessionOpen, {
        key: 'k',
        cwd: dir.path,
        sessionFile: null,
        posture: 'auto-edit',
        model: null,
        thinking: null,
      })
      const commands = await core.request(arpMethods.sessionCall, { key: 'k', method: 'commands', args: [] })
      expect(Array.isArray(commands)).toBe(true)
      const topics = await core.request(arpMethods.sessionCall, { key: 'k', method: 'sideTopics', args: [] })
      expect(topics).toEqual([])
      const cancelled = await core.request(arpMethods.sessionCall, {
        key: 'k',
        method: 'cancelSide',
        args: [null],
      })
      expect(cancelled).toBe(false)
      await core.request(arpMethods.sessionClose, { key: 'k' })
    } finally {
      core.dispose()
      kernel.peer.dispose()
      await arp.dispose()
      await dir.dispose()
    }
  })

  test('hello 后直接调 session.*，事件通道保持空闲', async () => {
    const engine = createFakeEngine()
    engine.freezeTools()
    const [workerSide, coreSide] = transportPair()
    const arp = createArpHandlers({ engine, callCore: async () => ({}), emit: () => undefined })
    const kernel = createRuntimeKernel({
      transport: workerSide,
      logger: createTestLogger(),
      info: { runtimeVersion: 'test', engineVersion: 'fake' },
      handlers: arp.handlers,
    })
    const notifications: string[] = []
    const core = new RpcPeer({
      name: 'arp-test-core',
      transport: coreSide,
      logger: createTestLogger(),
      onNotification: (method) => {
        notifications.push(method)
      },
    })
    const dir = await tempDir('omp-arp-kernel-')
    try {
      const hello = (await core.request(arpMethods.hello, { protocolVersion: ARP_VERSION, coreVersion: '0.5.20' })) as {
        capabilities: string[]
      }
      expect(hello.capabilities).toEqual(expect.arrayContaining([arpMethods.sessionOpen, arpMethods.sessionPage]))
      await core.request(arpMethods.sessionOpen, {
        key: 'k',
        cwd: dir.path,
        sessionFile: null,
        posture: 'auto-edit',
        model: null,
        thinking: null,
      })
      const page = (await core.request(arpMethods.sessionPage, { key: 'k', agentId: 'main', beforeTurnId: null })) as {
        items: unknown[]
      }
      expect(page.items).toEqual([])
      await core.request(arpMethods.sessionClose, { key: 'k' })
      expect(notifications).toEqual([])
    } finally {
      core.dispose()
      kernel.peer.dispose()
      await arp.dispose()
      await dir.dispose()
    }
  })
})
