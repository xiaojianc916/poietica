import { AppError, type Clock, type Logger, SystemErrorCode } from '@poietica/foundation'
import {
  type Controls,
  EngineErrorCode,
  type EngineSession,
  type InteractionAnswer,
  type ModelRef,
  type Posture,
  type QueueSnapshot,
  type SideTopic,
  type SlashCommand,
} from '@poietica/runtime/contract'
import {
  EMPTY_THREAD_STATE,
  prependOlder,
  reduceAll,
  snapshotOf,
  type ThreadState,
  type TranscriptFrame,
  type TranscriptPage,
  type TranscriptTurn,
  turnOrdinal,
} from '@poietica/runtime/model'
import {
  controlsFromSnapshot,
  DEFAULT_POSTURE,
  MAIN_AGENT_ID,
  type QueueView,
  type SubmissionOrigin,
  type SubmissionView,
  type TurnState,
} from '../../contract/conversation'
import type { TurnServicePorts } from '../../services/runs'
import { TurnErrorCode } from '../../services/runs'

interface TurnServiceBaseDeps {
  readonly clock: Clock
  readonly logger: Logger
}

const IDLE_QUEUE: QueueSnapshot = { items: [], modes: { steer: 'all', followUp: 'all' } }
const JOURNAL_READ_LIMIT = 100_000
const JOURNAL_PAGE_SIZE = 20
const JOURNAL_CACHE_LIMIT = 8

interface ReplyState {
  run: 'none' | 'assistant' | 'aside'
  text: string
}

function appendAssistantText(reply: ReplyState, text: string): void {
  if (reply.run !== 'assistant') {
    reply.run = 'assistant'
    reply.text = text
    return
  }
  if (text !== '') reply.text = reply.text === '' ? text : `${reply.text}\n\n${text}`
}

function applyReplyFrame(reply: ReplyState, frame: TranscriptFrame): void {
  if (frame.kind === 'text' && frame.role === 'assistant') {
    appendAssistantText(reply, frame.text)
    return
  }
  if (frame.kind === 'notice') {
    if (reply.run === 'assistant') reply.run = 'aside'
    return
  }
  reply.run = 'none'
  reply.text = ''
}

export function finalReplyTextOfTurn(turn: TranscriptTurn): string | null {
  const reply: ReplyState = { run: 'none', text: '' }
  for (const step of turn.steps) {
    for (const frame of step.frames) applyReplyFrame(reply, frame)
  }
  return reply.run === 'none' || reply.text === '' ? null : reply.text
}

interface JournalCacheEntry {
  readonly state: ThreadState
  readonly seq: number
}

export class TurnService {
  private p!: TurnServicePorts
  private readonly journalCache = new Map<string, JournalCacheEntry>()
  constructor(private readonly d: TurnServiceBaseDeps) {}

  configure(ports: TurnServicePorts): void {
    this.p = ports
  }

  peek(threadId: string): EngineSession | undefined {
    return this.p.pool.peek(threadId)
  }

  forgetThread(threadId: string): void {
    const prefix = `${threadId}\u0000`
    for (const key of [...this.journalCache.keys()]) {
      if (key.startsWith(prefix)) this.journalCache.delete(key)
    }
  }

  async open(threadId: string): Promise<void> {
    this.p.threads.requireRow(threadId)
    await this.p.pool.acquire(threadId).catch((e: unknown) => {
      this.d.logger.warn('session prewarm failed', { threadId, error: String(e) })
      return undefined
    })
  }

  async close(threadId: string): Promise<void> {
    const session = this.p.pool.peek(threadId)
    if (session === undefined || session.isBusy()) return
    await this.p.pool.release(threadId)
  }

  async invalidateSessions(): Promise<void> {
    await this.p.pool.invalidate()
  }

  async submit(input: {
    threadId: string
    clientTurnId: string
    text: string
    attachmentIds: readonly string[]
    skills: readonly string[]
    deliverAs: 'turn' | 'steer' | 'followUp'
    origin?: SubmissionOrigin | undefined
  }): Promise<{ submission: SubmissionView }> {
    return { submission: this.p.submissions.submit(input) }
  }

  async cancel(threadId: string): Promise<void> {
    this.p.submissions.cancelUnhanded(threadId)
    const session = this.p.pool.peek(threadId)
    if (session === undefined) return
    if (session.state() === 'idle') return
    this.p.router.requestCancel(threadId)
    await session.cancel()
  }

