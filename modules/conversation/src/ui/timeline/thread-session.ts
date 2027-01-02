import { errorMessageOf } from '@poietica/foundation'
import { signal, untracked } from 'nsh'
import {
  type ControlsPayload,
  GOAL_CONTROL_ID,
  GOAL_DISABLED,
  GOAL_ENABLED,
  PLAN_CONTROL_ID,
  PLAN_ENABLED,
  postureOfControl,
  type SessionConfigControl,
  type SessionGoalView,
  type SessionUsageView,
  sessionConfigControlsOf,
  sessionGoalOf,
  sessionUsageOf,
} from '../composer'
import type { CommandOutputTone, CommandOutputView, CommandStatus, SlashCommandWire } from '../slash-commands'
import { attachmentViewsOf, withAttachmentViews } from './attachments'
import {
  applyEvents,
  dropStartedSubmissions,
  emptyState,
  mergeOlderState,
  replyTurnTouched,
  stateFromPage,
  type TimelineEvent,
  type TranscriptState,
} from './events'
import {
  type AttachmentJSON,
  type BackgroundTaskView,
  backgroundTasksOf,
  type InteractionJSON,
  latestTodoItemsOf,
  type OutlineEntryJSON,
  type PageJSON,
  type Row,
  type SubagentView,
  type SubmissionJSON,
  subagentsOf,
  submissionRow,
  type TodoItemJSON,
  type ToolRow,
  type UserRow,
} from './model'
import { outlineMarksOf, type TurnMarkView } from './outline'
import { type QueueAttachmentView, type QueueItemView, type WithdrawnMessage, withdrawnOf } from './queue-model'
import {
  type ReplyPlan,
  replyPlansOf,
  replyPresenceOf,
  replyPresenceOfTurn,
  replyTextOfTurn,
  replyTextsOf,
  sameReplyPresence,
  type TurnInfo,
} from './reply-plan'
import { showImageRefOf } from './show-image'

export type { QueueAttachmentView, QueueItemView, WithdrawnMessage } from './queue-model'

type SubmittedAttachment = SubmissionJSON['attachments'][number] & { readonly previewData?: string }
export interface AttachmentPreviewRequest {
  readonly kind: 'image' | 'file'
  readonly mime: string
  readonly sha256?: string
}
export type AttachmentPreviewReader = (attachment: AttachmentPreviewRequest) => Promise<string | undefined>

export interface CoreLink {
  on(method: string, listener: (params: unknown) => void): () => void
  request<T>(method: string, params?: unknown): Promise<T>
}

export interface TimelineLogger {
  warn(message: string, meta?: unknown): void
}

type Status = 'loading' | 'ready' | 'error'

const EMPTY_ROWS: readonly Row[] = []

const STREAM_FLUSH_INTERVAL_MS = 50

function isDeltaBatch(events: readonly TimelineEvent[]): boolean {
  if (events.length === 0) return false
  for (const event of events) {
    if (event.type !== 'item.delta' && event.type !== 'task.output') return false
  }
  return true
}

interface Snapshot {
  readonly page: PageJSON
  readonly epoch: number
  readonly seq: number
  readonly submissions: readonly SubmissionJSON[]
  readonly turnState: { readonly state: string; readonly startedAt: number | null }
}

interface EventBatch {
  readonly threadId: string
  readonly agentId: string
  readonly epoch: number
  readonly seq: number
  readonly events: readonly TimelineEvent[]
}

interface CatchUp {
  readonly batches: readonly { readonly seq: number; readonly events: readonly TimelineEvent[] }[]
  readonly latestSeq: number
  readonly complete: boolean
}

interface SubmissionChanged {
  readonly threadId: string
  readonly submission: SubmissionJSON
}

interface QueueSnapshot {
  readonly items: readonly QueueItemView[]
}

type ControlSetPayload =
  | { readonly model: { readonly provider: string; readonly id: string } }
  | { readonly level: string }
  | { readonly enabled: boolean }
  | { readonly goal: string | null }
  | { readonly posture: string }

export type InteractionAnswer =
  | {
      readonly kind: 'approval'
      readonly decision: 'approve' | 'reject'
      readonly scope: 'once' | 'session'
      readonly feedback: string | null
    }
  | { readonly kind: 'plan'; readonly decision: 'approve' | 'reject' | 'revise'; readonly feedback: string | null }
  | { readonly kind: 'confirm'; readonly value: boolean }
  | { readonly kind: 'select'; readonly value: string | null }
  | { readonly kind: 'input'; readonly value: string | null }
  | {
      readonly kind: 'question'
      readonly answers: Record<string, { readonly selected: readonly string[]; readonly custom: string | null }>
    }
  | { readonly kind: 'dismiss' }

