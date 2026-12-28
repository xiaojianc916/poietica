import { describe, expect, test } from 'bun:test'
import { IDLE_TTL_MS, MAX_IDLE_SESSIONS, SessionPool, SWEEP_INTERVAL_MS } from '@poietica/feature-runs/core'
import type { EngineSession, OpenSessionSpec } from '@poietica/runtime-protocol'
import { createFakeEngine, type ScenarioScript } from '@poietica/runtime-protocol-testkit'
import { createTestLogger, fakeClock, waitFor } from '@poietica/test-kit'
import { deferredOpenEngine } from './helpers'

const specOf = (threadId: string): OpenSessionSpec => ({
  key: threadId,
  cwd: 'C:\\tmp',
  sessionFile: null,
  posture: 'auto-edit',
  model: null,
  thinking: null,
})

function poolFor(opts: { clock: ReturnType<typeof fakeClock> }) {
  const engine = createFakeEngine()
  engine.freezeTools()
  const released: string[] = []
  const pool = new SessionPool({
    runtime: engine,
    clock: opts.clock,
    logger: createTestLogger(),
    describe: specOf,
    onOpened: () => undefined,
    onEvent: () => undefined,
    onReleased: (threadId) => released.push(threadId),
  })
  return { pool, released }
}

function controlledPool(opts: {
  clock: ReturnType<typeof fakeClock>
  script?: ScenarioScript
  onOpened?: (threadId: string, session: EngineSession) => void
}) {
  const controlled = deferredOpenEngine(createFakeEngine(opts.script === undefined ? {} : { script: opts.script }))
  const engine = controlled.engine
  const openedCalls: string[] = []
  const released: string[] = []
  const pool = new SessionPool({
    runtime: engine,
    clock: opts.clock,
    logger: createTestLogger(),
    describe: specOf,
    onOpened: (threadId, session) => {
      openedCalls.push(threadId)
      opts.onOpened?.(threadId, session)
    },
    onEvent: () => undefined,
    onReleased: (threadId) => released.push(threadId),
  })

  return {
    pool,
    runtime: engine,
    get pending() {
      return controlled.pending
    },
    disposed: controlled.disposed,
    openedCalls,
    released,
    resolveOpen: controlled.resolveOpen,
  }
}

async function flushMicrotasks(times = 16): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

describe('CV-7 会话池：并发 acquire 只打开一次', () => {
  test('打开失败后再次 acquire 会重新打开（失败的 promise 不留表）', async () => {
    const clock = fakeClock()
    const engine = createFakeEngine()
    engine.freezeTools()
    let calls = 0
    const original = engine.openSession.bind(engine)
    const broken = {
      ...engine,
      async openSession(spec: OpenSessionSpec): Promise<EngineSession> {
        calls += 1
        if (calls === 1) throw new Error('boom')
        return original(spec)
      },
    } as typeof engine
    const pool = new SessionPool({
      runtime: broken,
      clock,
      logger: createTestLogger(),
      describe: (threadId) => ({
        key: threadId,
        cwd: 'C:\\tmp',
        sessionFile: null,
        posture: 'auto-edit',
        model: null,
        thinking: null,
      }),
      onOpened: () => undefined,
      onEvent: () => undefined,
      onReleased: () => undefined,
    })
    await expect(pool.acquire('t1')).rejects.toThrow('boom')
    const session = await pool.acquire('t1')
    expect(session).toBeDefined()
    expect(calls).toBe(2)
    await pool.dispose()
  })
})