  async cancelOwned(threadId: string, clientTurnId: string): Promise<boolean> {
    if (this.p.submissions.activeClientTurnId(threadId) !== clientTurnId) return false
    this.p.submissions.cancelUnhandedTurn(threadId, clientTurnId)
    const session = this.p.pool.peek(threadId)
    if (session === undefined || session.state() === 'idle') return true
    this.p.router.requestCancel(threadId)
    await session.cancel()
    return true
  }

  async finalReply(threadId: string, clientTurnId: string): Promise<string | null> {
    const turnId = this.p.submissions.turnIdOf(clientTurnId)
    const page = await this.page(threadId, MAIN_AGENT_ID, null)
    const turn = page.items.find(
      (item): item is TranscriptTurn =>
        item.kind === 'turn' && (item.turnId === turnId || item.clientTurnId === clientTurnId),
    )
    return turn === undefined ? null : finalReplyTextOfTurn(turn)
  }

  submissionsOf(threadId: string): SubmissionView[] {
    return this.p.submissions.viewOfThread(threadId)
  }

  private emptyPage(): TranscriptPage {
    return {
      items: [],
      tasks: [],
      interactions: [],
      attachments: [],
      todos: [],
      prompts: [],
      meta: {},
      hasMoreOlder: false,
    } as TranscriptPage
  }

  async page(
    threadId: string,
    agentId: string,
    beforeTurnId: string | null,
    throughTurnId: string | null = null,
  ): Promise<TranscriptPage> {
    const options = throughTurnId === null ? undefined : { throughTurnId }
    let page = await this.readPage(threadId, agentId, beforeTurnId, options)
    if (throughTurnId === null) return page
    let first = firstTurnOf(page)
    while (page.hasMoreOlder === true && first !== undefined && !hasTurn(page, throughTurnId)) {
      const older = await this.readPage(threadId, agentId, first.turnId, options)
      const next = firstTurnOf(older)
      if (next === undefined || next.ordinal >= first.ordinal) {
        throw new AppError(SystemErrorCode.internal, 'Transcript pagination did not advance.')
      }
      page = prependOlder(page, older)
      first = next
    }
    return page
  }

  private async readPage(
    threadId: string,
    agentId: string,
    beforeTurnId: string | null,
    options: { readonly throughTurnId: string } | undefined,
  ): Promise<TranscriptPage> {
    const live = this.p.pool.peek(threadId)
    if (live !== undefined) {
      const page = await live.page(agentId, beforeTurnId, options)
      return agentId === 'main' ? this.reconcileTurnOutcomes(threadId, agentId, page) : page
    }
    const { sessionFile } = this.p.threads.requireRow(threadId)
    if (sessionFile === null) return this.emptyPage()
    if (agentId === 'main') {
      const fromJournal = this.journalPage(threadId, agentId, beforeTurnId)
      if (fromJournal !== null) return fromJournal
    }
    return await this.p.runtime.sessionFiles.readPage(sessionFile, agentId, beforeTurnId, options)
  }

  private journalState(threadId: string, agentId: string): ThreadState | null {
    const key = `${threadId}\u0000${agentId}`
    const latest = this.p.journal.latestSeq(threadId, agentId)
    if (latest === 0) {
      this.journalCache.delete(key)
      return null
    }
    const cached = this.journalCache.get(key)
    const entry = this.journalEntryFor(threadId, agentId, cached, latest)
    if (entry === null) {
      this.journalCache.delete(key)
      return null
    }
    this.rememberJournalEntry(key, entry)
    return entry.state
  }

  private journalPage(threadId: string, agentId: string, beforeTurnId: string | null): TranscriptPage | null {
    const state = this.journalState(threadId, agentId)
    return state === null ? null : pageFromThreadState(state, beforeTurnId)
  }

  /*
   * omp 会话记录只保存消息，没有 Poietica 的回合结果；历史投影会把中断/取消/失败的回合一律当成
   * completed，导致活会话页在被重订或重开时让“已停止”的封条变成可收起的“已完成”。回合结果以
   * Journal 为准，活页只补充 Journal 没有的回合（如导入历史）与当前运行中的回合。
   */
  private reconcileTurnOutcomes(threadId: string, agentId: string, page: TranscriptPage): TranscriptPage {
    const state = this.journalState(threadId, agentId)
    if (state === null) return page
    const known = new Map<string, TranscriptTurn>()
    for (const item of state.committed.items) {
      if (item.kind === 'turn') known.set(item.turnId, item)
    }
    let changed = false
    const items = page.items.map((item) => {
      if (item.kind !== 'turn') return item
      const settled = known.get(item.turnId)
      if (settled === undefined || settled.state === 'running' || settled.state === 'queued') return item
      if (
        item.state === settled.state &&
        item.endedAt === settled.endedAt &&
        item.durationMs === settled.durationMs &&
        item.error === settled.error
      ) {
        return item
      }
      changed = true
      return {
        ...item,
        state: settled.state,
        ...(settled.endedAt === undefined ? {} : { endedAt: settled.endedAt }),
        ...(settled.durationMs === undefined ? {} : { durationMs: settled.durationMs }),
        ...(settled.error === undefined ? {} : { error: settled.error }),
      }
    })
    return changed ? { ...page, items } : page
  }

