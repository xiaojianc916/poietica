import { describe, expect, test } from 'bun:test'
import { systemClock } from '@poietica/foundation'
import type { AgentEvent, CommittedAgentEvent, TranscriptPage } from '@poietica/runtime/model'
import { openDatabase, runMigrations } from '@poietica/storage/sqlite'
import { createTestLogger } from '@poietica/testing/core'
import type { JournalService } from '../../../services/journal'
import { createJournalRepository, journalMigrations } from '../../journal'
import { TurnService } from '../../runs'

const AT = '2026-11-08T00:00:00.000Z'
const ENDED_AT = '2026-11-08T00:00:05.000Z'

function eventsOfTurn(
  ordinal: number,
  outcome: 'completed' | 'cancelled' | 'failed' = 'completed',
): CommittedAgentEvent[] {
  const turnId = `t${String(ordinal)}`
  const stepId = `${turnId}.1`
  const frameId = `${stepId}.f1`
  return [
    {
      type: 'run.started',
      durability: 'committed',
      schema: 1,
      at: AT,
      runId: turnId,
      run: {
        kind: 'turn',
        turnId,
        ordinal,
        state: 'running',
        origin: { kind: 'user' },
        prompt: `第 ${String(ordinal)} 轮`,
      },
    },
    {
      type: 'step.started',
      durability: 'committed',
      schema: 1,
      at: AT,
      turnId,
      step: { kind: 'step', stepId, turnId, ordinal: 1, state: 'running' },
    },
    {
      type: 'item.completed',
      durability: 'committed',
      schema: 1,
      at: AT,
      turnId,
      stepId,
      frame: { kind: 'text', frameId, role: 'assistant', text: `答 ${String(ordinal)}` },
    },
    {
      type: 'run.completed',
      durability: 'committed',
      schema: 1,
      at: AT,
      runId: turnId,
      outcome,
      endedAt: ENDED_AT,
      ...(outcome === 'failed' ? { error: '处理失败' } : {}),
    },
  ]
}

interface JournalReadRecord {
  readonly afterSeq: number
  readonly count: number
}

function countingJournal(base: JournalService): {
  readonly journal: Pick<JournalService, 'latestSeq' | 'read' | 'appendAndStamp'>
  readonly reads: JournalReadRecord[]
} {
  const reads: JournalReadRecord[] = []
  return {
    reads,
    journal: {
      latestSeq: (threadId, agentId) => base.latestSeq(threadId, agentId),
      read: (threadId, agentId, afterSeq, limit) => {
        const events = base.read(threadId, agentId, afterSeq, limit)
        reads.push({ afterSeq, count: events.length })
        return events
      },
      appendAndStamp: (threadId, agentId, events) => base.appendAndStamp(threadId, agentId, events),
    },
  }
}

function fallbackPage(): TranscriptPage {
  return {
    items: [{ kind: 'marker', markerId: 'session-file', marker: 'fallback' }],
    tasks: [],
    interactions: [],
    attachments: [],
    todos: [],
    prompts: [],
    meta: {},
    hasMoreOlder: false,
  } as TranscriptPage
}

function makeService(
  journal: Pick<JournalService, 'latestSeq' | 'read' | 'appendAndStamp'>,
  live?: { readonly page: (agentId: string, beforeTurnId: string | null) => Promise<TranscriptPage> },
) {
  const service = new TurnService({ clock: systemClock, logger: createTestLogger() })
  const fallbacks: string[] = []
  service.configure({
    runtime: {
      commandCatalog: async () => [],
      draftControls: async () => {
        throw new Error('unused')
      },
      models: {} as never,
      sessionFiles: {
        readPage: async () => {
          fallbacks.push('readPage')
          return fallbackPage()
        },
      } as never,
    },
    journal,
    repo: { controlsSnapshot: () => null } as never,
    pool: { peek: () => live } as never,
    router: { requestCancel: () => undefined },
    submissions: {} as never,
    workspaces: { requireUsable: () => ({ path: 'workspace' }) } as never,
    threads: {
      requireRow: () => ({
        workspaceId: 'ws1',
        sessionFile: 'session.jsonl',
        initialModel: null,
        initialThinking: null,
        posture: 'ask',
      }),
      threadOf: () => ({}) as never,
      setPosture: () => undefined,
    },
    emitThreadUpdated: () => undefined,
    emitUserMessage: () => undefined,
  })
  return { service, fallbacks }
}

function turnIds(page: TranscriptPage): string[] {
  return page.items.filter((item) => item.kind === 'turn').map((item) => (item.kind === 'turn' ? item.turnId : ''))
}

function cameFromSessionFile(page: TranscriptPage): boolean {
  return page.items.some((item) => item.kind === 'marker' && item.markerId === 'session-file')
}

function openJournal() {
  const db = openDatabase(':memory:')
  runMigrations(db, [{ moduleId: 'journal', migrations: journalMigrations }])
  const repository = createJournalRepository(db.forModule('journal'))
  return { db, repository }
}

function seed(
  repository: JournalService,
  ordinal: number,
  outcome: 'completed' | 'cancelled' | 'failed' = 'completed',
): readonly AgentEvent[] {
  return repository.appendAndStamp('th1', 'main', eventsOfTurn(ordinal, outcome))
}

