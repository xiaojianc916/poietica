import { describe, expect, test } from 'bun:test'
import type { AgentEvent } from '@poietica/agent-model'
import type { AttachmentsService } from '@poietica/feature-attachments/core-api'
import type { JournalService } from '@poietica/feature-journal/core-api'
import { SessionPool } from '@poietica/feature-runs/core'
import { createThreadsRepository } from '@poietica/feature-threads/core'
import { EventRouter, TimelineHub } from '@poietica/feature-timeline/core'
import type { Workspace } from '@poietica/feature-workspaces/contract'
import type { WorkspacesService } from '@poietica/feature-workspaces/core-api'
import { AppError, createId, systemClock } from '@poietica/foundation'
import { EngineErrorCode } from '@poietica/runtime-protocol'
import { createFakeEngine, type FakeEngine, type ScenarioScript, writeFile } from '@poietica/runtime-protocol-testkit'
import { openDatabase } from '@poietica/storage-sqlite'
import { createTestLogger, tempDir, waitFor } from '@poietica/test-kit'
import type { QueueView, Thread } from '../../contract'
import { ConversationCore } from '../conversation'
import { migrations } from '../migrations'
import { fakeJournal } from './fake-journal'
import { deferredOpenEngine } from './helpers'
import { createTestSubmissionService, createTestThreads, createTestTurnService } from './test-threads'

/** 直接构造 ConversationCore：注入内存库、假工作区与假附件服务，比装整个内核更快也更聚焦 */
async function makeCore(
  overrides: { runtime?: FakeEngine; workspaces?: WorkspacesService; journal?: JournalService } = {},
) {
  const db = openDatabase(':memory:')
  for (const m of migrations) db.forModule('conversation').exec(m.sql)
  /* 用 systemClock：这些用例要观察「运行中」这一刻，fakeClock 不推时间就永远不开始 */
  const clock = systemClock
  const dir = await tempDir('conv-core-')
  const hub = new TimelineHub({ clock, emitEvents: () => undefined, emitReset: () => undefined })

  const workspaces: WorkspacesService =
    overrides.workspaces ??
    ({
      get: (id) =>
        id === 'ws1'
          ? ({
              id: 'ws1',
              path: dir.path,
              name: 'ws1',
              createdAt: 0,
              lastOpenedAt: 0,
              exists: true,
            } satisfies Workspace)
          : null,
      requireUsable(id) {
        const ws = this.get(id)
        if (ws === null) throw new Error('workspaces.not_found')
        return ws
      },
      list: () => [],
    } as WorkspacesService)

  const retained: { ids: readonly string[]; ownerKey: string }[] = []
  const copied: { from: string; to: string }[] = []
  const released: string[] = []
  const attachments: AttachmentsService = {
    importPaths: async () => [],
    resolve: (ids) => ids.map((id) => ({ id, name: id, mime: 'image/png', kind: 'image' as const, path: `/x/${id}` })),
    describe: (ids) =>
      ids.map((id) => ({
        id,
        name: id,
        mime: 'image/png',
        kind: 'image' as const,
        size: 1,
        previewUrl: null,
      })),
    retain: (ids, ownerKey) => {
      retained.push({ ids, ownerKey })
    },
    copyOwner: (from, to) => {
      copied.push({ from, to })
    },
    releaseOwner: (ownerKey) => {
      released.push(ownerKey)
    },
  }

  const settled: { threadId: string; outcome: string }[] = []
  const sampled: unknown[] = []
  const contextUsages: { threadId: string; usage: unknown }[] = []
  const messages: { threadId: string; at: number }[] = []
  /* 整条线程而不是 id：侧栏那格相对时间读的就是推送里带的 updatedAt */
  const updated: Thread[] = []
  const removed: string[] = []
  const submissionFailures: { threadId: string; clientTurnId: string; deliverAs: string; code: string }[] = []
  const submissionRemoved: string[] = []
  const queues: { threadId: string; queue: QueueView }[] = []
  const threadDeleted: string[] = []
  const states: { threadId: string; state: string }[] = []
  const fileChanges: { threadId: string; turn: number; path: string; before: string | null; after: string | null }[] =
    []
  const completedSteps: { threadId: string; stepId: string }[] = []

  const engine: FakeEngine = overrides.runtime ?? createFakeEngine()
  engine.freezeTools()

  const core = new ConversationCore({
    db: db.forModule('conversation'),
    submissionsService: createTestSubmissionService(db.forModule('conversation'), systemClock),
    turnService: createTestTurnService(systemClock),
    createEventRouter: (deps) => new EventRouter(deps),
    createSessionPool: (deps) => new SessionPool(deps),

    repo: createThreadsRepository(db.forModule('conversation')),
    threads: createTestThreads(db.forModule('conversation'), systemClock),
    journal: overrides.journal ?? fakeJournal(),
    runtime: engine,
    hub,
    workspaces,
    attachments,
    clock,
    logger: createTestLogger(),
    emitThreadUpdated: (t) => {
      updated.push(t)
    },
    emitThreadRemoved: (id) => {
      removed.push(id)
    },
    emitTurnState: (s) => {
      states.push({ threadId: s.threadId, state: s.state })
    },
    emitTurnDropped: () => undefined,
    emitQueue: (p) => {
      queues.push(p)
    },
    emitControls: () => undefined,
    emitCommandOutput: () => undefined,
    emitCommandsChanged: () => undefined,
    emitSideTopic: () => undefined,
    emitSideDelta: () => undefined,
    emitSideNotice: () => undefined,
    emitContextUsage: (p) => {
      contextUsages.push(p)
    },
    emitInteractionRequested: () => undefined,
    emitInteractionResolved: () => undefined,
    emitSubmissionChanged: () => undefined,
    emitSubmissionRemoved: (p) => {
      submissionRemoved.push(p.clientTurnId)
    },
    emitSubmissionFailed: (p) => {
      submissionFailures.push({
        threadId: p.threadId,
        clientTurnId: p.clientTurnId,
        deliverAs: p.deliverAs,
        code: p.error.code,
      })
    },
    enqueueThreadRemoved: (threadId) => {
      threadDeleted.push(threadId)
    },
    emitTurnSettled: (p) => {
      settled.push({ threadId: p.threadId, outcome: p.outcome })
    },
    emitUsageSampled: (p) => {
      sampled.push(p)
    },
    emitUserMessage: (p) => {
      messages.push(p)
    },
    /* 工具的写账交出去（照 turnSettled 那条：转发这一层自身就该被钉住，不是靠订阅方去测） */
    emitFileChanged: (p) => {
      fileChanges.push({ ...p })
    },
    onStepCompleted: (p) => {
      completedSteps.push(p)
    },
  })

  return {
    core,
    engine,
    clock,
    dir,
    db,
    retained,
    copied,
    released,
    settled,
    sampled,
    contextUsages,
    messages,
    updated,
    removed,
    submissionFailures,
    submissionRemoved,
    queues,
    threadDeleted,
    states,
    fileChanges,
    completedSteps,
    hub,
  }
}