  private journalEntryFor(
    threadId: string,
    agentId: string,
    cached: JournalCacheEntry | undefined,
    latest: number,
  ): JournalCacheEntry | null {
    if (cached !== undefined) {
      if (cached.seq === latest) return cached
      if (cached.seq < latest) {
        const caught = this.catchUpJournalEntry(threadId, agentId, cached, latest)
        if (caught !== null) return caught
      }
    }
    return this.loadJournalEntry(threadId, agentId, latest)
  }

  private loadJournalEntry(threadId: string, agentId: string, latest: number): JournalCacheEntry | null {
    const events = this.p.journal.read(threadId, agentId, 0, JOURNAL_READ_LIMIT)
    if (events.at(-1)?.seq !== latest) return null
    return { seq: latest, state: reduceAll(EMPTY_THREAD_STATE, events) }
  }

  private catchUpJournalEntry(
    threadId: string,
    agentId: string,
    cached: JournalCacheEntry,
    latest: number,
  ): JournalCacheEntry | null {
    let seq = cached.seq
    let state = cached.state
    while (seq < latest) {
      const events = this.p.journal.read(threadId, agentId, seq, JOURNAL_READ_LIMIT)
      const last = events.at(-1)?.seq
      if (last === undefined || last <= seq) return null
      state = reduceAll(state, events)
      seq = last
    }
    return seq === latest ? { seq, state } : null
  }

  private rememberJournalEntry(key: string, entry: JournalCacheEntry): void {
    this.journalCache.delete(key)
    this.journalCache.set(key, entry)
    while (this.journalCache.size > JOURNAL_CACHE_LIMIT) {
      const oldest = this.journalCache.keys().next().value
      if (oldest === undefined) break
      this.journalCache.delete(oldest)
    }
  }

  async queue(threadId: string): Promise<QueueView> {
    const live = this.p.pool.peek(threadId)
    if (live !== undefined) return this.queueViewOf(threadId, live.queue())
    this.p.threads.requireRow(threadId)
    return this.p.submissions.queueViewOf(threadId, IDLE_QUEUE)
  }

  private queueViewOf(threadId: string, snapshot: QueueSnapshot): QueueView {
    return this.p.submissions.queueViewOf(threadId, snapshot)
  }

  async withdraw(threadId: string, itemId: string): Promise<QueueView> {
    const session = this.p.pool.peek(threadId)
    if (session === undefined) throw new AppError(SystemErrorCode.notFound, '队列里没有这一项')
    return this.queueViewOf(threadId, await session.withdraw(itemId))
  }

  async move(threadId: string, itemId: string, deliverAs: 'steer' | 'followUp'): Promise<QueueView> {
    const session = this.p.pool.peek(threadId)
    if (session === undefined) throw new AppError(SystemErrorCode.notFound, '队列里没有这一项')
    await session.moveQueued(itemId, deliverAs)
    return this.queueViewOf(threadId, session.queue())
  }

  async cancelSubagent(threadId: string, agentId: string): Promise<boolean> {
    return (await this.p.pool.peek(threadId)?.cancelSubagent(agentId)) ?? false
  }

  async steerSubagent(threadId: string, agentId: string, text: string): Promise<void> {
    const session = this.p.pool.peek(threadId)
    if (session === undefined) throw new AppError(EngineErrorCode.subagentNotRunning, '这个子代理已经结束了')
    await session.steerSubagent(agentId, text)
  }

  async cancelBackgroundTask(threadId: string, taskId: string): Promise<boolean> {
    return (await this.p.pool.peek(threadId)?.cancelBackgroundTask(taskId)) ?? false
  }

  async setQueueModes(threadId: string, modes: Partial<QueueSnapshot['modes']>): Promise<QueueView> {
    const session = await this.p.pool.acquire(threadId)
    return this.queueViewOf(threadId, await session.setQueueModes(modes))
  }

