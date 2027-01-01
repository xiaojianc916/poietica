import { describe, expect, test } from 'bun:test'
import { type Clock, systemClock } from '@poietica/foundation'
import type { EngineSession, SubmitInput } from '@poietica/runtime/contract'
import type { TranscriptPage } from '@poietica/runtime/model'
import { openDatabase } from '@poietica/storage/sqlite'
import { createTestLogger, fakeClock, waitFor } from '@poietica/testing/core'
import type { WorkspacesService } from '@poietica/workspace/services'
import type { AttachmentsService } from '../../../services/attachments'
import type { SubmissionRow, SubmissionsRepository, SubmissionWriteLeasePort } from '../../../services/runs'
import { createSubmissionsRepository, LEASE_WAIT_POLL_MS, LEASE_WAIT_TIMEOUT_MS, SubmissionService } from '../../runs'
import { migrations } from '../migrations'

function serviceOf(
  overrides: {
    readonly session?: (submits: SubmitInput[]) => EngineSession
    readonly failures?: { clientTurnId: string; deliverAs: string; code: string }[]
    readonly removed?: string[]
    readonly lease?: SubmissionWriteLeasePort
    readonly clock?: Clock
    readonly autoTitle?: (threadId: string, text: string) => void
  } = {},
): {
  service: SubmissionService
  repo: SubmissionsRepository
} {
  const db = openDatabase(':memory:')
  for (const m of migrations) db.forModule('conversation').exec(m.sql)
  db.forModule('conversation')
    .prepare(
      `INSERT INTO conversation_threads (id, workspace_id, title, title_source, posture, origin, pinned, archived, created_at, updated_at)
       VALUES ('t1', 'ws1', 't', 'auto', 'auto-edit', 'user', 0, 0, 0, 0),
              ('t2', 'ws1', 't', 'auto', 'auto-edit', 'user', 0, 0, 0, 0)`,
    )
    .run()
  const repo = createSubmissionsRepository(db.forModule('conversation'))
  const workspaces = { requireUsable: () => undefined } as unknown as WorkspacesService
  const attachments = {
    describe: () => [],
    resolve: () => [],
    retain: () => undefined,
  } as unknown as AttachmentsService
  const submits: SubmitInput[] = []
  const service = new SubmissionService({ repo, clock: overrides.clock ?? systemClock, logger: createTestLogger() })
  service.configure({
    workspaces,
    attachments,
    requireThread: (threadId) => ({ id: threadId, workspaceId: 'ws1' }),
    autoTitle: overrides.autoTitle ?? (() => undefined),
    markActivity: () => undefined,
    emitChanged: () => undefined,
    emitRemoved: (p) => {
      overrides.removed?.push(p.clientTurnId)
    },
    emitFailed: (p) => {
      overrides.failures?.push({ clientTurnId: p.clientTurnId, deliverAs: p.deliverAs, code: p.error.code })
    },
    acquireSession: async () => {
      if (overrides.session === undefined) throw new Error('这条用例不交接')
      return overrides.session(submits)
    },
    emitUserMessage: () => undefined,
    ...(overrides.lease === undefined ? {} : { writeLease: overrides.lease }),
  })
  return { service, repo }
}

function rowOf(clientTurnId: string, turnId: string | null): SubmissionRow {
  return {
    clientTurnId,
    threadId: 't1',
    origin: 'user',
    text: 'hi',
    attachments: [],
    skills: [],
    requestedAs: 'turn',
    status: 'started',
    turnId,
    error: null,
    rev: 1,
    createdAt: 0,
    updatedAt: 0,
  }
}

const submitOf = (
  service: SubmissionService,
  clientTurnId: string,
  text: string,
  deliverAs: 'turn' | 'followUp' | 'steer' = 'turn',
  threadId = 't1',
) => service.submit({ threadId, clientTurnId, text, attachmentIds: [], skills: [], deliverAs })

function fakeSession(submits: SubmitInput[], busy = false): EngineSession {
  let live = busy
  return {
    sessionId: 's1',
    sessionFile: 's1.jsonl',
    state: () => (live ? 'running' : 'idle'),
    isBusy: () => live,
    submit: async (input: SubmitInput) => {
      submits.push(input)
      live = true
    },
  } as unknown as EngineSession
}

