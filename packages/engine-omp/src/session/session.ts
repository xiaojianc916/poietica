import { AppError, createId, Emitter, type Logger, SystemErrorCode } from '@poietica/foundation'
import {
  type ContextUsage,
  type Controls,
  EngineErrorCode,
  type EngineSession,
  type EngineSessionEvent,
  type Interaction,
  type InteractionAnswer,
  interactionCardOf,
  type ModelRef,
  type OpenSessionSpec,
  type PageOptions,
  type Posture,
  type QueueOutcome,
  type QueueSnapshot,
  type SessionState,
  type SideTopic,
  type SlashCommand,
  type SubmitInput,
} from '@poietica/runtime/contract'
import type { AgentEvent, TranscriptInteraction, TranscriptItem, TranscriptPage } from '@poietica/runtime/model'
import { EMPTY_THREAD_STATE, reduceAll, snapshotOf, type ThreadState, turnId } from '@poietica/runtime/model'
import { outcomeOf, type TurnOutcome, toEngineError } from '../errors'
import { AskCallTracker } from '../interactions/ask-calls'
import type { InteractionBroker } from '../interactions/broker'
import type { FileAttachmentInput, ImageAttachmentInput, LiveProjector } from '../projector/live'
import type { MediaRef } from '../projector/media'
import { commandErrorOf, commandOutputOf } from './command-output'
import { describeError } from './event-faults'
import type { LoadedImage } from './prompt'
import { type SkillPromptMessage, wireTextOf } from './prompt'
import type { SideEvent, SideQuestions } from './side-questions'
import { type BuiltinCommandHooks, compactionActionOf, type runBuiltinCommand } from './slash-commands'
import { usageOf } from './usage'

export interface OmpSessionHost {
  readonly spec: OpenSessionSpec
  readonly logger: Logger
  readonly broker: InteractionBroker
  readonly projector: LiveProjector
  readonly loadImages: (
    images: readonly { readonly path: string; readonly mime: string }[],
  ) => Promise<readonly { readonly path: string; readonly mime: string; readonly base64: string }[]>
  readonly mediaRef: MediaRef
  readonly promptWithImages: (
    input: SubmitInput,
    images: readonly { readonly path: string; readonly mime: string; readonly base64: string }[],
    skillMessage: SkillPromptMessage | null,
  ) => Promise<boolean>
  readonly steer: (
    input: SubmitInput,
    deliverAs: 'steer' | 'followUp',
    skillMessage: SkillPromptMessage | null,
    images?: readonly LoadedImage[],
  ) => Promise<{ readonly wireText: string; readonly chipText: string }>
  readonly abort: () => Promise<void>
  readonly disposeSession: () => Promise<void>
  readonly queueOf: () => { readonly steering: readonly string[]; readonly followUp: readonly string[] }
  readonly removeQueued: (wireText: string, deliverAs: 'steer' | 'followUp') => boolean
  readonly setQueueMode: (kind: 'steer' | 'followUp', value: 'all' | 'one-at-a-time') => void
  readonly setApprovalMode: (posture: Posture) => void
  readonly grantTool: (tool: string) => void
  readonly liveModel: () => ModelRef | null
  readonly setSessionName: (name: string) => Promise<boolean>
  readonly liveThinking: () => string | null
  readonly lastAssistant: () => { readonly stopReason?: string; readonly errorMessage?: string } | undefined
  readonly contextUsage: () => ContextUsage | null
  readonly thinkingChoices: () => readonly string[]
  readonly modelChoices: () => readonly {
    readonly ref: ModelRef
    readonly label: string
    readonly reasoning: boolean
    readonly images: boolean
  }[]
  readonly modelLabel: (model: ModelRef) => string
  readonly thinkingFallback: (model: ModelRef | null) => readonly string[]
  readonly defaultThinking: (model: ModelRef | null) => string | null
  readonly setModelOnSession: (model: ModelRef) => Promise<void>
  readonly setThinkingOnSession: (level: string) => void
  readonly skillMessage: (input: SubmitInput, images?: readonly LoadedImage[]) => Promise<SkillPromptMessage | null>
  readonly applyPlanMode: (enabled: boolean) => Promise<void>
  readonly applyGoal: (goal: string | null) => Promise<void>
  readonly pauseGoal: () => Promise<void>
  readonly resumeGoal: () => Promise<void>
  readonly goalContinuationPending: () => boolean
  readonly stopGoalContinuation: () => void
  readonly planAvailable: () => boolean
  readonly goalAvailable: () => boolean
  readonly livePlanMode: () => boolean
  readonly liveGoal: () => string | null
  readonly liveGoalSnapshot: () => import('@poietica/runtime/contract').SessionGoalSnapshot | null
  readonly page: (
    agentId: string,
    beforeTurnId: string | null,
    options: { readonly openTurnShown: boolean; readonly throughTurnId?: string | undefined },
  ) => Promise<TranscriptPage>
  readonly now: () => number
  readonly commands: () => Promise<readonly SlashCommand[]>
  readonly resolveCommand: (
    text: string,
  ) => Promise<{ readonly name: string; readonly source: SlashCommand['source'] } | null>
  readonly runBuiltinCommand: (text: string, hooks: BuiltinCommandHooks) => ReturnType<typeof runBuiltinCommand>
  readonly reseat: () => void
  readonly cancelSubagent: (agentId: string) => Promise<boolean>
  readonly steerSubagent: (agentId: string, text: string) => Promise<void>
  readonly cancelBackgroundTask: (taskId: string) => Promise<boolean>
  readonly side: Pick<SideQuestions, 'busy' | 'ask' | 'cancel' | 'topics' | 'close'>
}

