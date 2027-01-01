import type { Thread } from '@poietica/conversation/contract'
import type { ConversationService } from '@poietica/conversation/services'
import { createId } from '@poietica/foundation'
import { type Database, openDatabase } from '@poietica/storage/sqlite'
import { createTestLogger, type FakeClock, fakeClock } from '@poietica/testing/core'
import type { Workspace } from '@poietica/workspace/contract'
import type { WorkspacesService } from '@poietica/workspace/services'
import type { AutomationAttention, AutomationDraft, AutomationRun } from '../../contract/entities'
import { migrations } from '../migrations'
import { type AutomationsRepository, createAutomationsRepository } from '../repository'
import { createRunner } from '../runner'
import { createScheduler } from '../scheduler'
import { createAutomationsService } from '../service'

export function createTestDatabase(): { db: Database; repo: AutomationsRepository } {
  const db = openDatabase(':memory:')
  const moduleDb = db.forModule('automations')
  for (const m of migrations) moduleDb.exec(m.sql)
  return { db, repo: createAutomationsRepository(moduleDb) }
}

export function testWorkspace(id = 'ws1', path = 'D:/ws'): Workspace {
  return {
    id,
    path,
    name: id,
    createdAt: 0,
    lastOpenedAt: 0,
    exists: true,
    mode: 'local',
    sourceWorkspaceId: null,
    repositoryRoot: null,
    from: null,
    baseCommit: null,
    branch: null,
  }
}

export function stubWorkspaces(workspaces: readonly Workspace[] = [testWorkspace()]): WorkspacesService {
  const byId = new Map(workspaces.map((w) => [w.id, w]))
  return {
    get: (id) => byId.get(id) ?? null,
    requireUsable(id) {
      const ws = byId.get(id)
      if (ws === undefined) throw new Error(`workspaces.not_found: ${id}`)
      return ws
    },
    list: () => workspaces,
  }
}

export function stubConversation(): ConversationService & {
  readonly created: { workspaceId: string; title: string }[]
  readonly submitted: { threadId: string; text: string; clientTurnId: string }[]
  readonly cancelled: string[]
  readonly cancelledTokens: string[]
  setState(threadId: string, state: Thread['state']): void
  activate(threadId: string, clientTurnId: string): void
  setReply(threadId: string, clientTurnId: string, text: string): void
} {
  const threads = new Map<string, Thread>()
  const activeTurns = new Map<string, string>()
  const created: { workspaceId: string; title: string }[] = []
  const submitted: { threadId: string; text: string; clientTurnId: string }[] = []
  const cancelled: string[] = []
  const cancelledTokens: string[] = []
  const replies = new Map<string, string>()
  return {
    created,
    submitted,
    cancelled,
    cancelledTokens,
    createThread(init) {
      const id = createId()
      const thread: Thread = {
        id,
        workspaceId: init.workspaceId,
        sourceWorkspaceId: init.workspaceId,
        worktree: null,
        title: init.title,
        titleSource: 'user',
        posture: init.posture,
        origin: init.origin,
        state: 'idle',
        pendingInteraction: null,
        hasSession: false,
        sessionId: null,
        forkedFrom: null,
        pinned: false,
        archived: false,
        createdAt: 0,
        updatedAt: 0,
      }
      threads.set(id, thread)
      created.push({ workspaceId: init.workspaceId, title: init.title })
      return thread
    },
    async submit(input) {
      const clientTurnId = input.clientTurnId ?? createId()
      activeTurns.set(input.threadId, clientTurnId)
      submitted.push({ threadId: input.threadId, text: input.text, clientTurnId })
    },
    async cancel(threadId) {
      cancelled.push(threadId)
      activeTurns.delete(threadId)
    },
    async cancelTurn(threadId, clientTurnId) {
      if (activeTurns.get(threadId) !== clientTurnId) return false
      cancelled.push(threadId)
      cancelledTokens.push(clientTurnId)
      activeTurns.delete(threadId)
      return true
    },
    async finalReply(threadId, clientTurnId) {
      return replies.get(`${threadId}:${clientTurnId}`) ?? null
    },
    get: (threadId) => threads.get(threadId) ?? null,
    setState(threadId, state) {
      const thread = threads.get(threadId)
      if (thread !== undefined) threads.set(threadId, { ...thread, state })
    },
    activate(threadId, clientTurnId) {
      activeTurns.set(threadId, clientTurnId)
    },
    setReply(threadId, clientTurnId, text) {
      replies.set(`${threadId}:${clientTurnId}`, text)
    },
  }
}

export interface UnitDeps {
  readonly db: Database
  readonly repo: AutomationsRepository
  readonly clock: FakeClock
  readonly conversation: ReturnType<typeof stubConversation>
  readonly workspaces: WorkspacesService
}

export function unitDeps(o: { readonly clock?: FakeClock; readonly workspaces?: WorkspacesService } = {}): UnitDeps {
  const { db, repo } = createTestDatabase()
  return {
    db,
    repo,
    clock: o.clock ?? fakeClock(),
    conversation: stubConversation(),
    workspaces: o.workspaces ?? stubWorkspaces(),
  }
}

export function fullDraft(overrides: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    title: '晨会动态',
    prompt: '汇总进展',
    schedule: { cron: '*/1 * * * *', at: null, timeZone: 'UTC' },
    workspaceId: 'ws1',
    posture: 'auto-edit',
    model: null,
    thinking: null,
    threadMode: 'new',
    threadId: null,
    notify: 'attention',
    catchUp: true,
    ...overrides,
  }
}

export function buildCore(o: { readonly workspaces?: WorkspacesService } = {}) {
  const d = unitDeps(o)
  const logger = createTestLogger()
  const updates: AutomationRun[] = []
  const attentions: AutomationAttention[] = []
  let changed = 0
  const runner = createRunner({
    repo: d.repo,
    conversation: d.conversation,
    workspaces: d.workspaces,
    clock: d.clock,
    logger,
    emitRunUpdated: (run) => updates.push(run),
    emitAttention: (a) => attentions.push(a),
    emitChanged: () => {
      changed++
    },
  })
  const scheduler = createScheduler({ repo: d.repo, runner, clock: d.clock, logger })
  const service = createAutomationsService({
    repo: d.repo,
    runner,
    conversation: d.conversation,
    workspaces: d.workspaces,
    clock: d.clock,
    logger,
    onScheduleChanged: () => scheduler.refresh(),
  })
  return { ...d, logger, runner, service, scheduler, updates, attentions, changed: () => changed }
}