describe('提交的来历：定时任务投的那段话不参与起名', () => {
  test('automation 的提交不调 autoTitle；人打的那句照旧', () => {
    const titles: string[] = []
    const { service } = serviceOf({ autoTitle: (_threadId, text) => titles.push(text) })
    service.submit({
      threadId: 't1',
      clientTurnId: 'a1',
      text: '【定时任务】自检 · 手动运行',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
      origin: 'automation',
    })
    expect(titles).toEqual([])
    submitOf(service, 'u1', '你好')
    expect(titles).toEqual(['你好'])
  })
})

describe('R-08-5 重启后排队的话不再静默丢失', () => {
  test('recoverOnStart 把 queued 也收成 failed(core_restarted) 并广播失败事件', () => {
    const failures: { clientTurnId: string; deliverAs: string; code: string }[] = []
    const { service, repo } = serviceOf({ failures })
    repo.insert({ ...rowOf('c1', null), status: 'queued', requestedAs: 'followUp', text: '排队的一句' })
    repo.insert({ ...rowOf('c2', null), status: 'pending', requestedAs: 'turn', text: '没交出去的一句' })
    repo.insert({
      ...rowOf('c3', 'turn-9'),
      status: 'started',
      requestedAs: 'turn',
      text: '在跑的一句',
      updatedAt: Date.now(),
    })

    service.recoverOnStart()

    expect(repo.get('c1')?.status).toBe('failed')
    expect(repo.get('c1')?.error?.code).toBe('conversation.core_restarted')
    expect(repo.get('c2')?.status).toBe('failed')
    expect(repo.get('c3')?.status).toBe('started')
    expect(failures).toEqual([
      { clientTurnId: 'c1', deliverAs: 'followUp', code: 'conversation.core_restarted' },
      { clientTurnId: 'c2', deliverAs: 'turn', code: 'conversation.core_restarted' },
    ])
  })

  test('重试一条失败的 followUp：会话空闲时按新一轮交出去（不再记成排队）', async () => {
    const submits: SubmitInput[] = []
    const { service, repo } = serviceOf({ session: () => fakeSession(submits) })
    repo.insert({
      ...rowOf('c1', null),
      status: 'failed',
      requestedAs: 'followUp',
      error: { code: 'x', message: 'x' },
    })

    service.retry('c1')
    await waitFor(() => submits.length > 0)

    expect(submits.map((input) => input.deliverAs)).toEqual(['turn'])
    expect(repo.get('c1')?.status).toBe('pending')
  })

  test('重试失败的 followUp 与插话：会话还在忙时按原方式排队', async () => {
    for (const requestedAs of ['followUp', 'steer'] as const) {
      const submits: SubmitInput[] = []
      const { service, repo } = serviceOf({ session: () => fakeSession(submits, true) })
      repo.insert({
        ...rowOf('c1', null),
        status: 'failed',
        requestedAs,
        error: { code: 'x', message: 'x' },
      })

      service.retry('c1')
      await waitFor(() => submits.length > 0)

      expect(submits.map((input) => input.deliverAs)).toEqual([requestedAs])
      expect(repo.get('c1')?.status).toBe('queued')
    }
  })
})