interface QueueEntry {
  readonly id: string
  readonly text: string
  readonly wireText: string
  readonly chipText: string
  readonly skill: boolean
  readonly deliverAs: 'steer' | 'followUp'
  readonly createdAt: number
  readonly input: SubmitInput
  readonly images: readonly ImageAttachmentInput[]
  readonly files: readonly FileAttachmentInput[]
}

function fileInputsOf(files: SubmitInput['files']): FileAttachmentInput[] {
  if (files.length === 0) return []
  const batch = createId()
  return files.map((file, index) => ({ attachmentId: `${batch}#f${String(index)}`, name: file.name }))
}

function imageInputsOf(images: readonly LoadedImage[], mediaRef: MediaRef): ImageAttachmentInput[] {
  const batch = createId()
  return images.map((image, index) => ({
    attachmentId: `${batch}#${String(index)}`,
    mediaType: image.mime,
    sha256: mediaRef({ data: image.base64 }),
  }))
}

export class OmpSession implements EngineSession {
  private sessionIdValue: string
  private sessionFileValue: string
  private readonly events: Emitter<EngineSessionEvent>
  private readonly ledger: QueueEntry[] = []
  private readonly consumed: QueueEntry[] = []
  private ownPrompt: { readonly kind: 'user'; readonly wireText: string } | { readonly kind: 'skill' } | null = null
  private mutation: Promise<void> = Promise.resolve()
  private readonly modes: QueueSnapshot['modes'] = { steer: 'all', followUp: 'all' }
  private readonly subscriptions: { dispose(): void }[] = []
  private liveState: ThreadState = EMPTY_THREAD_STATE
  private readonly askCalls = new AskCallTracker()
  private stateValue: SessionState = 'idle'
  private endedWithPending: { readonly error: { code: string; message: string } | null } | null = null
  private postureValue: Posture
  private modelRef: ModelRef | null
  private thinkingValue: string | null
  private disposed = false
  private turnStartedAt: number | null = null
  private listenerFailures = 0
  private seededTitle: { readonly title: string; readonly source: 'auto' | 'user' } | null = null
  private goalBatch = 0
  private goalRun: 'none' | 'held' | 'reserved' | 'running' = 'none'
  private heldError: { code: string; message: string } | null = null
  private commandRun: { readonly abort: AbortController; readonly compacting: boolean } | null = null

  constructor(
    private readonly o: OmpSessionHost,
    ids: { readonly sessionId: string; readonly sessionFile: string },
  ) {
    this.sessionIdValue = ids.sessionId
    this.sessionFileValue = ids.sessionFile
    this.events = new Emitter<EngineSessionEvent>({
      onListenerError: (error) => {
        this.listenerFailures += 1
        if (this.listenerFailures <= 3 || this.listenerFailures % 100 === 0) {
          o.logger.warn('session listener threw', {
            event: 'session.listener.failed',
            sessionId: ids.sessionId,
            count: this.listenerFailures,
            error,
          })
        }
      },
    })
    this.postureValue = o.spec.posture
    this.modelRef = o.spec.model
    this.thinkingValue = o.spec.thinking
  }

  attach(subscriptions: readonly { dispose(): void }[]): void {
    this.subscriptions.push(...subscriptions)
  }

  get sessionId(): string {
    return this.sessionIdValue
  }

  get sessionFile(): string {
    return this.sessionFileValue
  }

  state(): SessionState {
    return this.stateValue
  }

  isBusy(): boolean {
    return this.stateValue !== 'idle' || this.o.side.busy
  }

  subscribe(listener: (event: EngineSessionEvent) => void): { dispose(): void } {
    const subscription = this.events.event(listener)
    if (this.seededTitle !== null) {
      const seeded = this.seededTitle
      this.seededTitle = null
      this.emit({ type: 'sessionTitle', ...seeded, sessionFile: this.sessionFile })
    }
    return subscription
  }