  async controls(threadId: string): Promise<Controls> {
    const live = this.p.pool.peek(threadId)
    if (live !== undefined) return live.controls()
    const row = this.p.threads.requireRow(threadId)
    if (row.sessionFile === null) {
      return await this.p.runtime.draftControls({
        model: row.initialModel,
        thinking: row.initialThinking,
        posture: row.posture,
      })
    }
    const snapshot = this.p.repo.controlsSnapshot(threadId)
    if (snapshot === null) return (await this.p.pool.acquire(threadId)).controls()
    const draft = await this.p.runtime.draftControls({
      model: snapshot.model,
      thinking: snapshot.thinking.current,
      posture: row.posture,
    })
    return controlsFromSnapshot(snapshot, draft, row.posture)
  }

  async draftControls(init: {
    model: ModelRef | null
    thinking: string | null
    posture: Posture | null
    hidden?: readonly string[] | undefined
  }): Promise<Controls> {
    return this.p.runtime.draftControls({
      model: init.model,
      thinking: init.thinking,
      posture: init.posture ?? DEFAULT_POSTURE,
      ...(init.hidden === undefined ? {} : { hidden: init.hidden }),
    })
  }

  async setDraftDefault(input: {
    model: ModelRef | null
    thinking?: string | null
    hidden?: readonly string[]
  }): Promise<void> {
    const model =
      input.model ??
      (
        await this.p.runtime.draftControls({
          model: null,
          ...(input.hidden === undefined ? {} : { hidden: input.hidden }),
        })
      ).model.current
    if (model === null) throw new AppError(SystemErrorCode.invalidParams, '没有可用的模型，无法写入默认选择')
    await this.p.runtime.models.setDefaultModel(model, input.thinking)
  }

  async setModel(threadId: string, model: ModelRef): Promise<Controls> {
    const session = await this.p.pool.acquire(threadId)
    await session.setModel(model)
    return session.controls()
  }

  async setThinking(threadId: string, level: string): Promise<Controls> {
    const session = await this.p.pool.acquire(threadId)
    return await session.setThinking(level)
  }

  async setPostureAction(threadId: string, posture: Posture): Promise<Controls> {
    const session = await this.p.pool.acquire(threadId)
    const controls = await session.setPosture(posture)
    this.p.threads.setPosture(threadId, posture)
    return controls
  }

  async setPlanMode(threadId: string, enabled: boolean): Promise<Controls> {
    const session = await this.p.pool.acquire(threadId)
    await session.setPlanMode(enabled)
    return session.controls()
  }

  async setGoal(threadId: string, goal: string | null): Promise<Controls> {
    const session = await this.p.pool.acquire(threadId)
    await session.setGoal(goal)
    return session.controls()
  }

  async pauseGoal(threadId: string): Promise<Controls> {
    const session = await this.p.pool.acquire(threadId)
    await session.pauseGoal()
    return session.controls()
  }

  async resumeGoal(threadId: string): Promise<Controls> {
    const session = await this.p.pool.acquire(threadId)
    await session.resumeGoal()
    return session.controls()
  }

  async commands(threadId: string): Promise<readonly SlashCommand[]> {
    const live = this.p.pool.peek(threadId)
    if (live !== undefined) return await live.commands()
    const row = this.p.threads.requireRow(threadId)
    const cwd = this.p.workspaces.requireUsable(row.workspaceId).path
    return await this.p.runtime.commandCatalog(cwd, { history: row.sessionFile !== null })
  }

  async commandCatalog(workspaceId: string | undefined): Promise<readonly SlashCommand[]> {
    const cwd = workspaceId === undefined ? null : this.p.workspaces.requireUsable(workspaceId).path
    return await this.p.runtime.commandCatalog(cwd)
  }

  async runCommand(threadId: string, text: string): Promise<void> {
    const session = await this.p.pool.acquire(threadId)
    await session.runCommand(text)
  }

  async askSide(threadId: string, question: string, topicId: string | null): Promise<SideTopic> {
    const session = await this.p.pool.acquire(threadId)
    return await session.askSide(question, topicId)
  }

  async cancelSide(threadId: string, topicId: string | null): Promise<boolean> {
    return (await this.p.pool.peek(threadId)?.cancelSide(topicId)) ?? false
  }

  async sideTopics(threadId: string): Promise<readonly SideTopic[]> {
    const live = this.p.pool.peek(threadId)
    if (live !== undefined) return await live.sideTopics()
    const { sessionFile } = this.p.threads.requireRow(threadId)
    if (sessionFile === null) return []
    return await this.p.runtime.sessionFiles.sideTopics(sessionFile)
  }

