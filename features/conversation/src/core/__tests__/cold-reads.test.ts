import { describe, expect, test } from 'bun:test'
import { SessionPool } from '@poietica/feature-runs/core'
import { createThreadsRepository } from '@poietica/feature-threads/core'
import { EventRouter, TimelineHub } from '@poietica/feature-timeline/core'
import { createId, systemClock } from '@poietica/foundation'
import type { ContextUsage } from '@poietica/runtime-protocol'
import { createFakeEngine, type FakeEngine } from '@poietica/runtime-protocol-testkit'
import { openDatabase } from '@poietica/storage-sqlite'
import { createTestLogger, tempDir, waitFor } from '@poietica/test-kit'
import { ConversationCore } from '../conversation'
import { migrations } from '../migrations'
import { fakeJournal } from './fake-journal'
import { createTestSubmissionService, createTestThreads, createTestTurnService } from './test-threads'

const USAGE: ContextUsage = { usedTokens: 1200, windowTokens: 8000, breakdown: null, session: null }

async function makeCore(
  options: {
    readonly contextUsage?: ContextUsage
    readonly refusedControls?: readonly ('setPosture' | 'setThinking' | 'respond' | 'withdraw')[]
  } = {},
) {
  const db = openDatabase(':memory:')
  const moduleDb = db.forModule('conversation')
  for (const m of migrations) moduleDb.exec(m.sql)
  const dir = await tempDir('conv-cold-')
  const clock = systemClock
  const engine: FakeEngine = createFakeEngine({
    clock,
    thinkingLevels: ['low', 'high'],
    ...(options.contextUsage === undefined ? {} : { contextUsage: options.contextUsage }),
    ...(options.refusedControls === undefined ? {} : { refusedControls: options.refusedControls }),
  })
  engine.freezeTools()
  const states: { threadId: string; state: string }[] = []
  const core = new ConversationCore({
    db: moduleDb,
    submissionsService: createTestSubmissionService(moduleDb, systemClock),
    turnService: createTestTurnService(systemClock),
    createEventRouter: (deps) => new EventRouter(deps),
    createSessionPool: (deps) => new SessionPool(deps),
    repo: createThreadsRepository(moduleDb),
    threads: createTestThreads(moduleDb, clock),
    journal: fakeJournal(),
    runtime: engine,
    hub: new TimelineHub({ clock, emitEvents: () => undefined, emitReset: () => undefined }),
    workspaces: { requireUsable: () => ({ id: 'ws1', path: dir.path, name: 'ws' }) } as never,
    attachments: {
      describe: () => [],
      retain: () => undefined,
      releaseOwner: () => undefined,
      resolve: () => [],
      copyOwner: () => undefined,
    } as never,
    clock,
    logger: createTestLogger(),
    emitThreadUpdated: () => undefined,
    emitThreadRemoved: () => undefined,
    emitTurnState: (s) => {
      states.push({ threadId: s.threadId, state: s.state })
    },
    emitTurnDropped: () => undefined,
    emitQueue: () => undefined,
    emitControls: () => undefined,
    emitCommandOutput: () => undefined,
    emitCommandsChanged: () => undefined,
    emitSideTopic: () => undefined,
    emitSideDelta: () => undefined,
    emitSideNotice: () => undefined,
    emitContextUsage: () => undefined,
    emitInteractionRequested: () => undefined,
    emitInteractionResolved: () => undefined,
    emitSubmissionChanged: () => undefined,
    emitSubmissionRemoved: () => undefined,
    emitTurnSettled: () => undefined,
    emitSubmissionFailed: () => undefined,
    emitUsageSampled: () => undefined,
    emitUserMessage: () => undefined,
  })
  const turn = async (threadId: string, text: string): Promise<void> => {
    const settledBefore = states.filter((s) => s.threadId === threadId && s.state === 'idle').length
    await core.turns.submit({
      threadId,
      clientTurnId: createId(),
      text,
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await waitFor(() => states.filter((s) => s.threadId === threadId && s.state === 'idle').length > settledBefore)
  }
  const finish = async (): Promise<void> => {
    await core.dispose()
    db.close()
    await dir.dispose()
  }
  return { core, engine, turn, finish }
}

describe('控制命令等 Runtime 确认后才落库', () => {
  test('改姿态被 Runtime 拒绝：调用方收到错误，线程表仍是旧姿态', async () => {
    const t = await makeCore({ refusedControls: ['setPosture'] })
    const row = t.core.threads.create({ workspaceId: 'ws1', posture: 'ask' })
    await t.turn(row.id, '先跑一轮')

    await expect(t.core.turns.setPostureAction(row.id, 'full-access')).rejects.toBeDefined()
    expect(t.core.threads.requireRow(row.id).posture).toBe('ask')
    expect(t.core.turns.peek(row.id)?.controls().posture).toBe('ask')
    await t.finish()
  })

  test('改思考深度成功：返回的是 Runtime 应用后的控件表', async () => {
    const t = await makeCore()
    const row = t.core.threads.create({ workspaceId: 'ws1', thinking: 'low' })
    await t.turn(row.id, '先跑一轮')

    const controls = await t.core.turns.setThinking(row.id, 'high')
    expect(controls.thinking.current).toBe('high')
    await t.finish()
  })
})

describe('看对话不开会话（性能方案 P4）', () => {
  test('还没落过盘的线程：四个读都不开会话；控件表是按行上初始三格的草稿表', async () => {
    const t = await makeCore()
    const row = t.core.threads.create({
      workspaceId: 'ws1',
      model: { provider: 'fake', id: 'second' },
      thinking: 'low',
      posture: 'full-access',
    })

    const controls = await t.core.turns.controls(row.id)
    expect(controls.model.current).toEqual({ provider: 'fake', id: 'second' })
    expect(controls.thinking.current).toBe('low')
    expect(controls.posture).toBe('full-access')
    expect(await t.core.turns.queue(row.id)).toEqual({ items: [], modes: { steer: 'all', followUp: 'all' } })
    expect((await t.core.turns.commands(row.id)).map((c) => c.name)).not.toContain('compact')
    expect(await t.core.turns.sideTopics(row.id)).toEqual([])
    expect(t.engine.opened).toHaveLength(0)
    await t.finish()
  })

  test('落过盘的线程关掉以后：控件表照快照冷读、与活会话那份对得上；队列、命令、话题都不开会话', async () => {
    const t = await makeCore()
    const row = t.core.threads.create({ workspaceId: 'ws1', posture: 'ask' })
    await t.turn(row.id, '第一句')
    await t.core.turns.setModel(row.id, { provider: 'fake', id: 'second' })
    await t.core.turns.setThinking(row.id, 'high')
    const topic = await t.core.turns.askSide(row.id, '旁边问一句', null)
    await waitFor(async () => (await t.core.turns.sideTopics(row.id))[0]?.turns[0]?.status === 'complete')
    const live = await t.core.turns.controls(row.id)
    const liveTopics = await t.core.turns.sideTopics(row.id)
    await t.core.turns.close(row.id)
    expect(t.core.turns.peek(row.id)).toBeUndefined()
    const opened = t.engine.opened.length

    const cold = await t.core.turns.controls(row.id)
    expect(cold.model.current).toEqual({ provider: 'fake', id: 'second' })
    expect(cold.model.current).toEqual(live.model.current)
    expect(cold.model.choices.map((c) => c.ref)).toContainEqual({ provider: 'fake', id: 'second' })
    expect(cold.thinking).toEqual(live.thinking)
    expect(cold.posture).toBe(live.posture)
    expect(cold.planMode).toBe(live.planMode)
    expect(cold.goal).toBe(live.goal)
    expect(await t.core.turns.queue(row.id)).toEqual({ items: [], modes: { steer: 'all', followUp: 'all' } })
    expect((await t.core.turns.commands(row.id)).map((c) => c.name)).toContain('compact')
    const coldTopics = await t.core.turns.sideTopics(row.id)
    expect(coldTopics.map((x) => x.id)).toEqual([topic.id])
    expect(coldTopics).toEqual(liveTopics)
    expect(t.engine.opened).toHaveLength(opened)
    await t.finish()
  })

  test('上下文用量跟进快照：关掉以后冷读的控件表带着最后一次报数', async () => {
    const t = await makeCore({ contextUsage: USAGE })
    const row = t.core.threads.create({ workspaceId: 'ws1' })
    await t.turn(row.id, '算一下用量')
    await t.core.turns.close(row.id)

    expect((await t.core.turns.controls(row.id)).context).toEqual(USAGE)
    await t.finish()
  })
})