  private emit(event: EngineSessionEvent): void {
    if (this.disposed) return
    this.events.fire(event)
  }

  private setState(next: SessionState, error: { code: string; message: string } | null = null): void {
    if (this.stateValue === next && error === null) return
    this.stateValue = next
    if (next === 'idle') {
      this.consumed.length = 0
      this.ownPrompt = null
    }
    this.emit({ type: 'state', state: next, error })
  }

  private timeline(events: readonly AgentEvent[]): void {
    if (events.length === 0) return
    this.liveState = reduceAll(this.liveState, events)
    this.emit({ type: 'timeline', agentId: 'main', events })
  }

  onPendingCountChanged(pendingCount: number): void {
    if (pendingCount === 0 && this.endedWithPending !== null) {
      const { error } = this.endedWithPending
      this.endedWithPending = null
      this.settleIdle(error)
      return
    }
    if (pendingCount > 0 && this.stateValue === 'running') this.setState('awaiting')
    else if (pendingCount === 0 && this.stateValue === 'awaiting') this.setState('running')
  }

  async submit(input: SubmitInput): Promise<void> {
    this.assertLive()
    if (this.stateValue !== 'idle') {
      if (input.deliverAs === 'turn') throw new AppError(EngineErrorCode.busy, 'agent 正忙')
      await this.enqueue(input, input.deliverAs)
      return
    }
    this.endedWithPending = null
    this.setState('running')
    /*
     * 自动总结标题**不在这里**（omp 知识 #17）：omp 自己在首条回复开始流式时起名（`config.autoTitle`，
     * 由 session-factory 开会话时打开），起好经 `onSessionNameChanged` 报回来。宿主要做的只有一条：
     * 用户定过名的线程把 `spec.autoTitle` 关掉 —— 那是对 omp 的输入，不是这里代它发一次请求。
     */
    void this.runTurn(input)
  }

  private async runTurn(input: SubmitInput): Promise<void> {
    try {
      this.turnStartedAt = this.o.now()
      const images = input.images.length === 0 ? [] : await this.o.loadImages(input.images)
      this.timeline(
        this.o.projector.userTurn({
          text: input.text,
          skills: input.skills,
          ...(input.origin === undefined ? {} : { origin: input.origin }),
          ...(images.length === 0 ? {} : { images: imageInputsOf(images, this.o.mediaRef) }),
          ...(input.files.length === 0 ? {} : { files: fileInputsOf(input.files) }),
        }),
      )
      const skillMessage = input.skills.length === 0 ? null : await this.skillTextFor(input)
      this.ownPrompt = skillMessage === null ? { kind: 'user', wireText: wireTextOf(input) } : { kind: 'skill' }
      const delivered = await this.o.promptWithImages(input, images, skillMessage)
      if (!delivered) {
        this.closeTurnAfterRun('completed', null, null)
      }
    } catch (error) {
      const mapped = toEngineError(error)
      this.closeTurnAfterRun('failed', mapped.message, { code: mapped.code, message: mapped.message })
    }
  }

  private closeTurnAfterRun(
    outcome: TurnOutcome['outcome'],
    message: string | null,
    error: { code: string; message: string } | null,
  ): void {
    try {
      this.settleTurn(outcome, message, error, { reseat: true })
    } catch (projectionError) {
      this.o.logger.warn('turn end projection failed', {
        event: 'turn.projection_failed',
        error: describeError(projectionError),
      })
    }
  }

  private settleTurn(
    outcome: TurnOutcome['outcome'],
    message: string | null,
    error: { code: string; message: string } | null,
    opts: { readonly reseat?: boolean } = {},
  ): void {
    const ordinal = this.o.projector.turnOrdinal
    const startedAt = this.turnStartedAt
    this.turnStartedAt = null
    try {
      this.timeline(this.o.projector.turnEnd(outcome, message))
    } finally {
      this.o.projector.abandonTurn()
      if (opts.reseat === true) this.reseatProjector()
      this.settleIdle(error)
      this.closeCommandRun()
      const failed = outcome === 'failed' || error !== null
      const durationMs = startedAt === null ? undefined : this.o.now() - startedAt
      const data = {
        event: failed ? 'turn.failed' : 'turn.completed',
        ...(ordinal > 0 ? { turnId: turnId(ordinal) } : {}),
        status: outcome,
        ...(durationMs === undefined ? {} : { durationMs }),
        ...(error === null ? {} : { error }),
      }
      if (failed) this.o.logger.warn('turn failed', data)
      else this.o.logger.info('turn completed', data)
    }
  }

  private reseatProjector(): void {
    try {
      this.o.reseat()
    } catch (error) {
      this.o.logger.warn('reseat after failed turn failed', {
        event: 'turn.reseat_failed',
        error: describeError(error),
      })
    }
  }