describe('R-03 §4.1 会话池：打开中的释放 / 换代 / 绑定失败', () => {
  test('P1 打开中 release：打开完成即丢弃，acquire 得到 kernel.cancelled', async () => {
    const clock = fakeClock()
    const c = controlledPool({ clock })
    const acquired = c.pool.acquire('t1')
    let released = false
    const releasedDone = c.pool.release('t1').then(() => {
      released = true
    })
    await flushMicrotasks()
    expect(released).toBe(false)
    expect(c.disposed).toHaveLength(0)

    const session = await c.resolveOpen(0)
    await releasedDone
    expect(released).toBe(true)
    expect(c.disposed).toEqual([session])
    expect(c.pool.peek('t1')).toBeUndefined()
    expect(c.openedCalls).not.toContain('t1')
    const err = await acquired.catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('kernel.cancelled')
  })

  test('P3 忙会话 invalidate 后第一次 idle 才释放；下一次 acquire 重新打开', async () => {
    const clock = fakeClock()
    const c = controlledPool({
      clock,
      script: () => [{ kind: 'interaction', interaction: { kind: 'confirm', title: '继续吗', message: '等一句回答' } }],
    })
    const acquired = c.pool.acquire('t1')
    const session = await c.resolveOpen(0)
    expect(await acquired).toBe(session)
    await session.submit({ text: '跑起来', images: [], files: [], skills: [], deliverAs: 'turn' })
    await clock.advanceAsync(1)
    expect(session.isBusy()).toBe(true)

    await c.pool.invalidate()
    expect(c.pool.peek('t1')).toBe(session)
    expect(c.disposed).toHaveLength(0)

    await session.cancel()
    await waitFor(() => c.released.includes('t1'), { message: '旧代会话没有在空闲时释放' })
    expect(c.pool.peek('t1')).toBeUndefined()
    expect(c.disposed).toEqual([session])

    const again = c.pool.acquire('t1')
    await c.resolveOpen(1)
    expect(await again).not.toBe(session)
    expect(c.runtime.opened.length).toBe(2)
  })

  test('P6 回归：并发 acquire 只打开一次；忙会话不会被溢出驱逐', async () => {
    const clock = fakeClock()
    const c = controlledPool({
      clock,
      script: () => [{ kind: 'interaction', interaction: { kind: 'confirm', title: '继续吗', message: '等一句回答' } }],
    })
    const concurrent = Promise.all([c.pool.acquire('busy'), c.pool.acquire('busy'), c.pool.acquire('busy')])
    expect(c.pending.length).toBe(1)
    const busy = await c.resolveOpen(0)
    expect((await concurrent).every((session) => session === busy)).toBe(true)

    await busy.submit({ text: '跑起来', images: [], files: [], skills: [], deliverAs: 'turn' })
    await clock.advanceAsync(1)
    expect(busy.isBusy()).toBe(true)

    for (let i = 1; i <= MAX_IDLE_SESSIONS + 2; i++) {
      const pending = c.pool.acquire(`idle-${i}`)
      await c.resolveOpen(i)
      await pending
    }
    expect(c.released.length).toBeGreaterThan(0)
    expect(c.pool.peek('busy')).toBe(busy)
    expect(c.disposed).not.toContain(busy)
  })
})

describe('CV-8 会话池：空闲上限与 TTL', () => {
  test('7 个空闲会话 → 最久未用的 1 个被释放', async () => {
    const clock = fakeClock()
    const { pool, released } = poolFor({ clock })
    for (let i = 1; i <= MAX_IDLE_SESSIONS + 1; i++) {
      clock.advance(1)
      await pool.acquire(`t${i}`)
    }
    clock.advance(1)
    await pool.acquire('t8')
    expect(released).toContain('t1')
    expect(released.length).toBeGreaterThan(0)
    await pool.dispose()
  })

  test('空闲 10 分钟（fakeClock）被释放；忙的不释放', async () => {
    const clock = fakeClock()
    const { pool, released } = poolFor({ clock })
    await pool.acquire('idle')
    await pool.acquire('busy')
    const busy = pool.peek('busy')!
    await busy.submit({ text: 'hi', images: [], files: [], skills: [], deliverAs: 'turn' })
    await clock.advanceAsync(IDLE_TTL_MS + SWEEP_INTERVAL_MS + 1)
    await clock.advanceAsync(1)
    expect(released).toContain('idle')
    expect(released).not.toContain('busy')
    await pool.dispose()
  })
})