describe('R-20-1 排队项收口', () => {
  async function queuedOne(
    over: { removed?: string[]; failures?: { clientTurnId: string; deliverAs: string; code: string }[] } = {},
  ) {
    const submits: SubmitInput[] = []
    const ctx = serviceOf({ ...over, session: () => fakeSession(submits, true) })
    submitOf(ctx.service, 'c1', '第二句')
    await waitFor(() => ctx.repo.get('c1')?.status === 'queued')
    return { ...ctx, submits }
  }

  test('submit 返回时会话事件还没到：不把已送达的一句误判成 dropped', async () => {
    const submits: SubmitInput[] = []
    const { service, repo } = serviceOf({
      session: () => ({
        ...fakeSession(submits, false),
        submit: async (input: SubmitInput) => {
          submits.push(input)
        },
      }),
    })
    submitOf(service, 'c1', 'hi')
    await waitFor(() => submits.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(repo.get('c1')).toMatchObject({ status: 'pending', error: null })
  })

  test('送达 → 删行并推 removed（之后 recoverOnStart 不会再把它改成 failed）', async () => {
    const removed: string[] = []
    const failures: { clientTurnId: string; deliverAs: string; code: string }[] = []
    const { service, repo } = await queuedOne({ removed, failures })

    service.settleQueued('t1', 'c1', 'delivered')
    service.recoverOnStart()

    expect(repo.get('c1')).toBeNull()
    expect(removed).toEqual(['c1'])
    expect(failures).toEqual([])
  })

  test('撤回 → 删行并推 removed', async () => {
    const removed: string[] = []
    const { service, repo } = await queuedOne({ removed })
    service.settleQueued('t1', 'c1', 'withdrawn')
    expect(repo.get('c1')).toBeNull()
    expect(removed).toEqual(['c1'])
  })

  test('被 omp 丢弃 → failed(submit_dropped)，并广播失败事件', async () => {
    const failures: { clientTurnId: string; deliverAs: string; code: string }[] = []
    const { service, repo } = await queuedOne({ failures })
    service.settleQueued('t1', 'c1', 'dropped')
    expect(repo.get('c1')?.status).toBe('failed')
    expect(repo.get('c1')?.error?.code).toBe('conversation.submit_dropped')
    expect(failures).toEqual([{ clientTurnId: 'c1', deliverAs: 'turn', code: 'conversation.submit_dropped' }])
  })

  test('幂等：别的线程、已开轮、已失败、不存在的号一律不动', async () => {
    const removed: string[] = []
    const { service, repo } = await queuedOne({ removed })
    repo.insert({ ...rowOf('c2', 'turn-2'), status: 'started' })
    repo.insert({ ...rowOf('c3', null), status: 'failed', error: { code: 'x', message: 'x' } })

    service.settleQueued('t2', 'c1', 'delivered')
    service.settleQueued('t1', 'c2', 'delivered')
    service.settleQueued('t1', 'c3', 'withdrawn')
    service.settleQueued('t1', 'nope', 'delivered')

    expect(repo.get('c1')?.status).toBe('queued')
    expect(repo.get('c2')?.status).toBe('started')
    expect(repo.get('c3')?.status).toBe('failed')
    expect(removed).toEqual([])
  })
})

describe('R1 排队上下文在失败路径收口', () => {
  async function pendingTurn() {
    const submits: SubmitInput[] = []
    let live: 'idle' | 'running' = 'idle'
    const ctx = serviceOf({
      session: () =>
        ({
          sessionId: 's1',
          sessionFile: 's1.jsonl',
          state: () => live,
          isBusy: () => live !== 'idle',
          submit: async (input: SubmitInput) => {
            submits.push(input)
            live = 'running'
          },
        }) as unknown as EngineSession,
    })
    submitOf(ctx.service, 'c1', '引擎收下但没开轮')
    await waitFor(() => ctx.repo.get('c1')?.status === 'pending' && submits.length === 1)
    await Bun.sleep(0)
    return { ...ctx, submits }
  }

  test('settleUnstarted：pending 收成 failed 后不再残留，重复收口不再改状态', async () => {
    const { service, repo } = await pendingTurn()
    expect(service.has('t1')).toBe(true)

    service.settleUnstarted('t1', { code: 'conversation.submit_dropped', message: '引擎没开轮' })
    service.settleUnstarted('t1', { code: 'conversation.submit_dropped', message: '引擎没开轮' })

    expect(repo.get('c1')?.status).toBe('failed')
    expect(repo.get('c1')?.error?.code).toBe('conversation.submit_dropped')
    expect(service.has('t1')).toBe(false)
  })

  test('cancelUnhanded：未交给 omp 的 pending 收成 failed 后不再残留，重复取消不再改状态', async () => {
    const { service, repo } = await pendingTurn()
    expect(service.has('t1')).toBe(true)

    service.cancelUnhanded('t1')
    service.cancelUnhanded('t1')

    expect(repo.get('c1')?.status).toBe('failed')
    expect(repo.get('c1')?.error?.code).toBe('conversation.submit_cancelled')
    expect(service.has('t1')).toBe(false)
  })

  function leaseFixture() {
    let holder: string | null = null
    let nextId = 0
    const lease = {
      acquire(input: { threadId: string }) {
        if (holder !== null && holder !== input.threadId)
          return { granted: false as const, holder: { threadId: holder } }
        holder = input.threadId
        return { granted: true as const, lease: { id: `lease-${++nextId}` } }
      },
      release() {
        holder = null
      },
    }
    return lease
  }

  async function busyWorkspace(clock?: Clock) {
    const failures: { clientTurnId: string; deliverAs: string; code: string }[] = []
    let submits: SubmitInput[] = []
    const ctx = serviceOf({
      lease: leaseFixture(),
      failures,
      session: (all) => {
        submits = all
        return fakeSession(all)
      },
      ...(clock === undefined ? {} : { clock }),
    })
    submitOf(ctx.service, 'c0', '另一条对话正在写', 'turn', 't2')
    await waitFor(() => submits.length === 1)
    return { ...ctx, failures, submits }
  }

  test('等租约超时：收成可操作的 workspaces.write_busy，不再是无声的失败', async () => {
    const clock = fakeClock()
    const ctx = await busyWorkspace(clock)

    submitOf(ctx.service, 'c1', '等太久')
    await Bun.sleep(20)
    await clock.advanceAsync(LEASE_WAIT_TIMEOUT_MS + LEASE_WAIT_POLL_MS * 2)
    await waitFor(() => ctx.failures.length === 1)

    expect(ctx.failures[0]).toMatchObject({ clientTurnId: 'c1', code: 'workspaces.write_busy' })
    expect(ctx.submits.map((entry) => entry.text)).toEqual(['另一条对话正在写'])
  })

  test('首句已交给引擎但还没开轮时再提交一句：第二句按 followUp 交出去，不卡在 pending', async () => {
    const submits: SubmitInput[] = []
    const session = fakeSession(submits)
    const ctx = serviceOf({ session: () => session })

    submitOf(ctx.service, 'c1', '第一句')
    await waitFor(() => submits.length === 1)
    await Bun.sleep(0)
    expect(ctx.repo.get('c1')?.status).toBe('pending')

    submitOf(ctx.service, 'c2', '补一句')
    await waitFor(() => submits.length === 2)
    await Bun.sleep(0)

    expect(submits.map((input) => [input.ref, input.deliverAs])).toEqual([
      ['c1', 'turn'],
      ['c2', 'followUp'],
    ])
    expect(ctx.repo.get('c2')?.status).toBe('queued')
  })
})

describe('历史页还原提交来历', () => {
  test('automation 提交对应的回合还原为 cron，人工提交保持 user', () => {
    const { service, repo } = serviceOf()
    repo.insert({ ...rowOf('a1', 't1'), origin: 'automation', status: 'started' })
    repo.insert({ ...rowOf('u1', 't2'), status: 'started' })
    const page: TranscriptPage = {
      items: [
        {
          kind: 'turn',
          turnId: 't1',
          ordinal: 1,
          state: 'completed',
          origin: { kind: 'user' },
          prompt: 'x',
          steps: [],
        },
        {
          kind: 'turn',
          turnId: 't2',
          ordinal: 2,
          state: 'completed',
          origin: { kind: 'user' },
          prompt: 'y',
          steps: [],
        },
      ],
      tasks: [],
      interactions: [],
      attachments: [],
      todos: [],
      prompts: [],
      meta: {},
      hasMoreOlder: false,
    }
    const stamped = service.stampPage('t1', page)
    const first = stamped.items[0]
    const second = stamped.items[1]
    expect(first?.kind === 'turn' ? [first.clientTurnId, first.origin] : undefined).toEqual(['a1', { kind: 'cron' }])
    expect(second?.kind === 'turn' ? [second.clientTurnId, second.origin] : undefined).toEqual(['u1', { kind: 'user' }])
  })
})