  async respond(threadId: string, interactionId: string, answer: InteractionAnswer): Promise<void> {
    const session = this.p.pool.peek(threadId)
    if (session === undefined) {
      throw new AppError(TurnErrorCode.interactionNotFound, '这个请求已经失效')
    }
    await session.respond(interactionId, answer)
  }

  stateOf(threadId: string): TurnState['state'] {
    return this.p.pool.peek(threadId)?.state() ?? 'idle'
  }
}

type PageTurn = Extract<TranscriptPage['items'][number], { kind: 'turn' }>

function firstTurnOf(page: TranscriptPage): PageTurn | undefined {
  for (const item of page.items) if (item.kind === 'turn') return item
  return undefined
}

function hasTurn(page: TranscriptPage, turnId: string): boolean {
  return page.items.some((item) => item.kind === 'turn' && item.turnId === turnId)
}

type JournalTurn = Extract<TranscriptPage['items'][number], { kind: 'turn' }>

export function pageFromJournal(
  events: readonly import('@poietica/runtime/model').AgentEvent[],
  beforeTurnId: string | null,
  pageSize = JOURNAL_PAGE_SIZE,
): TranscriptPage | null {
  if (events.length === 0) return null
  return pageFromThreadState(reduceAll(EMPTY_THREAD_STATE, events), beforeTurnId, pageSize)
}

function pageFromThreadState(
  state: ThreadState,
  beforeTurnId: string | null,
  pageSize = JOURNAL_PAGE_SIZE,
): TranscriptPage | null {
  const snapshot = snapshotOf(state)
  const turns = snapshot.items.filter((item): item is JournalTurn => item.kind === 'turn')
  const window = journalWindow(turns, beforeTurnId, pageSize)
  if (window === null) return null
  if (window.turns.length === 0) return { ...snapshot, items: [], hasMoreOlder: false }
  const head = window.turns[0]!
  const tail = window.turns.at(-1)!
  const start = snapshot.items.findIndex((item) => item.kind === 'turn' && item.turnId === head.turnId)
  const endTurn = snapshot.items.findIndex((item) => item.kind === 'turn' && item.turnId === tail.turnId)
  if (start < 0 || endTurn < start) return null
  let end = endTurn + 1
  while (end < snapshot.items.length && snapshot.items[end]?.kind !== 'turn') end += 1
  return {
    ...snapshot,
    items: snapshot.items.slice(start, beforeTurnId === null ? undefined : end),
    hasMoreOlder: window.hasMoreOlder,
    ...(beforeTurnId === null ? { outline: outlineOfTurns(turns) } : {}),
  }
}

function journalWindow(
  turns: readonly JournalTurn[],
  beforeTurnId: string | null,
  pageSize: number,
): { turns: readonly JournalTurn[]; hasMoreOlder: boolean } | null {
  const first = turns[0]
  const last = turns.at(-1)
  if (first === undefined || last === undefined) return null
  if (beforeTurnId !== null && first.ordinal !== 1) return null
  if (beforeTurnId !== null && turnOrdinal(beforeTurnId) > last.ordinal + 1) return null
  const older = beforeTurnId === null ? turns : turns.filter((turn) => turn.ordinal < turnOrdinal(beforeTurnId))
  const window = older.slice(Math.max(0, older.length - pageSize))
  const hasMoreOlder =
    beforeTurnId === null ? turns.length > window.length || first.ordinal > 1 : older.length > window.length
  return { turns: window, hasMoreOlder }
}

const OUTLINE_PROMPT_CHARS = 200
const OUTLINE_REPLY_CHARS = 280

function outlineOfTurns(turns: readonly JournalTurn[]): NonNullable<TranscriptPage['outline']> {
  return turns
    .filter((turn) => turn.origin.kind === 'user')
    .map((turn) => {
      const reply = turn.steps
        .flatMap((step) => step.frames)
        .map((frame) => (frame.kind === 'text' && frame.role === 'assistant' ? frame.text : ''))
        .filter((text) => text !== '')
        .at(-1)
      return {
        turnId: turn.turnId,
        ordinal: turn.ordinal,
        prompt: clip(turn.prompt ?? '', OUTLINE_PROMPT_CHARS),
        ...(reply === undefined ? {} : { reply: clip(reply, OUTLINE_REPLY_CHARS) }),
      }
    })
}

function clip(text: string, limit: number): string {
  const trimmed = text.trim()
  return trimmed.length > limit ? `${trimmed.slice(0, limit)}…` : trimmed
}