  private closeCommandRun(): void {
    if (this.commandRun === null) return
    if (this.commandRun.compacting) this.o.projector.compactionEnd(null)
    this.commandRun = null
    this.reseatProjector()
    this.emit({ type: 'timelineReset', agentId: 'main' })
    try {
      this.reportContextUsage()
    } catch (error) {
      this.o.logger.warn('context usage after command failed', {
        event: 'session.context_usage.failed',
        error: describeError(error),
      })
    }
  }

  private settleIdle(error: { code: string; message: string } | null): void {
    if (this.o.broker.pendingCount() > 0) {
      this.endedWithPending = { error }
      return
    }
    if (!this.disposed && this.o.goalContinuationPending()) {
      this.goalRun = 'held'
      this.heldError = error
      if (this.stateValue !== 'running') this.setState('running')
      return
    }
    this.goalRun = 'none'
    this.heldError = null
    this.setState('idle', error)
  }

  reserveGoalContinuation(): boolean {
    if (this.disposed || this.o.projector.isTurnOpen) return false
    const free = this.goalRun === 'held' || (this.goalRun === 'none' && this.stateValue === 'idle')
    if (!free) return false
    this.goalRun = 'reserved'
    this.endedWithPending = null
    if (this.stateValue !== 'running') this.setState('running')
    return true
  }

  startGoalContinuationTurn(): void {
    if (this.o.projector.isTurnOpen) return
    this.turnStartedAt = this.o.now()
    this.goalRun = 'running'
    if (this.stateValue !== 'running') this.setState('running')
    this.timeline(this.o.projector.goalContinuationTurn())
  }

  releaseGoalContinuation(error: unknown): void {
    if (this.goalRun === 'reserved') {
      if (error !== null) {
        this.o.logger.warn('goal continuation failed', {
          event: 'goal.continuation_failed',
          error: describeError(error),
        })
      }
      this.settleIdle(null)
      return
    }
    if (this.goalRun === 'running' && error !== null && this.o.projector.isTurnOpen) {
      const mapped = toEngineError(error)
      this.closeTurnAfterRun('failed', mapped.message, { code: mapped.code, message: mapped.message })
    }
  }

  goalContinuationDropped(): void {
    if (this.goalRun !== 'held' || this.o.projector.isTurnOpen || this.o.goalContinuationPending()) return
    const error = this.heldError
    this.goalRun = 'none'
    this.heldError = null
    this.setState('idle', error)
  }

  private holdForGoalContinuation(): void {
    if (this.disposed || this.stateValue !== 'idle' || !this.o.goalContinuationPending()) return
    this.goalRun = 'held'
    this.heldError = null
    this.setState('running')
  }

  private async skillTextFor(input: SubmitInput, images?: readonly LoadedImage[]): Promise<SkillPromptMessage | null> {
    return await this.o.skillMessage(input, images)
  }