export class ThreadSession {
  readonly threadId: string
  readonly status = signal<Status>('loading')
  readonly rows = signal<readonly Row[]>([])
  readonly running = signal(false)
  readonly startedAt = signal<number | null>(null)
  readonly error = signal<string | null>(null)
  readonly queue = signal<readonly QueueItemView[]>([])
  readonly approval = signal<InteractionJSON | null>(null)
  readonly controls = signal<readonly SessionConfigControl[]>([])
  readonly controlsPending = signal(true)
  readonly usage = signal<SessionUsageView | undefined>(undefined)
  readonly goal = signal<SessionGoalView | undefined>(undefined)
  readonly retryAvailable = signal(false)
  readonly commands = signal<readonly SlashCommandWire[]>([])
  readonly commandOutput = signal<CommandOutputView | null>(null)
  readonly revealing = signal<string | null>(null)
  #transcript = signal<TranscriptState>(emptyState())
  #coldOutline = signal<readonly OutlineEntryJSON[]>([])
  #repliesVersion = signal(0)
  #replyTexts = new Map<number, string>()
  #dirtyReplyTurns = new Set<number>()
  #allRepliesDirty = false
  #turnVersion = signal(0)
  #taskVersion = signal(0)
  #todoVersion = signal(0)
  #presenceVersion = signal(0)
  #presence: ReadonlyMap<number, boolean> = new Map()
  #dirtyPresenceTurns = new Set<number>()
  #allPresenceDirty = true
  #pendingDeltas: TimelineEvent[] = []
  #deltaTimer: ReturnType<typeof setTimeout> | undefined
  #earlier: string | null = null
  #earlierQueue: Promise<void> = Promise.resolve()
  #startTask: Promise<void> | null = null
  #controlOpSeq = 0
  #turnStateSeq = 0
  #submissions = signal<readonly SubmissionJSON[]>([])
  #interactions = signal<readonly InteractionJSON[]>([])
  #epoch = 0
  #seq = 0
  #started = false
  #closed = false
  #client = 0
  #commandSeq = 0
  #subscribeSeq = 0
  #queueSeq = 0
  #eventQueue: Promise<void> = Promise.resolve()
  #resubscribing: Promise<void> | null = null
  #lastCommand = ''
  #goalArmed = false
  #outlineCache: {
    readonly turns: TranscriptState['turns']
    readonly outline: TranscriptState['turnOutline']
    readonly states: TranscriptState['turnStates']
    readonly cold: readonly OutlineEntryJSON[]
    readonly marks: readonly TurnMarkView[]
  } | null = null
  #turnInfosCache: {
    readonly turns: TranscriptState['turns']
    readonly states: TranscriptState['turnStates']
    readonly usage: TranscriptState['turnUsage']
    readonly infos: readonly TurnInfo[]
  } | null = null
  #plansCache: {
    readonly infos: readonly TurnInfo[]
    readonly busy: boolean
    readonly presence: ReadonlyMap<number, boolean>
    readonly plans: ReadonlyMap<number, ReplyPlan>
  } | null = null
  #taskViewCache: {
    readonly tasks: TranscriptState['tasks']
    readonly subagents: readonly SubagentView[]
    readonly backgroundTasks: readonly BackgroundTaskView[]
  } | null = null
  #rowsCache: {
    readonly transcript: TranscriptState
    readonly submissions: readonly SubmissionJSON[]
    readonly attachmentsVersion: number
  } | null = null
  #baseCache: {
    readonly rows: readonly Row[]
    readonly base: readonly Row[]
    readonly attachments: TranscriptState['attachments']
    readonly attachmentsVersion: number
    readonly sentVersion: number
  } | null = null
  #todoCache: { readonly todos: TranscriptState['todos']; readonly items: readonly TodoItemJSON[] } | null = null
  #sentVersion = 0
  readonly #core: CoreLink
  readonly #log: TimelineLogger
  readonly #previewReader: AttachmentPreviewReader | undefined
  readonly #unsubscribes: (() => void)[] = []
  readonly #sentAttachments = new Map<string, readonly SubmittedAttachment[]>()
  readonly #previewCache = new Map<string, string>()
  readonly #previewAttempted = new Set<string>()
  readonly #showImageCache = new Map<string, string | null>()
  readonly #showImageAttempted = new Set<string>()
  readonly #queueAttachmentCache = new Map<string, QueueAttachmentView>()
  #attachmentsVersion = 0

  constructor(
    core: CoreLink,
    threadId: string,
    log: TimelineLogger = { warn: () => undefined },
    previewReader?: AttachmentPreviewReader,
    agentId = 'main',
  ) {
    this.#core = core
    this.#log = log
    this.#previewReader = previewReader
    this.threadId = threadId
    this.agentId = agentId
    this.#listen()
  }

  readonly agentId: string

  subagents = (): readonly SubagentView[] => this.#taskViews().subagents

  backgroundTasks = (): readonly BackgroundTaskView[] => this.#taskViews().backgroundTasks

  todoItems = (): readonly TodoItemJSON[] => {
    this.#todoVersion()
    const transcript = untracked(() => this.#transcript())
    const cached = this.#todoCache
    if (cached !== null && cached.todos === transcript.todos) return cached.items
    const items = latestTodoItemsOf(transcript.todos)
    this.#todoCache = { todos: transcript.todos, items }
    return items
  }

  #taskViews(): {
    readonly subagents: readonly SubagentView[]
    readonly backgroundTasks: readonly BackgroundTaskView[]
  } {
    this.#taskVersion()
    const transcript = untracked(() => this.#transcript())
    const cached = this.#taskViewCache
    if (cached !== null && cached.tasks === transcript.tasks) return cached
    const next = {
      tasks: transcript.tasks,
      subagents: subagentsOf(transcript.tasks),
      backgroundTasks: backgroundTasksOf(transcript.tasks),
    }
    this.#taskViewCache = next
    return next
  }

  turnInfos = (): readonly TurnInfo[] => {
    this.#turnVersion()
    const transcript = untracked(() => this.#transcript())
    const cached = this.#turnInfosCache
    if (
      cached !== null &&
      cached.turns === transcript.turns &&
      cached.states === transcript.turnStates &&
      cached.usage === transcript.turnUsage
    ) {
      return cached.infos
    }
    const out: TurnInfo[] = []
    for (const [turnId, turn] of transcript.turns) {
      const state = transcript.turnStates.get(turnId) ?? 'completed'
      const usage = transcript.turnUsage.get(turnId)
      out.push({ turn, turnId, state, ...(usage === undefined ? {} : { usage }) })
    }
    this.#turnInfosCache = {
      turns: transcript.turns,
      states: transcript.turnStates,
      usage: transcript.turnUsage,
      infos: out,
    }
    return out
  }

  promptOfTurn = (turn: number): string => {
    const row = this.rows().find((candidate) => candidate.kind === 'user' && candidate.turn === turn)
    return row !== undefined && row.kind === 'user' ? row.text : ''
  }

  outline = (): readonly TurnMarkView[] => {
    this.#turnVersion()
    const transcript = untracked(() => this.#transcript())
    const cold = this.#coldOutline()
    const cached = this.#outlineCache
    if (
      cached !== null &&
      cached.turns === transcript.turns &&
      cached.outline === transcript.turnOutline &&
      cached.states === transcript.turnStates &&
      cached.cold === cold
    ) {
      return cached.marks
    }
    const marks = outlineMarksOf(transcript, cold, (turn) => this.#replyOfTurn(turn))
    this.#outlineCache = {
      turns: transcript.turns,
      outline: transcript.turnOutline,
      states: transcript.turnStates,
      cold,
      marks,
    }
    return marks
  }

  #markAllRepliesDirty(): void {
    this.#allRepliesDirty = true
    this.#dirtyReplyTurns.clear()
    this.#allPresenceDirty = true
    this.#dirtyPresenceTurns.clear()
    this.#repliesVersion.update((version) => version + 1)
  }

  #trackReplyEvent(event: TimelineEvent, state: TranscriptState): boolean {
    const touched = replyTurnTouched(event, state)
    if (touched === 'all') {
      this.#allRepliesDirty = true
      this.#dirtyReplyTurns.clear()
      this.#allPresenceDirty = true
      this.#dirtyPresenceTurns.clear()
      return true
    }
    if (touched === null) return false
    if (!this.#allRepliesDirty) this.#dirtyReplyTurns.add(touched)
    if (!this.#allPresenceDirty) this.#dirtyPresenceTurns.add(touched)
    return true
  }

  #syncPresence(rows: readonly Row[]): void {
    if (this.#allPresenceDirty) {
      this.#allPresenceDirty = false
      this.#dirtyPresenceTurns.clear()
      const next = replyPresenceOf(rows)
      if (sameReplyPresence(this.#presence, next)) return
      this.#presence = next
      this.#presenceVersion.update((version) => version + 1)
      return
    }
    if (this.#dirtyPresenceTurns.size === 0) return
    let next: Map<number, boolean> | null = null
    for (const turn of this.#dirtyPresenceTurns) {
      const present = replyPresenceOfTurn(rows, turn)
      if ((this.#presence.get(turn) ?? false) === present) continue
      next ??= new Map(this.#presence)
      next.set(turn, present)
    }
    this.#dirtyPresenceTurns.clear()
    if (next === null) return
    this.#presence = next
    this.#presenceVersion.update((version) => version + 1)
  }

  #replyOfTurn(turn: number): string | null {
    this.#repliesVersion()
    const rows = untracked(() => this.#transcript().rows)
    if (this.#allRepliesDirty) {
      this.#allRepliesDirty = false
      this.#dirtyReplyTurns.clear()
      this.#replyTexts = replyTextsOf(rows)
    } else if (this.#dirtyReplyTurns.delete(turn)) {
      const next = replyTextOfTurn(rows, turn)
      if (next === null) this.#replyTexts.delete(turn)
      else this.#replyTexts.set(turn, next)
    }
    return this.#replyTexts.get(turn) ?? null
  }

  replyPlans = (): ReadonlyMap<number, ReplyPlan> => {
    const infos = this.turnInfos()
    const busy = this.running()
    this.#presenceVersion()
    const presence = this.#presence
    const cached = this.#plansCache
    if (cached !== null && cached.infos === infos && cached.busy === busy && cached.presence === presence) {
      return cached.plans
    }
    const plans = replyPlansOf(() => untracked(() => this.#transcript().rows), infos, busy, presence)
    this.#plansCache = { infos, busy, presence, plans }
    return plans
  }

  readEarlier(): Promise<void> {
    if (this.#closed || this.#earlier === null) return Promise.resolve()
    return this.#enqueueEarlier(async () => {
      if (this.#closed || this.#earlier === null) return
      const epoch = this.#epoch
      const subscribeSeq = this.#subscribeSeq
      try {
        const page = await this.#core.request<PageJSON>('timeline.page', {
          threadId: this.threadId,
          agentId: this.agentId,
          beforeTurnId: this.#earlier,
        })
        if (this.#closed || epoch !== this.#epoch || subscribeSeq !== this.#subscribeSeq) return
        this.#mergeOlderPage(page)
      } catch (error) {
        if (this.#closed || epoch !== this.#epoch || subscribeSeq !== this.#subscribeSeq) return
        this.#log.warn('timeline earlier page failed', { threadId: this.threadId, error: errorMessageOf(error) })
      }
    })
  }

  revealTurn(mark: Pick<TurnMarkView, 'turnId' | 'admissionId'>): Promise<void> {
    if (this.#closed || this.#transcript().turns.has(mark.turnId)) return Promise.resolve()
    this.revealing.set(mark.admissionId)
    return this.#enqueueEarlier(() => this.#revealTurnNow(mark)).finally(() => {
      if (this.revealing() === mark.admissionId) this.revealing.set(null)
    })
  }

  async #revealTurnNow(mark: Pick<TurnMarkView, 'turnId' | 'admissionId'>): Promise<void> {
    if (this.#closed || this.#transcript().turns.has(mark.turnId) || this.#earlier === null) return
    const epoch = this.#epoch
    const subscribeSeq = this.#subscribeSeq
    try {
      for (let guard = 0; guard < 64; guard += 1) {
        if (!this.#canRevealMore(mark, epoch, subscribeSeq)) return
        const page = await this.#core.request<PageJSON>('timeline.page', {
          threadId: this.threadId,
          agentId: this.agentId,
          beforeTurnId: this.#earlier,
          throughTurnId: mark.turnId,
        })
        if (!this.#sameSubscription(epoch, subscribeSeq)) return
        const hadTurn = page.items.some((item) => item.kind === 'turn')
        this.#mergeOlderPage(page)
        if (!hadTurn) return
      }
    } catch (error) {
      if (!this.#sameSubscription(epoch, subscribeSeq)) return
      this.#log.warn('reveal turn failed', {
        threadId: this.threadId,
        turnId: mark.turnId,
        error: errorMessageOf(error),
      })
    }
  }

  #canRevealMore(mark: Pick<TurnMarkView, 'turnId'>, epoch: number, subscribeSeq: number): boolean {
    return (
      this.#sameSubscription(epoch, subscribeSeq) &&
      !this.#transcript().turns.has(mark.turnId) &&
      this.#earlier !== null
    )
  }

  #sameSubscription(epoch: number, subscribeSeq: number): boolean {
    return !this.#closed && epoch === this.#epoch && subscribeSeq === this.#subscribeSeq
  }

  #enqueueEarlier(work: () => Promise<void>): Promise<void> {
    const task = this.#earlierQueue.then(() => (this.#closed ? undefined : work()))
    this.#earlierQueue = task.catch(() => undefined)
    return task
  }

  #mergeOlderPage(page: PageJSON): void {
    const older = stateFromPage(page)
    const current = this.#transcript()
    const merged = mergeOlderState(current, older)
    this.#transcript.set(merged)
    this.#markAllRepliesDirty()
    this.#syncPresence(merged.rows)
    this.#turnVersion.update((version) => version + 1)
    this.#taskVersion.update((version) => version + 1)
    this.#todoVersion.update((version) => version + 1)
    if (page.outline !== undefined) this.#coldOutline.set(page.outline)
    this.#earlier = page.hasMoreOlder === true ? earliestTurnId(merged) : null
    this.#ensurePreviews()
    this.#recompute()
  }

  async #refreshCommands(): Promise<void> {
    if (this.#closed || this.agentId !== 'main') return
    try {
      const result = await this.#core.request<{ readonly commands: readonly SlashCommandWire[] }>('commands.list', {
        threadId: this.threadId,
      })
      if (this.#closed) return
      this.commands.set(result.commands)
      this.retryAvailable.set(result.commands.some((command) => command.name === 'retry'))
    } catch (error) {
      if (this.#closed) return
      this.#log.warn('commands list failed', { threadId: this.threadId, error: errorMessageOf(error) })
    }
  }

  async runRetry(): Promise<void> {
    await this.runCommand('/retry')
  }

  async runCommand(text: string): Promise<void> {
    this.#lastCommand = text.trim()
    try {
      await this.#core.request<Record<string, never>>('commands.run', { threadId: this.threadId, text })
    } catch (error) {
      if (this.#closed) return
      this.#sayCommand(errorMessageOf(error), 'error')
    }
  }

  commandStatus = (): CommandStatus => {
    let latest: TurnInfo | undefined
    for (const info of this.turnInfos()) {
      if (latest === undefined || info.turn > latest.turn) latest = info
    }
    if (latest?.state === 'failed') return 'error'
    if (latest?.state === 'cancelled') return 'interrupted'
    return 'idle'
  }

  #sayCommand(text: string, tone: CommandOutputTone): void {
    this.#commandSeq += 1
    this.commandOutput.set({ seq: this.#commandSeq, command: this.#lastCommand, text, tone })
  }

  async start(): Promise<void> {
    if (this.#closed) return
    if (this.#startTask !== null) return await this.#startTask
    const task = this.#doStart()
    this.#startTask = task
    try {
      await task
    } finally {
      if (this.#startTask === task) this.#startTask = null
    }
  }

  async #doStart(): Promise<void> {
    if (this.#started || this.#closed) return
    this.#started = true
    try {
      await this.#subscribe()
    } catch (error) {
      if (this.#closed) return
      this.status.set('error')
      this.error.set(errorMessageOf(error))
      this.#log.warn('timeline subscribe failed', { threadId: this.threadId, error: errorMessageOf(error) })
    }
    if (this.agentId === 'main' && !this.#closed) {
      void this.#refreshControls()
      void this.#refreshCommands()
    }
  }

  async #refreshControls(): Promise<void> {
    if (this.#closed) return
    const seq = ++this.#controlOpSeq
    try {
      const controls = await this.#core.request<ControlsPayload>('controls.get', { threadId: this.threadId })
      if (this.#closed || seq !== this.#controlOpSeq) return
      this.#applyControls(controls)
    } catch (error) {
      if (this.#closed || seq !== this.#controlOpSeq) return
      this.#log.warn('controls read failed', { threadId: this.threadId, error: errorMessageOf(error) })
      this.controlsPending.set(false)
    }
  }

  async selectControl(controlId: string, value: string): Promise<void> {
    if (this.#closed) return
    const seq = ++this.#controlOpSeq
    try {
      await this.#selectControlNow(controlId, value, seq)
    } catch (error) {
      if (seq !== this.#controlOpSeq) return
      this.error.set(`控件更新失败：${errorMessageOf(error)}`)
      this.#log.warn('control update failed', { threadId: this.threadId, controlId, error: errorMessageOf(error) })
    }
  }

  async #selectControlNow(controlId: string, value: string, seq: number): Promise<void> {
    if (controlId === 'model') {
      const at = value.indexOf('/')
      if (at > 0) {
        await this.#setControl(
          'controls.setModel',
          { model: { provider: value.slice(0, at), id: value.slice(at + 1) } },
          seq,
        )
      }
      return
    }
    if (controlId === 'thought') {
      await this.#setControl('controls.setThinking', { level: value }, seq)
      return
    }
    if (controlId === PLAN_CONTROL_ID) {
      await this.#setControl('controls.setPlanMode', { enabled: value === PLAN_ENABLED }, seq)
      return
    }
    if (controlId === GOAL_CONTROL_ID) {
      if (value === GOAL_DISABLED) {
        this.#goalArmed = false
        await this.#setControl('controls.setGoal', { goal: null }, seq)
      } else {
        this.#goalArmed = true
        this.controls.update((held) =>
          held.map((control) => (control.id === GOAL_CONTROL_ID ? { ...control, current: GOAL_ENABLED } : control)),
        )
      }
      return
    }
    if (controlId === 'permission') {
      const posture = postureOfControl(value)
      if (posture !== undefined) await this.#setControl('controls.setPosture', { posture }, seq)
    }
  }

  async #setControl(method: string, params: ControlSetPayload, seq: number): Promise<void> {
    const controls = await this.#core.request<ControlsPayload>(method, { threadId: this.threadId, ...params })
    if (seq === this.#controlOpSeq) this.#applyControls(controls)
  }

  #applyControls(controls: ControlsPayload): void {
    if (this.#closed) return
    this.controls.set(sessionConfigControlsOf(controls))
    this.usage.set(sessionUsageOf(controls.context))
    this.goal.set(sessionGoalOf(controls.goalSnapshot, Date.now()))
    this.controlsPending.set(false)
  }

  pauseGoal(): Promise<string | null> {
    return this.#goalAction('controls.pauseGoal')
  }

  resumeGoal(): Promise<string | null> {
    return this.#goalAction('controls.resumeGoal')
  }

  async #goalAction(method: string): Promise<string | null> {
    const seq = ++this.#controlOpSeq
    try {
      const controls = await this.#core.request<ControlsPayload>(method, { threadId: this.threadId })
      if (seq === this.#controlOpSeq) this.#applyControls(controls)
      return null
    } catch (error) {
      return errorMessageOf(error)
    }
  }

  call<T>(method: string, params: unknown = {}): Promise<T> {
    return this.#core.request<T>(method, params)
  }

  dispose(): void {
    this.#closed = true
    this.#subscribeSeq += 1
    this.#controlOpSeq += 1
    this.#clearPendingDeltas()
    this.#earlier = null
    this.revealing.set(null)
    this.#sentAttachments.clear()
    this.#eventQueue = Promise.resolve()
    this.#earlierQueue = Promise.resolve()
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    if (this.#epoch > 0) {
      void this.#core
        .request('timeline.unsubscribe', { threadId: this.threadId, agentId: this.agentId })
        .catch(() => undefined)
    }
    this.#epoch = 0
  }

  async send(
    text: string,
    deliverAs: 'turn' | 'steer' | 'followUp' = 'turn',
    attachmentIds: readonly string[] = [],
    previews?: ReadonlyMap<string, string>,
    skills: readonly string[] = [],
  ): Promise<SubmissionJSON> {
    if (this.#goalArmed && text.trim() !== '') {
      this.#goalArmed = false
      this.#applyControls(
        await this.#core.request<ControlsPayload>('controls.setGoal', { threadId: this.threadId, goal: text }),
      )
    }
    this.#client += 1
    const clientTurnId = `turn-${Date.now().toString(36)}-${this.#client.toString(36)}`
    const result = await this.#core.request<{ submission: SubmissionJSON }>('turns.submit', {
      threadId: this.threadId,
      clientTurnId,
      text,
      attachmentIds,
      skills,
      deliverAs,
    })
    const submission: SubmissionJSON =
      previews === undefined || previews.size === 0
        ? result.submission
        : {
            ...result.submission,
            attachments: result.submission.attachments.map((attachment) => {
              const previewData = previews.get(attachment.id)
              return previewData === undefined ? attachment : { ...attachment, previewData }
            }),
          }
    if (submission.attachments.length > 0) {
      this.#sentAttachments.set(submission.clientTurnId, submission.attachments)
      this.#sentVersion += 1
    }
    this.#upsertSubmission(submission)
    return submission
  }

  async cancel(): Promise<void> {
    await this.#core.request('turns.cancel', { threadId: this.threadId })
  }

  async respond(answer: InteractionAnswer): Promise<void> {
    const interaction = this.approval()
    if (interaction === null) return
    try {
      await this.#core.request('interactions.respond', {
        threadId: this.threadId,
        interactionId: interaction.interactionId,
        answer,
      })
    } catch (error) {
      if (this.#closed) return
      // 答复没有送达时卡片保持 pending，用户能看到同一个请求并重试。
      this.error.set(`答复没有送达：${errorMessageOf(error)}`)
      this.#log.warn('interaction respond failed', {
        threadId: this.threadId,
        interactionId: interaction.interactionId,
        error: errorMessageOf(error),
      })
    }
  }

  async withdraw(itemId: string): Promise<WithdrawnMessage | null> {
    let item = this.queue().find((candidate) => candidate.id === itemId)
    if (item === undefined) {
      await this.#refreshQueue()
      item = this.queue().find((candidate) => candidate.id === itemId)
      if (item === undefined) return null
    }
    const withdrawn = withdrawnOf(item)
    const attachments = this.#hydrateAttachments(withdrawn.attachments)
    try {
      const result = await this.#core.request<QueueSnapshot>('queue.withdraw', { threadId: this.threadId, itemId })
      if (!this.#closed) this.#applyQueue(result)
      return { text: withdrawn.text, attachments: await attachments }
    } catch (error) {
      if (!this.#closed) {
        this.#log.warn('queue withdraw failed', { threadId: this.threadId, itemId, error: errorMessageOf(error) })
        void this.#refreshQueue()
      }
      return null
    }
  }

  async move(itemId: string, deliverAs: 'steer' | 'followUp'): Promise<void> {
    try {
      const result = await this.#core.request<QueueSnapshot>('queue.move', {
        threadId: this.threadId,
        itemId,
        deliverAs,
      })
      if (!this.#closed) this.#applyQueue(result)
    } catch (error) {
      if (!this.#closed) {
        this.#log.warn('queue move failed', { threadId: this.threadId, itemId, error: errorMessageOf(error) })
        void this.#refreshQueue()
      }
    }
  }

  #applyQueue(snapshot: QueueSnapshot): void {
    const seq = ++this.#queueSeq
    const items = snapshot.items.map((item) => this.#queueItemOf(item))
    this.queue.set(items)
    void this.#hydrateQueue(seq, items)
  }

  #queueItemOf(item: QueueItemView): QueueItemView {
    return {
      id: item.id,
      text: item.text,
      deliverAs: item.deliverAs,
      createdAt: item.createdAt,
      attachments: item.attachments.map((attachment) => {
        const cached = this.#queueAttachmentCache.get(attachment.id)
        return cached !== undefined && cached.previewData !== undefined ? cached : attachment
      }),
    }
  }

  async #hydrateQueue(seq: number, items: readonly QueueItemView[]): Promise<void> {
    const needsHydration = items.some((item) =>
      item.attachments.some((attachment) => attachment.kind === 'image' && attachment.previewData === undefined),
    )
    if (!needsHydration) return
    const hydrated = await Promise.all(
      items.map(async (item) => ({ ...item, attachments: await this.#hydrateAttachments(item.attachments) })),
    )
    if (this.#closed || seq !== this.#queueSeq) return
    const changed = hydrated.some((item, index) =>
      item.attachments.some((attachment, at) => attachment !== items[index]?.attachments[at]),
    )
    if (changed) this.queue.set(hydrated)
  }

  async #hydrateAttachments(attachments: readonly QueueAttachmentView[]): Promise<readonly QueueAttachmentView[]> {
    return await Promise.all(
      attachments.map(async (attachment) => {
        if (attachment.kind !== 'image' || attachment.previewData !== undefined) return attachment
        const cached = this.#queueAttachmentCache.get(attachment.id)
        if (cached?.previewData !== undefined) return cached
        try {
          const metadata = await this.#core.request<SubmittedAttachment & { readonly sha256?: string }>(
            'attachments.get',
            { attachmentId: attachment.id },
          )
          const previewData = await this.#previewReader?.(metadata)
          const hydrated: QueueAttachmentView = {
            ...attachment,
            ...(metadata.sha256 === undefined ? {} : { sha256: metadata.sha256 }),
            ...(previewData === undefined ? {} : { previewData }),
          }
          this.#queueAttachmentCache.set(attachment.id, hydrated)
          return hydrated
        } catch (error) {
          this.#log.warn('queue attachment load failed', {
            threadId: this.threadId,
            attachmentId: attachment.id,
            error: errorMessageOf(error),
          })
          return attachment
        }
      }),
    )
  }

  async #refreshQueue(): Promise<void> {
    try {
      const result = await this.#core.request<QueueSnapshot>('queue.get', { threadId: this.threadId })
      if (this.#closed) return
      this.#applyQueue(result)
    } catch (error) {
      this.#log.warn('queue read failed', { threadId: this.threadId, error: errorMessageOf(error) })
    }
  }

  #listen(): void {
    const core = this.#core
    this.#unsubscribes.push(
      core.on('timeline.events', (params) => {
        const batch = params as EventBatch
        if (batch.threadId !== this.threadId || batch.agentId !== this.agentId) return
        this.#enqueue(() => this.#onEvents(batch))
      }),
      core.on('timeline.reset', (params) => {
        const reset = params as { threadId?: string; agentId?: string }
        if (reset.threadId !== undefined && reset.threadId !== this.threadId) return
        if (reset.agentId !== undefined && reset.agentId !== this.agentId) return
        this.#enqueue(() => this.#resubscribe())
      }),
      core.on('submissions.changed', (params) => {
        const changed = params as SubmissionChanged
        if (changed.threadId !== this.threadId) return
        this.#upsertSubmission(changed.submission)
      }),
      core.on('submissions.removed', (params) => {
        const removed = params as { threadId?: string; clientTurnId?: string }
        if (removed.threadId !== this.threadId || removed.clientTurnId === undefined) return
        this.#submissions.update((items) => items.filter((item) => item.clientTurnId !== removed.clientTurnId))
        this.#recompute()
      }),
      core.on('queue.changed', (params) => {
        const changed = params as { threadId?: string; queue?: QueueSnapshot }
        if (changed.threadId !== this.threadId || changed.queue === undefined) return
        this.#applyQueue(changed.queue)
      }),
      core.on('turns.state', (params) => {
        const state = params as { threadId?: string; state?: string; startedAt?: number | null }
        if (state.threadId !== this.threadId) return
        this.#turnStateSeq += 1
        this.#applyTurnState(state)
      }),
      core.on('controls.changed', (params) => {
        const changed = params as { threadId?: string; controls?: ControlsPayload }
        if (changed.threadId !== this.threadId || changed.controls === undefined) return
        this.#applyControls(changed.controls)
      }),
      core.on('controls.contextChanged', (params) => {
        const changed = params as { threadId?: string; usage?: ControlsPayload['context'] }
        if (changed.threadId !== this.threadId || changed.usage === undefined) return
        this.usage.set(sessionUsageOf(changed.usage))
      }),
      core.on('models.changed', () => {
        if (this.agentId === 'main') void this.#refreshControls()
      }),
      core.on('commands.changed', (params) => {
        const changed = params as { threadId?: string }
        if (changed.threadId === this.threadId) void this.#refreshCommands()
      }),
      core.on('commands.output', (params) => {
        const output = params as { threadId?: string; text?: string; tone?: CommandOutputTone }
        if (output.threadId !== this.threadId || typeof output.text !== 'string') return
        this.#sayCommand(output.text, output.tone ?? 'info')
      }),
      core.on('core.ready', () => void this.#resubscribe()),
    )
  }

  #enqueue(work: () => Promise<void>): void {
    this.#eventQueue = this.#eventQueue
      .then(() => (this.#closed ? undefined : work()))
      .catch((error: unknown) => {
        this.#log.warn('timeline event handling failed', { threadId: this.threadId, error: errorMessageOf(error) })
      })
  }

  #resubscribe(): Promise<void> {
    if (this.#closed || !this.#started) return Promise.resolve()
    if (this.#resubscribing !== null) return this.#resubscribing
    const run = this.#doResubscribe().finally(() => {
      if (this.#resubscribing === run) this.#resubscribing = null
    })
    this.#resubscribing = run
    return run
  }

  async #doResubscribe(): Promise<void> {
    this.#clearPendingDeltas()
    this.#epoch = 0
    await this.#subscribe()
    if (this.#closed || this.agentId !== 'main') return
    void this.#refreshControls()
    void this.#refreshCommands()
  }

  async #subscribe(): Promise<void> {
    const seq = ++this.#subscribeSeq
    const turnStateSeq = this.#turnStateSeq
    const snapshot = await this.#core.request<Snapshot>('timeline.subscribe', {
      threadId: this.threadId,
      agentId: this.agentId,
    })
    if (this.#closed) {
      void this.#core
        .request('timeline.unsubscribe', { threadId: this.threadId, agentId: this.agentId })
        .catch(() => undefined)
      return
    }
    if (seq !== this.#subscribeSeq) return
    this.#epoch = snapshot.epoch
    this.#seq = snapshot.seq
    const state = stateFromPage(snapshot.page)
    this.#transcript.set(state)
    this.#markAllRepliesDirty()
    this.#syncPresence(state.rows)
    this.#turnVersion.update((version) => version + 1)
    this.#taskVersion.update((version) => version + 1)
    this.#todoVersion.update((version) => version + 1)
    this.#coldOutline.set(snapshot.page.outline ?? [])
    this.#earlier = snapshot.page.hasMoreOlder === true ? earliestTurnId(state) : null
    this.#submissions.set(snapshot.submissions)
    this.#interactions.set(snapshot.page.interactions ?? [])
    if (this.#turnStateSeq === turnStateSeq) this.#applyTurnState(snapshot.turnState)
    this.#pickApproval()
    this.#ensurePreviews()
    if (this.agentId === 'main') void this.#refreshQueue()
    this.#recompute()
    this.status.set('ready')
    this.error.set(null)
  }

  async #onEvents(batch: EventBatch): Promise<void> {
    if (this.#closed || batch.threadId !== this.threadId || batch.agentId !== this.agentId) return
    if (batch.epoch !== this.#epoch) {
      await this.#resubscribe()
      return
    }
    if (batch.seq <= this.#seq) return
    if (batch.seq !== this.#seq + 1) {
      this.#flushPendingDeltas()
      await this.#catchUp()
      return
    }
    this.#seq = batch.seq
    if (isDeltaBatch(batch.events)) {
      this.#queueDeltas(batch.events)
      return
    }
    this.#flushPendingDeltas()
    this.#applyBatch(batch.events)
  }

  async #catchUp(): Promise<void> {
    try {
      const result = await this.#core.request<CatchUp>('timeline.catchUp', {
        threadId: this.threadId,
        agentId: this.agentId,
        epoch: this.#epoch,
        sinceSeq: this.#seq,
      })
      if (this.#closed) return
      for (const batch of result.batches) {
        if (batch.seq <= this.#seq) continue
        this.#seq = batch.seq
        this.#applyBatch(batch.events)
      }
      if (!result.complete || result.latestSeq !== this.#seq) await this.#resubscribe()
    } catch (error) {
      this.#log.warn('timeline catch-up failed', { threadId: this.threadId, error: errorMessageOf(error) })
      await this.#resubscribe()
    }
  }

  #queueDeltas(events: readonly TimelineEvent[]): void {
    this.#pendingDeltas.push(...events)
    if (this.#deltaTimer !== undefined) return
    this.#flushPendingDeltas()
    this.#startDeltaTimer()
  }

  #startDeltaTimer(): void {
    this.#deltaTimer = setTimeout(() => {
      this.#deltaTimer = undefined
      if (this.#pendingDeltas.length === 0) return
      this.#flushPendingDeltas()
      this.#startDeltaTimer()
    }, STREAM_FLUSH_INTERVAL_MS)
  }

  #flushPendingDeltas(): void {
    if (this.#pendingDeltas.length === 0) return
    const events = this.#pendingDeltas
    this.#pendingDeltas = []
    this.#applyBatch(events)
  }

  #clearPendingDeltas(): void {
    if (this.#deltaTimer !== undefined) {
      clearTimeout(this.#deltaTimer)
      this.#deltaTimer = undefined
    }
    this.#pendingDeltas = []
  }

  #applyBatch(events: readonly TimelineEvent[]): void {
    if (events.length === 0) return
    const previous = this.#transcript()
    let state = applyEvents(previous, events)
    const startedClients: string[] = []
    let repliesTouched = false
    for (const event of events) {
      if (this.#trackReplyEvent(event, state)) repliesTouched = true
      if (event.type === 'run.started' && event.run?.clientTurnId !== undefined) {
        startedClients.push(event.run.clientTurnId)
      }
      if (event.type === 'interaction.requested' || event.type === 'interaction.resolved') {
        this.#trackInteraction(event)
      }
    }
    state = dropStartedSubmissions(state, startedClients)
    this.#transcript.set(state)
    this.#syncVersions(previous, state)
    if (repliesTouched) this.#repliesVersion.update((version) => version + 1)
    this.#syncPresence(state.rows)
    if (events.some((event) => event.type !== 'item.delta' && event.type !== 'task.output')) this.#ensurePreviews()
    this.#recompute()
  }

  #syncVersions(previous: TranscriptState, state: TranscriptState): void {
    if (
      state.turns !== previous.turns ||
      state.turnStates !== previous.turnStates ||
      state.turnUsage !== previous.turnUsage ||
      state.turnOutline !== previous.turnOutline
    ) {
      this.#turnVersion.update((version) => version + 1)
    }
    if (state.tasks !== previous.tasks) this.#taskVersion.update((version) => version + 1)
    if (state.todos !== previous.todos) this.#todoVersion.update((version) => version + 1)
  }

  #trackInteraction(event: TimelineEvent): void {
    const interaction = event.interaction
    if (interaction === undefined) return
    if (interaction.state === 'pending') {
      this.#interactions.update((items) =>
        items.some((item) => item.interactionId === interaction.interactionId) ? items : [...items, interaction],
      )
    } else {
      this.#interactions.update((items) => items.filter((item) => item.interactionId !== interaction.interactionId))
    }
    this.#pickApproval()
  }

  #pickApproval(): void {
    this.approval.set(this.#interactions().find((item) => item.state === 'pending') ?? null)
  }

  #applyTurnState(state: { readonly state?: string; readonly startedAt?: number | null }): void {
    this.running.set(state.state !== undefined && state.state !== 'idle')
    this.startedAt.set(typeof state.startedAt === 'number' ? state.startedAt : null)
  }

  #upsertSubmission(submission: SubmissionJSON): void {
    this.#submissions.update((items) => {
      const at = items.findIndex((item) => item.clientTurnId === submission.clientTurnId)
      if (at === -1) return [...items, submission]
      const next = items.slice()
      next[at] = submission
      return next
    })
    this.#recompute()
  }

  #withAttachments(row: UserRow, attachments: TranscriptState['attachments']): UserRow {
    const sent = row.clientTurnId === undefined ? undefined : this.#sentAttachments.get(row.clientTurnId)
    if (sent !== undefined) {
      return {
        ...row,
        files: sent
          .filter((attachment) => attachment.kind === 'file')
          .map((attachment) => ({ name: attachment.name, meta: '' })),
        images: sent
          .filter((attachment) => attachment.kind === 'image')
          .map((attachment) => ({
            name: attachment.name,
            ...(attachment.previewData === undefined ? {} : { previewData: attachment.previewData }),
          })),
      }
    }
    const views = attachmentViewsOf(row.attachmentIds, attachments, (sha256) => this.#previewCache.get(sha256))
    return withAttachmentViews(row, views)
  }

  #ensurePreviews(): void {
    this.#ensureShowImagePreviews()
    if (this.#closed || this.#previewReader === undefined) return
    const transcript = this.#transcript()
    for (const row of transcript.rows) {
      if (row.kind === 'user') this.#ensureRowPreviews(row.attachmentIds, transcript.attachments)
    }
  }

  #ensureShowImagePreviews(): void {
    if (this.#closed) return
    for (const row of this.#transcript().rows) {
      if (row.kind !== 'tool') continue
      const ref = showImageRefOf(row)
      if (ref === undefined || this.#showImageAttempted.has(ref.attachmentId)) continue
      this.#showImageAttempted.add(ref.attachmentId)
      void this.#loadShowImage(ref.attachmentId)
    }
  }

  async #loadShowImage(attachmentId: string): Promise<void> {
    try {
      const attachment = await this.#core.request<{
        readonly kind?: string
        readonly previewUrl?: string | null
      }>('attachments.get', { attachmentId })
      if (this.#closed) return
      const url =
        attachment.kind === 'image' && typeof attachment.previewUrl === 'string' && attachment.previewUrl !== ''
          ? attachment.previewUrl
          : null
      this.#showImageCache.set(attachmentId, url)
    } catch (error) {
      if (this.#closed) return
      this.#showImageCache.set(attachmentId, null)
      this.#log.warn('show_image attachment load failed', {
        threadId: this.threadId,
        attachmentId,
        error: errorMessageOf(error),
      })
    }
    this.#attachmentsVersion += 1
    this.#recompute()
  }

  #withShowImage(row: ToolRow): ToolRow {
    const ref = showImageRefOf(row)
    if (ref === undefined) return row
    const resolved = this.#showImageCache.get(ref.attachmentId)
    return {
      ...row,
      image: {
        ...ref,
        src: resolved ?? null,
        pending: !this.#showImageCache.has(ref.attachmentId),
      },
    }
  }

  #ensureRowPreviews(ids: readonly string[] | undefined, attachments: ReadonlyMap<string, AttachmentJSON>): void {
    if (ids === undefined) return
    for (const id of ids) {
      const attachment = attachments.get(id)
      if (attachment === undefined) continue
      const sha256 = attachment.mediaType.startsWith('image/') ? attachment.source?.sha256 : undefined
      if (sha256 === undefined) continue
      if (this.#previewCache.has(sha256) || this.#previewAttempted.has(sha256)) continue
      this.#previewAttempted.add(sha256)
      void this.#loadPreview(sha256, attachment.mediaType)
    }
  }

  async #loadPreview(sha256: string, mime: string): Promise<void> {
    const reader = this.#previewReader
    if (reader === undefined) return
    try {
      const previewData = await reader({ kind: 'image', mime, sha256 })
      if (this.#closed || previewData === undefined) return
      this.#previewCache.set(sha256, previewData)
      this.#attachmentsVersion += 1
      this.#recompute()
    } catch (error) {
      this.#log.warn('attachment preview load failed', {
        threadId: this.threadId,
        sha256,
        error: errorMessageOf(error),
      })
    }
  }

  #recompute(): void {
    const transcript = this.#transcript()
    const submissions = this.#submissions()
    const cached = this.#rowsCache
    if (
      cached !== null &&
      cached.transcript === transcript &&
      cached.submissions === submissions &&
      cached.attachmentsVersion === this.#attachmentsVersion
    ) {
      return
    }
    const base = this.#baseRows(transcript)
    const pending = submissions.length === 0 ? EMPTY_ROWS : this.#pendingRows(base, submissions)
    this.rows.set(pending.length === 0 ? base : [...base, ...pending])
    this.#rowsCache = { transcript, submissions, attachmentsVersion: this.#attachmentsVersion }
  }

  #baseRows(transcript: TranscriptState): readonly Row[] {
    const rows = transcript.rows
    const cache = this.#baseCache
    if (
      cache !== null &&
      cache.rows.length === rows.length &&
      cache.attachments === transcript.attachments &&
      cache.attachmentsVersion === this.#attachmentsVersion &&
      cache.sentVersion === this.#sentVersion
    ) {
      let next: Row[] | null = null
      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index]
        if (row === undefined || row === cache.rows[index]) continue
        next ??= cache.base.slice()
        next[index] = this.#presentRow(row, transcript.attachments)
      }
      const base = next ?? cache.base
      this.#baseCache = {
        rows,
        base,
        attachments: transcript.attachments,
        attachmentsVersion: this.#attachmentsVersion,
        sentVersion: this.#sentVersion,
      }
      return base
    }
    const base = rows.map((row) => this.#presentRow(row, transcript.attachments))
    this.#baseCache = {
      rows,
      base,
      attachments: transcript.attachments,
      attachmentsVersion: this.#attachmentsVersion,
      sentVersion: this.#sentVersion,
    }
    return base
  }

  #presentRow(row: Row, attachments: TranscriptState['attachments']): Row {
    if (row.kind === 'user') return this.#withAttachments(row, attachments)
    if (row.kind === 'tool') return this.#withShowImage(row)
    return row
  }

  #pendingRows(base: readonly Row[], submissions: readonly SubmissionJSON[]): readonly Row[] {
    const known = new Set<string | undefined>()
    for (const row of base) {
      if (row.kind === 'user') known.add((row as { clientTurnId?: string }).clientTurnId)
    }
    return submissions
      .filter((submission) => submission.clientTurnId === undefined || !known.has(submission.clientTurnId))
      .slice()
      .sort((left, right) => left.createdAt - right.createdAt)
      .map(submissionRow)
      .filter((row): row is NonNullable<ReturnType<typeof submissionRow>> => row !== undefined)
  }
}

function earliestTurnId(state: TranscriptState): string | null {
  let earliest: string | null = null
  let ordinal = Number.POSITIVE_INFINITY
  for (const [turnId, at] of state.turns) {
    if (at < ordinal) {
      ordinal = at
      earliest = turnId
    }
  }
  return earliest
}