/** 让会话稳定停在「忙」：一个 approval 交互会让 FakeEngine 暂停在 awaiting，直到 respond */
const BUSY_SCRIPT: ScenarioScript = () => [
  { kind: 'interaction', interaction: { kind: 'confirm', title: '继续吗', message: '等一句回答' } },
]

const submit = (core: ConversationCore, threadId: string, text: string) =>
  core.turns.submit({ threadId, clientTurnId: createId(), text, attachmentIds: [], skills: [], deliverAs: 'turn' })

/**
 * 「收下了、但一个 turn.upsert 都没产出」的会话桩（R-06 的 settleUnstarted 档）：
 * `submit` 只把状态推到 running，不推任何时间线 op —— 随后 `state = idle` 的事件要把它收成 failed。
 */
function stalledTurnEngine(engine: FakeEngine): FakeEngine {
  const open = engine.openSession.bind(engine)
  return Object.assign(engine, {
    async openSession(spec: Parameters<FakeEngine['openSession']>[0]) {
      const session = await open(spec)
      let running = false
      session.state = () => (running ? 'running' : 'idle')
      session.submit = async () => {
        running = true
      }
      return session
    },
  })
}

describe('conversation core（不经内核的直连测试）', () => {
  test('committed 事件先写 Journal 再广播', async () => {
    const appended: { threadId: string; agentId: string; events: readonly unknown[] }[] = []
    const journal: JournalService = {
      ...fakeJournal(),
      appendAndStamp: (threadId, agentId, events) => {
        appended.push({ threadId, agentId, events })
        return events
      },
    }
    const { core, dir, db } = await makeCore({ journal })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '你好')
    await new Promise((r) => setTimeout(r, 30))
    expect(appended.some((entry) => entry.threadId === row.id && entry.agentId === 'main')).toBe(true)
    expect(
      appended.flatMap((entry) => entry.events).some((event) => (event as { type?: string }).type === 'run.started'),
    ).toBe(true)
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('step.completed 交给 Core 的增量检查点钩子', async () => {
    const { core, completedSteps, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    core.onEvent(row.id, {
      type: 'timeline',
      agentId: 'main',
      events: [
        {
          type: 'step.completed',
          durability: 'committed',
          schema: 1,
          at: new Date(0).toISOString(),
          runId: 't1',
          turnId: 't1',
          step: { kind: 'step', stepId: 't1.2', turnId: 't1', ordinal: 2, state: 'completed' },
        },
      ],
    })
    expect(completedSteps).toEqual([{ threadId: row.id, stepId: 't1.2' }])
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('threads.create 不打开会话；submit 之后绑定会话文件', async () => {
    const { core, engine, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    expect(row.sessionFile).toBeNull()
    expect(core.threads.threadOf(row).hasSession).toBe(false)

    await submit(core, row.id, '你好')
    await new Promise((r) => setTimeout(r, 30))
    const after = core.threads.row(row.id)!
    expect(after.sessionFile).not.toBeNull()
    expect(core.threads.threadOf(after).hasSession).toBe(true)
    expect(engine.opened.length).toBe(1)
    expect(engine.opened[0]!.key).toBe(row.id)
    expect(engine.opened[0]!.posture).toBe('auto-edit') // 默认姿态
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('CV-4 clientTurnId 只写一次', async () => {
    /* 从 hub 的增量通知里读：那正是 UI 走的那条路 */
    const db = openDatabase(':memory:')
    for (const m of migrations) db.forModule('conversation').exec(m.sql)
    const dir = await tempDir('conv-core-')
    const clock = systemClock
    /* 线上形状：clientTurnId 只在这里有 */
    const batches: { seq: number; events: readonly AgentEvent[] }[] = []
    const hub = new TimelineHub({
      clock,
      emitEvents: (p) => batches.push({ seq: p.seq, events: p.events }),
      emitReset: () => undefined,
    })
    const workspaces = {
      get: (id: string) =>
        id === 'ws1'
          ? {
              id: 'ws1',
              path: dir.path,
              name: 'ws1',
              createdAt: 0,
              lastOpenedAt: 0,
              exists: true,
            }
          : null,
      requireUsable(id: string) {
        const ws = this.get(id)
        if (ws === null) throw new Error('workspaces.not_found')
        return ws
      },
      list: () => [],
    } as WorkspacesService
    const attachments: AttachmentsService = {
      importPaths: async () => [],
      resolve: (ids) =>
        ids.map((id) => ({ id, name: id, mime: 'image/png', kind: 'image' as const, path: `/x/${id}` })),
      describe: (ids) =>
        ids.map((id) => ({
          id,
          name: id,
          mime: 'image/png',
          kind: 'image' as const,
          size: 1,
          previewUrl: null,
        })),
      retain: () => undefined,
      copyOwner: () => undefined,
      releaseOwner: () => undefined,
    }
    const engine = createFakeEngine()
    engine.freezeTools()
    const core = new ConversationCore({
      db: db.forModule('conversation'),
      submissionsService: createTestSubmissionService(db.forModule('conversation'), systemClock),
      turnService: createTestTurnService(systemClock),
      createEventRouter: (deps) => new EventRouter(deps),
      createSessionPool: (deps) => new SessionPool(deps),

      repo: createThreadsRepository(db.forModule('conversation')),
      threads: createTestThreads(db.forModule('conversation'), systemClock),
      journal: fakeJournal(),
      runtime: engine,
      hub,
      workspaces,
      attachments,
      clock,
      logger: createTestLogger(),
      emitThreadUpdated: () => undefined,
      emitThreadRemoved: () => undefined,
      emitTurnState: () => undefined,
      emitTurnDropped: () => undefined,
      emitQueue: () => undefined,
      emitControls: () => undefined,
      emitInteractionRequested: () => undefined,
      emitInteractionResolved: () => undefined,
      emitSubmissionChanged: () => undefined,
      emitSubmissionRemoved: () => undefined,
      emitSubmissionFailed: () => undefined,
      emitTurnSettled: () => undefined,
      emitUsageSampled: () => undefined,
      emitCommandOutput: () => undefined,
      emitCommandsChanged: () => undefined,
      emitSideTopic: () => undefined,
      emitSideDelta: () => undefined,
      emitSideNotice: () => undefined,
      emitFileChanged: () => undefined,
      emitContextUsage: () => undefined,
      emitUserMessage: () => undefined,
    })
    const row = core.threads.create({ workspaceId: 'ws1' })
    const clientTurnId = createId()
    await core.turns.submit({
      threadId: row.id,
      clientTurnId,
      text: '首句',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await new Promise((r) => setTimeout(r, 60))

    const runs = batches
      .flatMap((b) => b.events)
      .filter(
        (event): event is Extract<AgentEvent, { type: 'run.started' | 'run.queued' }> =>
          event.type === 'run.started' || event.type === 'run.queued',
      )
    expect(runs.length).toBeGreaterThan(0)

    const stamped = runs.filter((event) => event.run.clientTurnId === clientTurnId)
    /*
     * **每条** run 事件都要带号（不是只带第一条）：收尾那条会把整条 turn 换掉，只在首条写的话
     * 界面判不出「真轮到了没」，会同时画出提交行与真实轮 —— 两个用户气泡。
     */
    expect(stamped.length).toBeGreaterThan(0)
    const turnId = stamped[0]!.run.turnId
    const allOnTurn = runs.filter((event) => event.run.turnId === turnId)
    expect(allOnTurn.every((event) => event.run.clientTurnId === clientTurnId)).toBe(true)

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('CV-10 取消后 outcome 为 cancelled', async () => {
    const { core, settled, dir, db } = await makeCore({ runtime: createFakeEngine({ script: BUSY_SCRIPT }) })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '开始')
    await new Promise((r) => setTimeout(r, 5))
    await core.turns.cancel(row.id)
    await new Promise((r) => setTimeout(r, 40))
    expect(settled.some((s) => s.outcome === 'cancelled')).toBe(true)
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('CV-10 引擎报错时 outcome 为 failed', async () => {
    const engine = createFakeEngine({
      script: () => [{ kind: 'fail', code: 'engine.upstream_error', message: '上游炸了' }],
    })
    const { core, settled, dir, db } = await makeCore({ runtime: engine })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '会失败')
    await new Promise((r) => setTimeout(r, 40))
    expect(settled.some((s) => s.outcome === 'failed')).toBe(true)
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('CV-5 删除空闲线程：会话文件被删、附件引用被释放、threads.removed 发出', async () => {
    const { core, engine, removed, released, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, 'hi')
    await new Promise((r) => setTimeout(r, 30))
    const file = core.threads.row(row.id)!.sessionFile!
    expect(engine.sessionFiles.exists(file)).resolves.toBe(true)

    await core.threads.delete(row.id)
    expect(removed).toContain(row.id)
    expect(released).toContain(`conversation:thread:${row.id}`)
    expect(await engine.sessionFiles.exists(file)).toBe(false)
    expect(core.threads.row(row.id)).toBeNull()
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('CV-5 删除运行中的线程被拒（thread_busy）', async () => {
    const { core, dir, db } = await makeCore({ runtime: createFakeEngine({ script: BUSY_SCRIPT }) })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '长任务')
    // FakeEngine 在下一拍才开始跑，先让它进入 running
    await new Promise((r) => setTimeout(r, 5))
    const session = core.turns.peek(row.id)
    if (session?.isBusy() === true) {
      const err = await core.threads.delete(row.id).catch((e: unknown) => e)
      expect((err as { code?: string }).code).toBe('conversation.thread_busy')
    }
    await core.turns.cancel(row.id).catch(() => undefined)
    await new Promise((r) => setTimeout(r, 30))
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * 用量走独立通道，不搭 controls.changed 那班车：控件表不变时它也得能更新
   * （真机故障「输入框没有用量显示」的另一半）。含 null 那一次有效报数。
   */
  test('上下文用量单独转发：引擎每报一次就发一次，null 也发（它是一次有效报数）', async () => {
    const contextUsage = { usedTokens: 27_200, windowTokens: 1_000_000, breakdown: null, session: null }
    const { core, contextUsages, dir, db } = await makeCore({
      runtime: createFakeEngine({
        contextUsage,
        script: () => [
          {
            kind: 'usage',
            usage: { provider: 'deepseek', model: 'v4-pro', input: 1, output: 2, cacheRead: 0, cacheWrite: 0, cost: 0 },
          },
        ],
      }),
    })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '你好')
    await new Promise((r) => setTimeout(r, 40))

    expect(contextUsages.length).toBeGreaterThan(0)
    expect(contextUsages.every((p) => p.threadId === row.id)).toBe(true)
    expect(contextUsages.at(-1)?.usage).toEqual(contextUsage)

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('CV-6 移除工作区：该工作区的线程被删除（运行中的先取消）', async () => {
    const { core, removed, dir, db } = await makeCore()
    const a = core.threads.create({ workspaceId: 'ws1' })
    const b = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, a.id, '第一句')
    await new Promise((r) => setTimeout(r, 30))
    await core.threads.removeWorkspaceThreads('ws1')
    expect(removed).toContain(a.id)
    expect(removed).toContain(b.id)
    expect(core.threads.row(a.id)).toBeNull()
    expect(core.threads.row(b.id)).toBeNull()
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * CV-3：**运行中提交 turn 被接受，并转为 followUp**。旧行为是当场抛 thread_busy ——
   * 「Core 即时回显」之后先存库再交接，交接时发现会话在忙就自动改成排队。
   */
  test('CV-3 运行中提交 turn 被接受并转为排队，steer 与 followUp 也被接受', async () => {
    const { core, engine, dir, db } = await makeCore({ runtime: createFakeEngine({ script: BUSY_SCRIPT }) })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '第一句')
    // 直接检查会话状态：FakeEngine 的 submit 立即返回、下一拍才 running
    await new Promise((r) => setTimeout(r, 5))
    const session = core.turns.peek(row.id)!
    expect(session.isBusy()).toBe(true)
    const second = await core.turns.submit({
      threadId: row.id,
      clientTurnId: createId(),
      text: '再来',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    expect(second.submission.status).toBe('pending')
    await core.turns.submit({
      threadId: row.id,
      clientTurnId: createId(),
      text: '插话',
      attachmentIds: [],
      skills: [],
      deliverAs: 'steer',
    })
    await core.turns.submit({
      threadId: row.id,
      clientTurnId: createId(),
      text: '排队',
      attachmentIds: [],
      skills: [],
      deliverAs: 'followUp',
    })
    await new Promise((r) => setTimeout(r, 40))
    void engine
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * 用量页「消息数量」的账源：**发出去的算一句**（含插话），**被拒的不算**。后者尤其要紧 ——
   * 计数若写在 `await session.submit` 之前，用户点了发送但对话正忙、屏幕上什么都没发生，
   * 账上却已经多了一句没说过的话。
   */
  test('US-7 发出去一句话算一句（插话也算）', async () => {
    const { core, messages, dir, db } = await makeCore({ runtime: createFakeEngine({ script: BUSY_SCRIPT }) })
    const row = core.threads.create({ workspaceId: 'ws1' })

    await submit(core, row.id, '第一句')
    /* 计数发生在后台交接成功之后（方案：慢事放后台），所以等一下。 */
    await new Promise((r) => setTimeout(r, 30))
    expect(messages.map((m) => m.threadId)).toEqual([row.id])

    await new Promise((r) => setTimeout(r, 5))
    expect(core.turns.peek(row.id)!.isBusy()).toBe(true)

    /* 插话同样过准入，所以照算一句（legacy 的口径）。 */
    await core.turns.submit({
      threadId: row.id,
      clientTurnId: createId(),
      text: '插话',
      attachmentIds: [],
      skills: [],
      deliverAs: 'steer',
    })
    await new Promise((r) => setTimeout(r, 30))
    expect(messages).toHaveLength(2)

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * 计数必须写在 `await session.submit` **之后**：引擎自己拒绝这一句时，屏幕上什么都没发生，
   * 账上不该多一句。失败落成提交的 `failed` 结局，所以判据是「那条提交 failed，且账上没多」。
   */
  test('US-7 引擎拒收这一句时不计数（计数在 await 之后）', async () => {
    const { core, engine, messages, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })

    /* 第一次老老实实走通，确认这条路上是会计数的。 */
    await submit(core, row.id, '第一句')
    await new Promise((r) => setTimeout(r, 30))
    expect(messages).toHaveLength(1)

    /*
     * 等这一轮跑完再换桩：**忙的时候第二句会在更早那一步被挡下**
     * （`session.state() !== 'idle'`），根本走不到 submit，也就验不到次序。
     */
    for (let i = 0; i < 40 && core.turns.peek(row.id)?.isBusy() === true; i += 1) {
      await new Promise((r) => setTimeout(r, 20))
    }
    expect(core.turns.peek(row.id)?.isBusy()).toBe(false)

    /* 把活会话的 submit 换成必抛的那一版：失败点落在 session.submit 内部。 */
    const live = core.turns.peek(row.id)!
    const original = live.submit.bind(live)
    live.submit = () => Promise.reject(new Error('引擎拒收'))

    const failedId = createId()
    await core.turns.submit({
      threadId: row.id,
      clientTurnId: failedId,
      text: '第二句',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await new Promise((r) => setTimeout(r, 30))
    /* 关键判据：被拒的这一次没有在账上留下痕迹。 */
    expect(messages).toHaveLength(1)

    live.submit = original
    void engine
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('附件：提交时 retain 到 conversation:thread:<id>，删除时 releaseOwner', async () => {
    const { core, retained, released, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    await core.turns.submit({
      threadId: row.id,
      clientTurnId: createId(),
      text: '带附件',
      attachmentIds: ['a1', 'a2'],
      skills: [],
      deliverAs: 'turn',
    })
    expect(retained).toEqual([{ ids: ['a1', 'a2'], ownerKey: `conversation:thread:${row.id}` }])
    await new Promise((r) => setTimeout(r, 30))
    await core.threads.delete(row.id)
    expect(released).toContain(`conversation:thread:${row.id}`)
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('引擎配置变化时空闲会话被释放、忙会话保留', async () => {
    const { core, dir, db } = await makeCore({ runtime: createFakeEngine({ script: BUSY_SCRIPT }) })
    const idle = core.threads.create({ workspaceId: 'ws1' })
    const busy = core.threads.create({ workspaceId: 'ws1' })
    await core.turns.open(idle.id)
    await submit(core, busy.id, '跑着')
    // 让忙会话真的进入 awaiting（交互是下一拍开始的）
    await new Promise((r) => setTimeout(r, 10))
    expect(core.turns.peek(idle.id)).toBeDefined()
    expect(core.turns.peek(busy.id)!.isBusy()).toBe(true)
    await core.turns.invalidateSessions()
    expect(core.turns.peek(idle.id)).toBeUndefined()
    expect(core.turns.peek(busy.id)).toBeDefined()
    await core.turns.cancel(busy.id).catch(() => undefined)
    await new Promise((r) => setTimeout(r, 30))
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * R-05 §3.2：会话被释放后，环形缓存里的补发历史必须一起丢掉 —— 里面可能躺着 base64 图片与
   * 长工具输出，而这份缓存随线程活到进程结束。
   */
  test('R-05 M4 会话释放后该线程的补发历史被丢弃，UI 将整读', async () => {
    const { core, hub, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '你好')
    await new Promise((r) => setTimeout(r, 40))
    const epoch = hub.position(row.id, 'main').epoch
    expect(hub.catchUp(row.id, 'main', epoch, 0).complete).toBe(true)

    await core.turns.invalidateSessions()
    expect(core.turns.peek(row.id)).toBeUndefined()
    const caught = hub.catchUp(row.id, 'main', epoch, 0)
    expect(caught.complete).toBe(false)

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * 工具写文件的账：引擎在写的那一刻报（before 只有那一刻拿得到），conversation 原样交出去。
   * 这一层只做转发 —— 存账与撤销归 review，但「转没转」得在这里钉住，否则改坏它没人发现。
   */
  test('引擎报 fileChanged：带轮号与本轮对话号原样转给 Core 事件', async () => {
    const { core, fileChanges, dir, db } = await makeCore({
      runtime: createFakeEngine({ script: () => [writeFile('src/a.ts', 'old\n', 'new\n')] }),
    })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '改一下')
    await waitFor(() => fileChanges.length > 0, { message: 'fileChanged 没有被转出去' })

    expect(fileChanges[0]).toEqual({
      threadId: row.id,
      turn: 1,
      path: 'src/a.ts',
      before: 'old\n',
      after: 'new\n',
    })

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('turnSettled 每轮结束都发（含正常完成）', async () => {
    const { core, settled, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '你好')
    await new Promise((r) => setTimeout(r, 60))
    expect(settled.length).toBeGreaterThan(0)
    expect(settled[0]!.outcome).toBe('completed')
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * R-03 缺陷 A（T1）：新线程的第一句话正在冷打开时被删 —— 打开中的会话 peek 不到。
   * 新语义：删除成功，打开被取消，落地即 dispose，且不绑定会话文件。
   */
  test('R-03 T1 打开中删除线程：会话被 dispose，不属于该线程的活会话不存在', async () => {
    const controlled = deferredOpenEngine()
    const { core, engine, dir, db } = await makeCore({ runtime: controlled.engine })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '第一句')

    // 打开停在中途：等待窗口里删除这一条
    await waitFor(() => controlled.pending.length === 1, { message: 'openSession 没有被调用' })
    expect(core.turns.peek(row.id)).toBeUndefined()
    // 删除会等这次打开收尾（release 的取消语义），所以先发起、再让打开落地
    const deleting = core.threads.delete(row.id)
    await new Promise((r) => setTimeout(r, 1))
    const session = await controlled.resolveOpen(0)
    await deleting
    expect(core.threads.row(row.id)).toBeNull()

    // 打开落地：被取消的那条一定被 dispose，且从未绑行为会话文件
    await waitFor(() => controlled.disposed.includes(session), { message: '打开中的会话没有被 dispose' })
    expect(engine.sessionFiles.exists(session.sessionFile)).resolves.toBe(false)
    expect(controlled.pending[0]!.sessionFile).toBeNull()

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * R-03 缺陷 E（T3）：线程删除后，按线程索引的进程内状态必须一起清掉
   * （router 的 runtime / claimed 与 submissions 的 lanes / pendingTurn）。
   */
  test('R-03 T3 删除线程后 router 与 submissions 的该线程状态都被清理', async () => {
    const { core, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, 'hi')
    await new Promise((r) => setTimeout(r, 40))
    expect(core.hasThreadState(row.id)).toBe(true)

    await core.threads.delete(row.id)
    expect(core.hasThreadState(row.id)).toBe(false)

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('队列与控件：acquire 之后转发给会话', async () => {
    const { core, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    const queue = await core.turns.queue(row.id)
    expect(queue.items).toEqual([])
    const controls = await core.turns.controls(row.id)
    expect(controls.posture).toBe('auto-edit')
    const next = await core.turns.setPostureAction(row.id, 'full-access')
    expect(next.posture).toBe('full-access')
    expect(core.threads.row(row.id)!.posture).toBe('full-access')
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * R-01 §5.2：队列的写操作只动**活会话**（peek 不 acquire）。
   *
   * 没有活会话时，冷启动一条会话去撤回 / 换层没有意义（新会话的队列一定是空的），
   * 而冷启动本身要开 omp 会话（磁盘 + 模型解析）—— 所以这两条必须抛 kernel.not_found，
   * 且 opened 计数保持 0。
   */
  test('R-01 队列写操作不开新会话：withdraw / move 抛 kernel.not_found 且 opened=0', async () => {
    const { core, engine, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })

    const withdrawError = await core.turns.withdraw(row.id, 'no-such-item').catch((e: unknown) => e)
    expect((withdrawError as { code?: string }).code).toBe('kernel.not_found')
    const moveError = await core.turns.move(row.id, 'no-such-item', 'steer').catch((e: unknown) => e)
    expect((moveError as { code?: string }).code).toBe('kernel.not_found')
    expect(engine.opened).toHaveLength(0)

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('R-01 queue.move 把一条 followUp 换到 steer：快照里那一项换了层', async () => {
    const { core, dir, db } = await makeCore({ runtime: createFakeEngine({ script: BUSY_SCRIPT }) })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '第一句')
    await new Promise((r) => setTimeout(r, 5))
    await core.turns.submit({
      threadId: row.id,
      clientTurnId: createId(),
      text: '排队的一句',
      attachmentIds: [],
      skills: [],
      deliverAs: 'followUp',
    })
    await new Promise((r) => setTimeout(r, 30))

    const before = await core.turns.queue(row.id)
    const item = before.items.find((entry) => entry.text === '排队的一句')!
    expect(item.deliverAs).toBe('followUp')

    const after = await core.turns.move(row.id, item.id, 'steer')
    const moved = after.items.find((entry) => entry.text === '排队的一句')!
    expect(moved.deliverAs).toBe('steer')

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /* R-20-1：排队项撤回之后，它的提交行跟着收口 —— 留着就是下次启动被改成 failed，旧对话冒出「提交未完成」 */
  test('R-20-1 撤回一条排队的话：提交行删掉并推 submissions.removed', async () => {
    const { core, dir, db, submissionRemoved } = await makeCore({ runtime: createFakeEngine({ script: BUSY_SCRIPT }) })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '第一句')
    await new Promise((r) => setTimeout(r, 5))
    const clientTurnId = createId()
    await core.turns.submit({
      threadId: row.id,
      clientTurnId,
      text: '排队的一句',
      attachmentIds: [],
      skills: [],
      deliverAs: 'followUp',
    })
    await new Promise((r) => setTimeout(r, 30))

    const item = (await core.turns.queue(row.id)).items.find((entry) => entry.text === '排队的一句')!
    await core.turns.withdraw(row.id, item.id)

    expect(submissionRemoved).toEqual([clientTurnId])
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /* 队列条要画缩略图：引擎快照只有号与正文，Core 按 ref 找回提交行把附件挂上 —— 读与推两条路都要有，换层后也不丢 */
  test('排队的一句带图：queue.get 与 queue.changed 都带着它的附件，换层之后还在', async () => {
    const { core, dir, db, queues } = await makeCore({ runtime: createFakeEngine({ script: BUSY_SCRIPT }) })
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, '第一句')
    await new Promise((r) => setTimeout(r, 5))
    await core.turns.submit({
      threadId: row.id,
      clientTurnId: createId(),
      text: '快点啊',
      attachmentIds: ['img-1'],
      skills: [],
      deliverAs: 'steer',
    })
    await new Promise((r) => setTimeout(r, 30))

    const item = (await core.turns.queue(row.id)).items.find((entry) => entry.text === '快点啊')!
    expect(item.attachments.map((a) => ({ id: a.id, kind: a.kind }))).toEqual([{ id: 'img-1', kind: 'image' }])
    const pushed = queues.at(-1)!.queue.items.find((entry) => entry.text === '快点啊')!
    expect(pushed.attachments.map((a) => a.id)).toEqual(['img-1'])

    const moved = (await core.turns.move(row.id, item.id, 'followUp')).items.find((entry) => entry.text === '快点啊')!
    expect(moved.attachments.map((a) => a.id)).toEqual(['img-1'])

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('interactions.respond 会话不在池中 → interaction_not_found', async () => {
    const { core, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    const err = await core.turns.respond(row.id, 'i1', { kind: 'dismiss' }).catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('conversation.interaction_not_found')
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('线程仓库：置顶在前、同组按 updatedAt 倒序、归档默认不列出', async () => {
    const { core, db, dir } = await makeCore()
    const a = core.threads.create({ workspaceId: 'ws1' })
    const b = core.threads.create({ workspaceId: 'ws1' })
    const c = core.threads.create({ workspaceId: 'ws1' })
    core.threads.setPinned(c.id, true)
    const listed = core.threads.list({ includeArchived: false })
    expect(listed[0]!.id).toBe(c.id)
    core.threads.setArchived(b.id, true)
    const after = core.threads.list({ includeArchived: false })
    expect(after.map((t) => t.id)).not.toContain(b.id)
    const all = core.threads.list({ includeArchived: true })
    expect(all.map((t) => t.id)).toContain(b.id)
    void a
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * 侧栏那格相对时间读 threads.updated 推送里的 updatedAt。两处都要对：
   * ① 发出去那一刻就改口（旧实现只在整轮跑完时写，冷启动开会话那几秒里还挂着「10 天」）；
   * ② 那一轮结束时也是先写库、再报行（旧顺序反过来，推出去的是旧时刻）。
   */
  test('发一句话：当场就推新的 updatedAt，跑完再推时仍是同一条事实', async () => {
    const { core, db, dir, updated, settled } = await makeCore()
    const thread = core.threads.create({ workspaceId: 'ws1' })
    /* 定名之后 autoTitle 不再动 updatedAt，这条用例量的就只是「有没有记活动」 */
    await core.threads.rename(thread.id, '一周前说过话的对话')
    /* 把这一行倒回十天前：与「发出这句话」拉开确定的一段落，不靠两次调用恰好跨毫秒 */
    const before = Date.now() - 10 * 24 * 60 * 60 * 1000
    db.forModule('conversation')
      .prepare('UPDATE conversation_threads SET updated_at = ? WHERE id = ?')
      .run(before, thread.id)

    await submit(core, thread.id, '今天又发了一句')

    /* ① 提交返回时（还没等 omp 开完会话）行上已经是新时刻 */
    const atSubmit = core.threads.row(thread.id)!.updatedAt
    expect(atSubmit).toBeGreaterThan(before)
    expect(updated.filter((t) => t.id === thread.id).at(-1)!.updatedAt).toBe(atSubmit)

    await waitFor(() => settled.some((entry) => entry.threadId === thread.id), { message: '这一轮没有结束' })

    /* ② 跑完那一刻同样：推出去的那一份与库里逐字一致 */
    const pushed = updated.filter((t) => t.id === thread.id).at(-1)!
    expect(core.threads.row(thread.id)!.updatedAt).toBeGreaterThanOrEqual(atSubmit)
    expect(pushed.updatedAt).toBe(core.threads.row(thread.id)!.updatedAt)
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('share：无会话 → thread_empty；有会话 → 交回 omp 分享的链接', async () => {
    const { core, db, dir } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    const err = await core.threads.shareThread(row.id).catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('conversation.thread_empty')
    await submit(core, row.id, 'hi')
    await new Promise((r) => setTimeout(r, 30))
    const shared = await core.threads.shareThread(row.id)
    expect(shared.url.startsWith('https://share.example/')).toBe(true)
    expect(shared.truncated).toBe(false)
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('fork：无会话 → thread_empty；有会话 → 新线程绑定新会话文件', async () => {
    const { core, db, dir } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    const err = await core.threads.fork(row.id, undefined).catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('conversation.thread_empty')
    await submit(core, row.id, 'hi')
    await new Promise((r) => setTimeout(r, 30))
    const forked = await core.threads.fork(row.id, undefined)
    expect(forked.forkedFrom).toBe(row.id)
    expect(forked.title).toBe(`${core.threads.row(row.id)!.title}（分支）`)
    expect(forked.sessionFile).not.toBeNull()
    expect(forked.sessionFile).not.toBe(core.threads.row(row.id)!.sessionFile)
    /* 再分叉一次：序号进一档，不再叠一段（分支） */
    const again = await core.threads.fork(forked.id, undefined)
    expect(again.forkedFrom).toBe(forked.id)
    expect(again.title).toBe(`${core.threads.row(row.id)!.title}（分支2）`)
    await core.dispose()
    db.close()
    await dir.dispose()
  })

  /*
   * R-06 §5 的 conversation 侧：所有「没送达」的结局都必须广播一次 submissionFailed。
   *
   * 少了它，automations 那边把运行记录收成 failed 的唯一机会只有重启 ——
   * 一条 open run 就能让这个任务此后不再被调度。
   */
  describe('R-06 submissionFailed / threadRemoved', () => {
    test('冷打开失败：恰好发一次，字段是提交行上的那一份', async () => {
      const engine = createFakeEngine()
      const { core, submissionFailures, dir, db } = await makeCore({ runtime: engine })
      engine.openSession = () => Promise.reject(new Error('工作区目录已改名'))

      const row = core.threads.create({ workspaceId: 'ws1' })
      await submit(core, row.id, '跑不起来的一句')
      await new Promise((r) => setTimeout(r, 40))

      expect(submissionFailures).toHaveLength(1)
      expect(submissionFailures[0]!.threadId).toBe(row.id)
      expect(submissionFailures[0]!.deliverAs).toBe('turn')
      expect(submissionFailures[0]!.code).toBe('kernel.internal')
      expect(submissionFailures[0]!.clientTurnId.length).toBeGreaterThan(0)

      await core.dispose()
      db.close()
      await dir.dispose()
    })

    test('settleUnstarted（引擎开轮前拒收）：发一次失败事件', async () => {
      /* 交给了 omp、但 omp 一个 turn.upsert 都没产出：这正是 settleUnstarted 管的那一档 */
      const { core, submissionFailures, dir, db } = await makeCore({ runtime: stalledTurnEngine(createFakeEngine()) })
      const row = core.threads.create({ workspaceId: 'ws1' })
      await submit(core, row.id, '被拒的一句')
      await new Promise((r) => setTimeout(r, 30))

      core.onEvent(row.id, { type: 'state', state: 'running', error: null })
      core.onEvent(row.id, {
        type: 'state',
        state: 'idle',
        error: { code: 'engine.upstream_error', message: '模型不可用' },
      })

      expect(submissionFailures).toHaveLength(1)
      expect(submissionFailures[0]!.threadId).toBe(row.id)
      expect(submissionFailures[0]!.code).toBe('engine.upstream_error')

      await core.dispose()
      db.close()
      await dir.dispose()
    })

    test('cancelUnhanded（取消还没交出去的提交）：发一次失败事件', async () => {
      const { core, submissionFailures, dir, db } = await makeCore({ runtime: stalledTurnEngine(createFakeEngine()) })
      const row = core.threads.create({ workspaceId: 'ws1' })
      await submit(core, row.id, '取消的一句')
      await new Promise((r) => setTimeout(r, 30))

      await core.turns.cancel(row.id)

      expect(submissionFailures).toHaveLength(1)
      expect(submissionFailures[0]!.code).toBe('conversation.submit_cancelled')

      await core.dispose()
      db.close()
      await dir.dispose()
    })

    test('recoverOnStart（Core 重启留下 pending）：发一次失败事件，库与推 UI 同步', async () => {
      const db = openDatabase(':memory:')
      const moduleDb = db.forModule('conversation')
      for (const m of migrations) moduleDb.exec(m.sql)
      const dir = await tempDir('conv-core-')
      const hub = new TimelineHub({ clock: systemClock, emitEvents: () => undefined, emitReset: () => undefined })
      const engine = createFakeEngine()
      engine.freezeTools()

      /* 上一代进程留下的行直接写进库（正常路径写不出来：构造期就 recoverOnStart 了） */
      moduleDb
        .prepare(
          `INSERT INTO conversation_threads
             (id, workspace_id, title, title_source, posture, origin, created_at, updated_at)
           VALUES ('T-old', 'ws1', '上一代', 'user', 'auto-edit', 'user', 1, 1)`,
        )
        .run()
      moduleDb
        .prepare(
          `INSERT INTO conversation_submissions
             (client_turn_id, thread_id, text, attachments, skills, requested_as, status, turn_id,
              error_code, error_message, rev, created_at, updated_at)
           VALUES ('C-old', 'T-old', '没来得及发出', '[]', '[]', 'turn', 'pending', NULL, NULL, NULL, 1, 1, 1)`,
        )
        .run()

      const failures: { clientTurnId: string; code: string }[] = []
      const submissions: { status: string }[] = []
      const core = new ConversationCore({
        db: moduleDb,
        submissionsService: createTestSubmissionService(moduleDb, systemClock),
        turnService: createTestTurnService(systemClock),
        createEventRouter: (deps) => new EventRouter(deps),
        createSessionPool: (deps) => new SessionPool(deps),
        repo: createThreadsRepository(moduleDb),
        threads: createTestThreads(moduleDb, systemClock),
        journal: fakeJournal(),
        runtime: engine,
        hub,
        workspaces: {
          get: () => null,
          requireUsable() {
            throw new Error('workspaces.not_found')
          },
          list: () => [],
        } as unknown as WorkspacesService,
        attachments: {
          resolve: () => [],
          describe: () => [],
          retain: () => undefined,
          copyOwner: () => undefined,
          releaseOwner: () => undefined,
        } as unknown as AttachmentsService,
        clock: systemClock,
        logger: createTestLogger(),
        emitThreadUpdated: () => undefined,
        emitThreadRemoved: () => undefined,
        emitTurnState: () => undefined,
        emitTurnDropped: () => undefined,
        emitQueue: () => undefined,
        emitControls: () => undefined,
        emitCommandOutput: () => undefined,
        emitCommandsChanged: () => undefined,
        emitSideTopic: () => undefined,
        emitSideDelta: () => undefined,
        emitSideNotice: () => undefined,
        emitFileChanged: () => undefined,
        emitContextUsage: () => undefined,
        emitInteractionRequested: () => undefined,
        emitInteractionResolved: () => undefined,
        emitSubmissionChanged: (s) => submissions.push({ status: s.status }),
        emitSubmissionRemoved: () => undefined,
        emitSubmissionFailed: (p) => failures.push({ clientTurnId: p.clientTurnId, code: p.error.code }),
        emitTurnSettled: () => undefined,
        emitUsageSampled: () => undefined,
        emitUserMessage: () => undefined,
      })

      expect(failures).toEqual([{ clientTurnId: 'C-old', code: 'conversation.core_restarted' }])
      /* 库、推 UI、事件三样都要，缺一样界面就还画着那条 pending 气泡 */
      expect(submissions).toEqual([{ status: 'failed' }])
      expect(
        moduleDb.prepare(`SELECT status FROM conversation_submissions WHERE client_turn_id = 'C-old'`).get(),
      ).toEqual({ status: 'failed' })

      await core.dispose()
      db.close()
      await dir.dispose()
    })

    test('删除线程：outbox 入队与 RPC 通知同时发出（钩子只有一个发出点）', async () => {
      const { core, removed, threadDeleted, dir, db } = await makeCore()
      const row = core.threads.create({ workspaceId: 'ws1' })
      await submit(core, row.id, 'hi')
      await new Promise((r) => setTimeout(r, 40))

      await core.threads.delete(row.id)

      expect(removed).toEqual([row.id])
      expect(threadDeleted).toEqual([row.id])

      await core.dispose()
      db.close()
      await dir.dispose()
    })
  })
})

/*
 * R-08-7：门面只留真正的编排，三份服务以只读属性公开。
 *
 * 这条用例钉住的是**接线形状**而不是某个行为：handlers / conversation-service 直接调
 * `core.threads` / `core.turns` / `core.submissions`，所以这三个属性必须是活的对象；
 * 反过来，谁再往门面上加一个纯转发方法，这里就会红 —— 那正是这条审查要防的。
 */
/*
 * 真实故障：归档里一部分对话怎么都删不掉（「删除失败，请重试。」）。删除要动两处存储 —— 库里的行与 omp 的会话文件，
 * 原先先删文件再删行，文件那一步一抛（omp 从没落过盘 → session_file_missing），行就永远删不掉。
 */
describe('删除与会话文件回收（先记账，后动手）', () => {
  test('会话文件删不掉时线程照样删掉：行没了、threads.removed 发出、文件留在回收队列；重试后出队', async () => {
    const { core, engine, removed, released, dir, db } = await makeCore()
    const row = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, row.id, 'hi')
    await new Promise((r) => setTimeout(r, 30))
    const file = core.threads.row(row.id)!.sessionFile!

    const files = engine.sessionFiles as { delete: (file: string) => Promise<void> }
    const realDelete = files.delete
    files.delete = async () => {
      throw new AppError(EngineErrorCode.sessionFileMissing, `会话文件不存在：${file}`)
    }
    await core.threads.delete(row.id)
    expect(core.threads.row(row.id)).toBeNull()
    expect(removed).toContain(row.id)
    expect(released).toContain(`conversation:thread:${row.id}`)
    const queued = db
      .forModule('conversation')
      .prepare<{ session_file: string; attempts: number }>('SELECT session_file, attempts FROM conversation_reclaim')
      .all()
    expect(queued).toEqual([{ session_file: file, attempts: 1 }])

    /* 下次启动：回收队列重试 */
    files.delete = realDelete
    expect(await core.threads.reclaimPending()).toEqual({ reclaimed: 1, failed: 0 })
    expect(await engine.sessionFiles.exists(file)).toBe(false)
    expect(db.forModule('conversation').prepare('SELECT session_file FROM conversation_reclaim').all()).toEqual([])

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('启动对账：行上绑着、文件却不在的线程解绑，回到「还没有会话」；文件在的不动', async () => {
    const { core, dir, db } = await makeCore()
    const ghost = core.threads.create({ workspaceId: 'ws1' })
    /* 坏账：会话一打开就绑了路径，omp 却从没落过盘 */
    db.forModule('conversation')
      .prepare('UPDATE conversation_threads SET session_id = ?, session_file = ? WHERE id = ?')
      .run('never', `${dir.path}/never-written.jsonl`, ghost.id)
    const real = core.threads.create({ workspaceId: 'ws1' })
    await submit(core, real.id, 'hi')
    await new Promise((r) => setTimeout(r, 30))
    const realFile = core.threads.row(real.id)!.sessionFile
    expect(realFile).not.toBeNull()

    expect(await core.threads.reconcileSessionFiles()).toEqual({ unbound: 1 })
    expect(core.threads.row(ghost.id)!.sessionFile).toBeNull()
    expect(core.threads.row(ghost.id)!.sessionId).toBeNull()
    expect(core.threads.row(real.id)!.sessionFile).toBe(realFile)

    /* 解绑之后照常删得掉 */
    await core.threads.delete(ghost.id)
    expect(core.threads.row(ghost.id)).toBeNull()

    await core.dispose()
    db.close()
    await dir.dispose()
  })
})

describe('R-08-7: 门面的形状', () => {
  test('三份服务可从门面直接取到，且是同一批实例（跨服务的惰性闭包还接得上）', async () => {
    const { core, dir, db } = await makeCore()

    const row = core.threads.create({ workspaceId: 'ws1' })
    await core.turns.open(row.id)

    /* threads 认得出刚才开出来的会话（它内部的 stateOf 走的是同一份池子） */
    expect(core.threads.threadOf(core.threads.requireRow(row.id)).hasSession).toBe(true)
    /* turns 的池子里也确实有一条（两条路读的是同一个 SessionPool） */
    expect(core.turns.peek(row.id)).toBeDefined()
    /* 提交服务共享同一份库：提交后能按线程读出这一条 */
    await submit(core, row.id, 'hi')
    expect(core.submissions.viewOfThread(row.id, new Set())).toHaveLength(1)

    await core.dispose()
    db.close()
    await dir.dispose()
  })

  test('门面上只剩编排与测试观察口：没有纯转发方法', async () => {
    const { core, dir, db } = await makeCore()
    const facade = Object.getOwnPropertyNames(Object.getPrototypeOf(core)).filter((n) => n !== 'constructor')

    expect(facade.sort()).toEqual(['dispose', 'hasThreadState', 'onEvent'])
    /* 三份服务是构造期就装好的实例属性（不是每次访问现造的） */
    expect(Object.getOwnPropertyNames(core).sort()).toEqual(['pool', 'router', 'submissions', 'threads', 'turns'])

    await core.dispose()
    db.close()
    await dir.dispose()
  })
})