  private enqueue(input: SubmitInput, deliverAs: 'steer' | 'followUp'): Promise<void> {
    return this.serial(async () => {
      this.assertLive()
      const images = input.images.length === 0 ? [] : await this.o.loadImages(input.images)
      this.assertLive()
      const loaded = images.length === 0 ? undefined : images
      const skillMessage = input.skills.length === 0 ? null : await this.skillTextFor(input, loaded)
      const { wireText, chipText } = await this.o.steer(input, deliverAs, skillMessage, loaded)
      this.ledger.push({
        id: createId(),
        text: input.text,
        wireText,
        chipText,
        skill: skillMessage !== null,
        deliverAs,
        createdAt: this.o.now(),
        input,
        images: imageInputsOf(images, this.o.mediaRef),
        files: fileInputsOf(input.files),
      })
      this.emitQueue()
    })
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.mutation.then(work)
    this.mutation = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private emitQueue(): void {
    this.emit({ type: 'queue', queue: this.queue() })
  }

  reconcileQueue(steering: readonly string[], followUp: readonly string[]): void {
    const pools = new Map<'steer' | 'followUp', string[]>([
      ['steer', [...steering]],
      ['followUp', [...followUp]],
    ])
    const keep: QueueEntry[] = []
    for (const entry of this.ledger) {
      const pool = pools.get(entry.deliverAs) ?? []
      const at = pool.indexOf(entry.chipText)
      if (at >= 0) {
        pool.splice(at, 1)
        keep.push(entry)
      } else {
        this.consumed.push(entry)
        this.settleQueued(entry, 'delivered')
      }
    }
    this.ledger.length = 0
    this.ledger.push(...keep)
    this.emitQueue()
  }

  private settleQueued(entry: QueueEntry, outcome: QueueOutcome): void {
    const ref = entry.input.ref
    if (ref === undefined) return
    this.emit({ type: 'queueSettled', ref, outcome })
  }

  async cancel(): Promise<void> {
    this.assertLive()
    this.o.stopGoalContinuation()
    this.endedWithPending = null
    this.commandRun?.abort.abort()
    this.o.broker.cancelAll()
    await this.o.abort()
    this.goalRun = 'none'
    this.heldError = null
    if (this.stateValue !== 'idle') this.setState('idle')
  }

  queue(): QueueSnapshot {
    return {
      items: this.ledger.map((e) => ({
        id: e.id,
        text: e.text,
        deliverAs: e.deliverAs,
        createdAt: e.createdAt,
        ...(e.input.ref === undefined ? {} : { ref: e.input.ref }),
      })),
      modes: { ...this.modes },
    }
  }

  async withdraw(queueItemId: string): Promise<QueueSnapshot> {
    this.withdrawEntry(queueItemId, true)
    return this.queue()
  }

  private withdrawEntry(queueItemId: string, settle: boolean): QueueEntry {
    this.assertLive()
    const at = this.ledger.findIndex((entry) => entry.id === queueItemId)
    if (at < 0) throw new AppError(SystemErrorCode.notFound, '队列里没有这一项')
    const entry = this.ledger.splice(at, 1)[0]!
    const removed = this.o.removeQueued(entry.wireText, entry.deliverAs)
    if (removed) {
      if (settle) this.settleQueued(entry, 'withdrawn')
    } else {
      this.consumed.push(entry)
      this.settleQueued(entry, 'delivered')
    }
    this.emitQueue()
    if (!removed) throw new AppError(EngineErrorCode.queueItemConsumed, '这条消息已经交给 agent，撤不回来了')
    return entry
  }

  async moveQueued(queueItemId: string, deliverAs: 'steer' | 'followUp'): Promise<void> {
    this.assertLive()
    const entry = this.ledger.find((e) => e.id === queueItemId)
    if (entry === undefined) throw new AppError(SystemErrorCode.notFound, '队列里没有这一项')
    if (entry.deliverAs === deliverAs) return
    this.withdrawEntry(queueItemId, false)
    await this.enqueue(entry.input, deliverAs)
  }

  async setQueueModes(modes: Partial<QueueSnapshot['modes']>): Promise<QueueSnapshot> {
    Object.assign(this.modes, modes)
    if (modes.steer !== undefined) this.o.setQueueMode('steer', modes.steer)
    if (modes.followUp !== undefined) this.o.setQueueMode('followUp', modes.followUp)
    this.emitQueue()
    return this.queue()
  }

  controls(): Controls {
    const current = this.o.liveModel() ?? this.modelRef
    const offered = this.o.modelChoices()
    const choices =
      current === null ||
      offered.some((choice) => choice.ref.provider === current.provider && choice.ref.id === current.id)
        ? [...offered]
        : [
            {
              ref: current,
              label: this.o.modelLabel(current),
              reasoning: true,
              images: true,
            },
            ...offered,
          ]
    return {
      model: { current, choices },
      thinking: this.thinkingControls(current),
      posture: this.postureValue,
      planMode: this.o.livePlanMode(),
      goal: this.o.liveGoal(),
      goalSnapshot: this.o.liveGoalSnapshot(),
      available: { plan: this.o.planAvailable(), goal: this.o.goalAvailable() },
      context: this.o.contextUsage(),
    }
  }

  private thinkingControls(model: ModelRef | null): Controls['thinking'] {
    const live = this.o.thinkingChoices()
    const choices = live.length > 0 ? live : this.o.thinkingFallback(model)
    const current = this.o.liveThinking() ?? this.thinkingValue ?? this.o.defaultThinking(model)
    return {
      current,
      choices: choices.map((level) => ({ id: level, label: level })),
    }
  }

  private emitControls(): void {
    this.emit({ type: 'controls', controls: this.controls() })
  }

  controlsChanged(): void {
    if (this.goalBatch > 0) return
    this.emitControls()
  }

  async setModel(model: ModelRef): Promise<void> {
    this.assertLive()
    await this.o.setModelOnSession(model)
    this.modelRef = model
    this.emitControls()
  }

  async setThinking(level: string): Promise<Controls> {
    this.assertLive()
    this.o.setThinkingOnSession(level)
    this.thinkingValue = level
    this.emitControls()
    return this.controls()
  }

  async setPosture(posture: Posture): Promise<Controls> {
    this.assertLive()
    this.postureValue = posture
    this.o.setApprovalMode(posture)
    this.emitControls()
    return this.controls()
  }

  async setPlanMode(enabled: boolean): Promise<void> {
    this.assertLive()
    if (!enabled) {
      for (const interaction of this.o.broker.pending()) {
        if (interaction.kind === 'plan') this.o.broker.answer(interaction.id, { kind: 'dismiss' })
      }
    }
    await this.o.applyPlanMode(enabled)
    this.emitControls()
  }

  async setGoal(goal: string | null): Promise<void> {
    await this.changeGoal(() => this.o.applyGoal(goal))
  }

  async pauseGoal(): Promise<void> {
    await this.changeGoal(() => this.o.pauseGoal())
  }

  async resumeGoal(): Promise<void> {
    await this.changeGoal(() => this.o.resumeGoal())
    this.holdForGoalContinuation()
  }

  private async changeGoal(change: () => Promise<void>): Promise<void> {
    this.assertLive()
    this.goalBatch += 1
    try {
      await change()
    } finally {
      this.goalBatch -= 1
      this.emitControls()
    }
  }

  commandsChanged(): void {
    this.emit({ type: 'commandsChanged' })
  }

  async commands(): Promise<readonly SlashCommand[]> {
    this.assertLive()
    return await this.o.commands()
  }

  async runCommand(text: string): Promise<void> {
    this.assertLive()
    if (this.stateValue !== 'idle') throw new AppError(EngineErrorCode.busy, 'agent 正忙')
    const line = text.trim()
    const command = await this.o.resolveCommand(line)
    if (command === null) {
      throw new AppError(EngineErrorCode.commandUnknown, `没有这条命令：${line.split(/\s+/)[0] ?? line}`)
    }
    if (this.stateValue !== 'idle') throw new AppError(EngineErrorCode.busy, 'agent 正忙')
    this.endedWithPending = null
    this.setState('running')
    const abort = new AbortController()
    const compaction = compactionActionOf(command)
    this.commandRun = { abort, compacting: compaction !== null }
    this.timeline(
      compaction === null
        ? this.o.projector.userTurn({ text: line, skills: [] })
        : this.o.projector.compactionStart({ reason: 'manual', action: compaction }),
    )
    void this.driveCommand(line, command.source, abort.signal)
  }

  private async driveCommand(line: string, source: SlashCommand['source'], signal: AbortSignal): Promise<void> {
    try {
      let prompt = line
      if (source === 'builtin') {
        const result = await this.o.runBuiltinCommand(line, {
          signal,
          output: (chunk) => {
            const said = commandOutputOf(chunk)
            if (said !== null) this.emit({ type: 'commandOutput', text: said.text, tone: said.tone })
          },
          configChanged: () => this.controlsChanged(),
          commandsChanged: () => this.commandsChanged(),
        })
        if (result.kind === 'local') {
          this.closeTurnAfterRun('completed', null, null)
          return
        }
        if (result.kind === 'turn') return
        if (result.kind === 'prompt') prompt = result.text
      }
      const input: SubmitInput = { text: prompt, images: [], files: [], skills: [], deliverAs: 'turn' }
      this.ownPrompt = { kind: 'user', wireText: wireTextOf(input) }
      const delivered = await this.o.promptWithImages(input, [], null)
      if (!delivered) this.closeTurnAfterRun('completed', null, null)
    } catch (error) {
      const mapped = toEngineError(error)
      const said = commandErrorOf(mapped.message)
      this.emit({ type: 'commandOutput', text: said.text, tone: said.tone })
      this.closeTurnAfterRun('failed', mapped.message, { code: mapped.code, message: mapped.message })
    }
  }

  interactions(): readonly Interaction[] {
    return this.o.broker.pending()
  }

  async respond(interactionId: string, answer: InteractionAnswer): Promise<readonly Interaction[]> {
    this.assertLive()
    if (answer.kind === 'approval' && answer.decision === 'approve' && answer.scope === 'session') {
      const request = this.o.broker.pending().find((entry) => entry.id === interactionId)
      if (request?.kind === 'approval') this.o.grantTool(request.tool)
    }
    this.o.broker.answer(interactionId, answer)
    return this.interactions()
  }

  async page(agentId: string, beforeTurnId: string | null, options?: PageOptions): Promise<TranscriptPage> {
    this.assertLive()
    const page = await this.o.page(agentId, beforeTurnId, {
      openTurnShown: false,
      throughTurnId: options?.throughTurnId,
    })
    return agentId === 'main' ? mergeLivePage(page, this.liveState, beforeTurnId) : page
  }

  attachBroker(): { dispose(): void } {
    return this.o.broker.onChange((change) => {
      if (change.type === 'requested') {
        this.emit({ type: 'interactionRequested', interaction: change.interaction })
        const call = this.askCalls.requested(change.interaction)
        this.interactionOp(withToolCall(interactionCardOf(change.interaction), call))
      } else {
        this.emit({ type: 'interactionResolved', interactionId: change.interaction.id })
        const call = this.askCalls.resolved(change.interaction.id)
        this.interactionOp(withToolCall(interactionCardOf(change.interaction, { answer: change.answer }), call))
      }
      this.onPendingCountChanged(this.o.broker.pendingCount())
    })
  }

  onUserMessageStart(wireText: string): void {
    const own = this.ownPrompt
    if (own !== null && own.kind === 'user' && own.wireText === wireText) {
      this.ownPrompt = null
      return
    }
    const entry = this.takeConsumed((e) => !e.skill && e.wireText === wireText)
    if (entry !== null) {
      this.timeline(this.o.projector.steeredFrame(entry.text, entry.images, entry.files, entry.input.skills))
    }
  }

  onSkillMessageStart(): void {
    if (this.ownPrompt?.kind === 'skill') {
      this.ownPrompt = null
      return
    }
    const entry = this.takeConsumed((e) => e.skill)
    if (entry !== null) {
      this.timeline(this.o.projector.steeredFrame(entry.text, entry.images, entry.files, entry.input.skills))
    }
  }

  private takeConsumed(match: (entry: QueueEntry) => boolean): QueueEntry | null {
    const c = this.consumed.findIndex(match)
    if (c >= 0) return this.consumed.splice(c, 1)[0] ?? null
    const l = this.ledger.findIndex(match)
    if (l < 0) return null
    const [entry] = this.ledger.splice(l, 1)
    if (entry !== undefined) this.settleQueued(entry, 'delivered')
    this.emitQueue()
    return entry ?? null
  }

  onToolStart(toolCallId: string, toolName: string): void {
    if (toolName !== ASK_TOOL) return
    const asked = this.askCalls.started(toolCallId)
    if (asked !== null) this.interactionOp(withToolCall(interactionCardOf(asked), toolCallId))
  }

  onToolEnd(toolCallId: string, toolName: string): void {
    if (toolName === ASK_TOOL) this.askCalls.ended(toolCallId)
  }

  interactionOp(interaction: TranscriptInteraction): void {
    const at = new Date().toISOString()
    this.timeline([
      interaction.state === 'pending'
        ? {
            type: 'interaction.requested',
            durability: 'committed',
            schema: 1,
            at,
            itemId: interaction.interactionId,
            interaction,
          }
        : {
            type: 'interaction.resolved',
            durability: 'committed',
            schema: 1,
            at,
            itemId: interaction.interactionId,
            interaction,
          },
    ])
  }

  requestTimeline(events: readonly AgentEvent[]): void {
    this.timeline(events)
  }

  emitAgentTimeline(agentId: string, events: readonly AgentEvent[]): void {
    if (events.length === 0 || this.disposed) return
    this.emit({ type: 'timeline', agentId, events })
  }

  async cancelSubagent(agentId: string): Promise<boolean> {
    this.assertLive()
    return this.o.cancelSubagent(agentId)
  }

  async steerSubagent(agentId: string, text: string): Promise<void> {
    this.assertLive()
    if (text.trim() === '') throw new AppError(SystemErrorCode.invalidParams, '引导的话不能为空')
    await this.o.steerSubagent(agentId, text)
  }

  async cancelBackgroundTask(taskId: string): Promise<boolean> {
    this.assertLive()
    return this.o.cancelBackgroundTask(taskId)
  }

  // ── 侧边提问（omp 的 /btw，omp 知识 #21）：不碰时间线、不改 state ─────────────
  async askSide(question: string, topicId: string | null): Promise<SideTopic> {
    this.assertLive()
    return await this.o.side.ask(question, topicId)
  }

  async cancelSide(topicId: string | null): Promise<boolean> {
    if (this.disposed) return false
    return this.o.side.cancel(topicId)
  }

  async sideTopics(): Promise<readonly SideTopic[]> {
    this.assertLive()
    return await this.o.side.topics()
  }

  emitSide(event: SideEvent): void {
    this.emit(event)
  }

  /** omp 的会话名变了（自动总结或用户定名，omp 知识 #17）：`emit` 是 private，这里留的出口 */
  emitSessionTitle(title: string, source: 'auto' | 'user'): void {
    if (!this.events.hasListeners) {
      this.seededTitle = { title, source }
      return
    }
    this.emit({ type: 'sessionTitle', title, source, sessionFile: this.sessionFile })
  }

  /** omp 把会话文件挪到续档（contested/replaced/open-elsewhere）后，线程绑定跟着换到新文件与新会话 id。 */
  emitSessionMoved(input: { readonly sessionId: string; readonly from: string; readonly to: string }): void {
    this.sessionIdValue = input.sessionId
    this.sessionFileValue = input.to
    this.emit({ type: 'sessionMoved', sessionId: input.sessionId, from: input.from, to: input.to })
  }

  async rename(title: string): Promise<void> {
    this.assertLive()
    if (!(await this.o.setSessionName(title))) {
      throw new AppError(SystemErrorCode.invalidParams, '会话名不能为空')
    }
  }

  /**
   * omp 丢掉了一句用户输入（omp 知识 #8）。它只交回原文：账本 / 待认领里对得上的那一项一并摘掉并报 `dropped`，
   * 否则那一项留在队列里像是还会送达，提交行也收不了口（审查 R-20-1）。
   */
  emitPromptDropped(text: string): void {
    const match = (entry: QueueEntry): boolean => entry.text === text || entry.wireText === text
    const c = this.consumed.findIndex(match)
    if (c >= 0) {
      this.settleQueued(this.consumed.splice(c, 1)[0]!, 'dropped')
    } else {
      const l = this.ledger.findIndex(match)
      if (l >= 0) {
        this.settleQueued(this.ledger.splice(l, 1)[0]!, 'dropped')
        this.emitQueue()
      }
    }
    this.emit({ type: 'promptDropped', text })
  }

  timelineReset(agentId: string): void {
    if (agentId === 'main') this.liveState = EMPTY_THREAD_STATE
    this.emit({ type: 'timelineReset', agentId })
  }

  finishTurn(): void {
    if (!this.o.projector.isTurnOpen && (this.stateValue === 'idle' || this.goalRun === 'held')) return
    let outcome: TurnOutcome
    try {
      outcome = outcomeOf(this.o.lastAssistant())
    } catch (error) {
      this.o.logger.warn('turn outcome unavailable', { event: 'turn.outcome_unavailable', error: describeError(error) })
      outcome = { outcome: 'completed', message: null }
    }
    this.settleTurn(
      outcome.outcome,
      outcome.message,
      outcome.message === null ? null : { code: EngineErrorCode.upstream, message: outcome.message },
    )
  }

  emitUsageFrom(message: Parameters<typeof usageOf>[0]): void {
    const sample = usageOf(message, this.o.now())
    if (sample !== null) this.emit({ type: 'usage', usage: sample })
  }

  reportContextUsage(): void {
    this.emit({ type: 'contextUsage', usage: this.o.contextUsage() })
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.o.side.cancel(null)
    this.disposed = true
    for (const subscription of this.subscriptions) subscription.dispose()
    this.o.broker.cancelAll()
    await this.o.side.close()
    try {
      await this.o.disposeSession()
    } catch (error) {
      this.o.logger.warn('omp session dispose failed', { event: 'session.dispose_failed', error })
    }
    this.events.dispose()
  }

  private assertLive(): void {
    if (this.disposed) throw new AppError(SystemErrorCode.cancelled, '会话已关闭')
  }
}

const ASK_TOOL = 'ask'

function withToolCall(card: TranscriptInteraction, toolCallId: string | undefined): TranscriptInteraction {
  return toolCallId === undefined ? card : { ...card, toolCallId }
}

function mergeLivePage(page: TranscriptPage, live: ThreadState, beforeTurnId: string | null): TranscriptPage {
  const snapshot = snapshotOf(live)
  const openTurn = snapshot.items.findLast(
    (item): item is Extract<(typeof snapshot.items)[number], { kind: 'turn' }> =>
      item.kind === 'turn' && item.state === 'running',
  )
  if (openTurn === undefined) return page
  const before = beforeTurnId === null ? Number.POSITIVE_INFINITY : Number(beforeTurnId.slice(1))
  if (openTurn.ordinal >= before) return page
  const items: TranscriptItem[] = []
  let replaced = false
  for (const item of page.items) {
    if (item.kind === 'turn' && item.turnId === openTurn.turnId) {
      items.push(openTurn)
      replaced = true
      continue
    }
    items.push(item)
  }
  if (!replaced) {
    items.push(openTurn)
    items.sort((a, b) => {
      if (a.kind !== 'turn' || b.kind !== 'turn') return 0
      return a.ordinal - b.ordinal
    })
  }
  return {
    ...page,
    items,
    tasks: mergeById(page.tasks, snapshot.tasks, (task) => task.taskId),
    interactions: mergeById(page.interactions, snapshot.interactions, (entry) => entry.interactionId),
    attachments: mergeById(page.attachments, snapshot.attachments, (entry) => entry.attachmentId),
    todos: mergeById(page.todos, snapshot.todos, (entry) => entry.todoId),
    prompts: mergeById(page.prompts, snapshot.prompts, (entry) => entry.promptId),
  }
}

function mergeById<T>(base: readonly T[], live: readonly T[], key: (value: T) => string): readonly T[] {
  if (live.length === 0) return base
  const liveById = new Map(live.map((value) => [key(value), value]))
  const merged = base.map((value) => liveById.get(key(value)) ?? value)
  for (const value of live) if (!base.some((held) => key(held) === key(value))) merged.push(value)
  return merged
}