describe('冷读页缓存', () => {
  test('同一线程重复读取命中快照，新事件只读增量，翻页不重读，forgetThread 后重读全量', async () => {
    const { db, repository } = openJournal()
    try {
      for (const ordinal of [1, 2, 3]) seed(repository, ordinal)
      const { journal, reads } = countingJournal(repository)
      const { service, fallbacks } = makeService(journal)

      const first = await service.page('th1', 'main', null)
      expect(turnIds(first)).toEqual(['t1', 't2', 't3'])
      expect(reads).toEqual([{ afterSeq: 0, count: 12 }])
      expect(fallbacks).toHaveLength(0)

      const again = await service.page('th1', 'main', null)
      expect(turnIds(again)).toEqual(['t1', 't2', 't3'])
      expect(reads).toHaveLength(1)

      seed(repository, 4)
      const updated = await service.page('th1', 'main', null)
      expect(turnIds(updated)).toEqual(['t1', 't2', 't3', 't4'])
      expect(reads).toEqual([
        { afterSeq: 0, count: 12 },
        { afterSeq: 12, count: 4 },
      ])

      const older = await service.page('th1', 'main', 't4')
      expect(turnIds(older)).toEqual(['t1', 't2', 't3'])
      expect(reads).toHaveLength(2)
      expect(fallbacks).toHaveLength(0)

      service.forgetThread('th1')
      const reloaded = await service.page('th1', 'main', null)
      expect(turnIds(reloaded)).toEqual(['t1', 't2', 't3', 't4'])
      expect(reads).toHaveLength(3)
      expect(reads[2]).toEqual({ afterSeq: 0, count: 16 })
    } finally {
      db.close()
    }
  })

  test('Journal 清空后回退会话文件，重新写入后从头折叠', async () => {
    const { db, repository } = openJournal()
    try {
      seed(repository, 1)
      const { journal, reads } = countingJournal(repository)
      const { service, fallbacks } = makeService(journal)

      expect(turnIds(await service.page('th1', 'main', null))).toEqual(['t1'])
      repository.clear('th1')
      expect(cameFromSessionFile(await service.page('th1', 'main', null))).toBe(true)
      expect(fallbacks).toHaveLength(1)

      seed(repository, 2)
      const rebuilt = await service.page('th1', 'main', null)
      expect(turnIds(rebuilt)).toEqual(['t2'])
      expect(fallbacks).toHaveLength(1)
      expect(reads.at(-1)).toEqual({ afterSeq: 0, count: 4 })
    } finally {
      db.close()
    }
  })

  test('Journal 追不上最新序号时回退会话文件且不缓存残缺结果', async () => {
    const behind: Pick<JournalService, 'latestSeq' | 'read' | 'appendAndStamp'> = {
      latestSeq: () => 5,
      read: () => eventsOfTurn(1).map((event, index) => ({ ...event, seq: index + 1 })),
      appendAndStamp: (_threadId, _agentId, events) => events,
    }
    const { service, fallbacks } = makeService(behind)
    expect(cameFromSessionFile(await service.page('th1', 'main', null))).toBe(true)
    expect(cameFromSessionFile(await service.page('th1', 'main', null))).toBe(true)
    expect(fallbacks).toHaveLength(2)
  })
})

function historyPage(states: Readonly<Record<string, 'completed' | 'running'>>): TranscriptPage {
  return {
    items: Object.entries(states).map(([turnId, state], index) => ({
      kind: 'turn' as const,
      turnId,
      ordinal: Number(turnId.slice(1)),
      state,
      origin: { kind: 'user' as const },
      prompt: `第 ${String(index + 1)} 轮`,
      steps: [],
    })),
    tasks: [],
    interactions: [],
    attachments: [],
    todos: [],
    prompts: [],
    meta: {},
    hasMoreOlder: false,
  } as TranscriptPage
}

describe('活会话历史页与 Journal 的回合状态', () => {
  test('已停止的回合保持 cancelled 与 Journal 的结束时间，不被历史投影改写成 completed', async () => {
    const { db, repository } = openJournal()
    try {
      seed(repository, 1, 'cancelled')
      const { journal } = countingJournal(repository)
      const live = { page: async () => historyPage({ t1: 'completed' }) }
      const { service } = makeService(journal, live)

      const page = await service.page('th1', 'main', null)
      const turn = page.items.find((item) => item.kind === 'turn')
      expect(turn?.kind === 'turn' && turn.state).toBe('cancelled')
      expect(turn?.kind === 'turn' && turn.endedAt).toBe(ENDED_AT)
    } finally {
      db.close()
    }
  })

  test('处理失败的回合同样保留 failed 与错误信息', async () => {
    const { db, repository } = openJournal()
    try {
      seed(repository, 1, 'failed')
      const { journal } = countingJournal(repository)
      const live = { page: async () => historyPage({ t1: 'completed' }) }
      const { service } = makeService(journal, live)

      const page = await service.page('th1', 'main', null)
      const turn = page.items.find((item) => item.kind === 'turn')
      expect(turn?.kind === 'turn' && turn.state).toBe('failed')
      expect(turn?.kind === 'turn' && turn.error).toBe('处理失败')
    } finally {
      db.close()
    }
  })

  test('Journal 没有记录的活会话回合与运行中的回合保持活页状态', async () => {
    const { db, repository } = openJournal()
    try {
      seed(repository, 1, 'completed')
      const { journal } = countingJournal(repository)
      const live = { page: async () => historyPage({ t1: 'completed', t2: 'running' }) }
      const { service } = makeService(journal, live)

      const page = await service.page('th1', 'main', null)
      const turns = page.items.filter((item) => item.kind === 'turn')
      expect(turns.map((item) => (item.kind === 'turn' ? item.state : ''))).toEqual(['completed', 'running'])
    } finally {
      db.close()
    }
  })
})

