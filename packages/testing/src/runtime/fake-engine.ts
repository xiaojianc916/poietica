import {
  AppError,
  type Clock,
  createId,
  Emitter,
  SystemErrorCode,
  systemClock,
  toDisposable,
} from '@poietica/foundation'
import {
  type AgentEngine,
  type ApiKeyEntry,
  type Capabilities,
  type ContextUsage,
  type Controls,
  type CustomProviderDef,
  EngineErrorCode,
  type EngineInfo,
  type EngineSession,
  type EngineSessionEvent,
  type EngineToolSpec,
  type Interaction,
  type InteractionAnswer,
  interactionCardOf,
  type MarketplaceEntry,
  type McpCatalogEntry,
  type McpServerInfo,
  type McpStatus,
  type ModelInfo,
  type ModelRef,
  type OpenSessionSpec,
  type PluginInfo,
  type PluginMarketplaceInfo,
  type Posture,
  type ProviderInfo,
  type QueueSnapshot,
  type SessionState,
  type SettingDescriptor,
  type SideTopic,
  type SideTurn,
  type SkillInfo,
  type SlashCommand,
  type SubmitInput,
  type TurnContextBlock,
  type UsageSample,
} from '@poietica/runtime/contract'
import {
  type AgentEvent,
  EMPTY_THREAD_STATE,
  frameId,
  type OmpToolInputOf,
  reduceAll,
  snapshotOf,
  stepId,
  type TranscriptPage,
  turnId,
} from '@poietica/runtime/model'
import type { z } from 'zod'
import { defaultScript, type ScenarioScript, type ScenarioStep } from './scenario'

type CapabilitiesValue = z.infer<typeof Capabilities>
type ProviderInfoValue = z.infer<typeof ProviderInfo>
type ModelInfoValue = z.infer<typeof ModelInfo>
type SettingDescriptorValue = z.infer<typeof SettingDescriptor>
type SkillInfoValue = z.infer<typeof SkillInfo>
type McpServerInfoValue = z.infer<typeof McpServerInfo>
type McpStatusValue = z.infer<typeof McpStatus>
type McpCatalogEntryValue = z.infer<typeof McpCatalogEntry>
type PluginInfoValue = z.infer<typeof PluginInfo>
type PluginMarketplaceInfoValue = z.infer<typeof PluginMarketplaceInfo>
type MarketplaceEntryValue = z.infer<typeof MarketplaceEntry>

export interface FakeEngineOptions {
  readonly script?: ScenarioScript
  readonly clock?: Clock
  readonly thinkingLevels?: readonly string[]
  readonly posture?: Posture
  readonly contextUsage?: ContextUsage | null
  readonly autoTitle?: (text: string) => string | null | undefined
  readonly mcpCatalog?: readonly z.infer<typeof McpCatalogEntry>[]
  readonly plugins?: readonly z.infer<typeof PluginInfo>[]
  readonly marketplace?: readonly z.infer<typeof MarketplaceEntry>[]
  readonly discoveredPlugins?: readonly z.infer<typeof MarketplaceEntry>[]
  readonly marketplaces?: readonly z.infer<typeof PluginMarketplaceInfo>[]
  readonly storedApiKeys?: readonly ApiKeyEntry[]
  /** 让指定控制命令像真实 Worker 那样拒绝执行，用来验证 Core 不在失败后提交状态。 */
  readonly refusedControls?: readonly ('setPosture' | 'setThinking' | 'respond' | 'withdraw')[]
}

export interface FakeToolCall {
  readonly sessionKey: string
  readonly name: string
  readonly params: unknown
  readonly result: string
}

export interface FakePrompt {
  readonly sessionKey: string
  readonly text: string
  readonly deliverAs: SubmitInput['deliverAs']
  readonly context: readonly TurnContextBlock[]
}

export interface FakeEngine extends AgentEngine {
  readonly opened: readonly OpenSessionSpec[]
  readonly toolCalls: readonly FakeToolCall[]
  readonly prompts: readonly FakePrompt[]
  readonly pythonInterpreterCalls: readonly (string | null)[]
  readonly sessionNames: ReadonlyMap<string, string>
  readonly draftAliasOf: (model: ModelRef | null) => string | null
  readonly apiKeys: ReadonlyMap<string, string>
  readonly injectedSecrets: ReadonlyMap<string, string>
  toolSpecs(): ReadonlyMap<string, EngineToolSpec>
}

const APPROVAL_TIER: Record<EngineToolSpec['approval'], number> = { read: 0, write: 1, exec: 2 }
const POSTURE_MAX: Record<Posture, number> = { ask: 0, 'auto-edit': 1, 'full-access': 2 }

function needsApproval(posture: Posture, approval: EngineToolSpec['approval']): boolean {
  return APPROVAL_TIER[approval] > POSTURE_MAX[posture]
}

type SessionLedger = Map<string, AgentEvent[]>

type SideLedger = Map<string, SideTopic[]>

export const SIDE_TURN_INDEX = -1

interface SideRun {
  readonly topicId: string
  readonly turn: number
  cancelled: boolean
}

function newestFirst(topics: readonly SideTopic[]): SideTopic[] {
  return [...topics].sort(
    (a, b) => (b.turns[0]?.createdAt ?? 0) - (a.turns[0]?.createdAt ?? 0) || a.id.localeCompare(b.id),
  )
}

function pageOfEvents(events: readonly AgentEvent[], agentId: string, beforeTurnId: string | null): TranscriptPage {
  if (agentId !== 'main') return snapshotOf(EMPTY_THREAD_STATE)
  const page = snapshotOf(reduceAll(EMPTY_THREAD_STATE, events))
  if (beforeTurnId === null) return page
  const limit = Number(beforeTurnId.slice(1))
  return { ...page, items: page.items.filter((item) => item.kind !== 'turn' || item.ordinal < limit) }
}

class FakeSession implements EngineSession {
  readonly sessionId = `fake-${createId()}`
  readonly sessionFile: string
  private readonly listeners = new Set<(event: EngineSessionEvent) => void>()
  private readonly pending = new Map<string, (answer: InteractionAnswer) => void>()
  private readonly outstanding: Interaction[] = []
  private readonly granted = new Set<string>()
  private readonly ledger: {
    id: string
    text: string
    deliverAs: 'steer' | 'followUp'
    createdAt: number
    ref: string | undefined
  }[] = []
  private readonly modes: QueueSnapshot['modes'] = { steer: 'all', followUp: 'all' }
  private events: AgentEvent[]
  private current: SessionState = 'idle'
  private posture: Posture
  private model: ModelRef | null
  private thinking: string | null
  private planMode = false
  private goal: { objective: string; status: 'active' | 'paused' } | null = null
  private titleRequested = false
  private step = 0
  private turnCount = 0
  private disposed = false
  private side: SideRun | null = null

  constructor(
    private readonly o: {
      readonly spec: OpenSessionSpec
      readonly script: ScenarioScript
      readonly tools: ReadonlyMap<string, EngineToolSpec>
      readonly toolCalls: FakeToolCall[]
      readonly prompts: FakePrompt[]
      readonly clock: Clock
      readonly store: SessionLedger
      readonly sides: SideLedger
      readonly names: Map<string, string>
      readonly posture: Posture
      readonly contextUsage: () => ContextUsage | null
      readonly refusedControls: ReadonlySet<string>
      readonly autoTitle?: (text: string) => string | null | undefined
    },
  ) {
    this.sessionFile = o.spec.sessionFile ?? `fake-${createId()}.jsonl`
    this.events = [...(o.store.get(this.sessionFile) ?? [])]
    this.posture = o.spec.posture
    this.model = o.spec.model
    this.thinking = o.spec.thinking
    this.turnCount = this.events.filter((event) => event.type === 'run.started').length
    const topics = o.sides.get(this.sessionFile)
    if (topics !== undefined) {
      o.sides.set(
        this.sessionFile,
        topics.map((topic) =>
          topic.turns.some((turn) => turn.status === 'running')
            ? {
                ...topic,
                turns: topic.turns.map((turn) =>
                  turn.status === 'running' ? { ...turn, status: 'interrupted' as const } : turn,
                ),
              }
            : topic,
        ),
      )
    }
  }

  state(): SessionState {
    return this.current
  }

  isBusy(): boolean {
    return this.current !== 'idle' || this.side !== null
  }

  subscribe(listener: (event: EngineSessionEvent) => void): { dispose(): void } {
    this.listeners.add(listener)
    return toDisposable(() => this.listeners.delete(listener))
  }

  private emit(event: EngineSessionEvent): void {
    if (this.disposed) return
    for (const listener of [...this.listeners]) {
      try {
        listener(event)
      } catch {}
    }
  }

  /**
   * omp 自动总结出的标题（omp 知识 #17）：替身按端口语义发一条同样的 `sessionTitle` ——
   * 只在本会话**第一条真轮**触发一次，`spec.autoTitle === false` 不触发，生成失败就什么都不发。
   */
  private maybeAutoTitle(input: SubmitInput): void {
    if (this.titleRequested || this.o.spec.autoTitle === false) return
    this.titleRequested = true
    const title = this.o.autoTitle?.(input.text)
    if (title !== undefined && title !== null) {
      this.emit({ type: 'sessionTitle', title, source: 'auto', sessionFile: this.sessionFile })
    }
  }

  async rename(title: string): Promise<void> {
    const name = title.trim()
    if (name === '') throw new AppError(SystemErrorCode.invalidParams, '会话名不能为空')
    this.o.names.set(this.sessionFile, name)
    this.emit({ type: 'sessionTitle', title: name, source: 'user', sessionFile: this.sessionFile })
  }

  private setState(next: SessionState, error: { code: string; message: string } | null = null): void {
    if (this.current === next && error === null) return
    this.current = next
    this.emit({ type: 'state', state: next, error })
  }

  private push(events: readonly AgentEvent[]): void {
    if (events.length === 0) return
    this.events.push(...events)
    this.o.store.set(this.sessionFile, this.events)
    this.emit({ type: 'timeline', agentId: 'main', events })
  }

  private assertLive(): void {
    if (this.disposed) throw new AppError(SystemErrorCode.cancelled, '会话已关闭')
  }

  async submit(input: SubmitInput): Promise<void> {
    this.assertLive()
    this.o.prompts.push({
      sessionKey: this.o.spec.key,
      text: input.text,
      deliverAs: input.deliverAs,
      context: [...(input.context ?? [])],
    })
    if (this.current !== 'idle') {
      if (input.deliverAs === 'turn') throw new AppError(EngineErrorCode.busy, 'agent 正忙')
      this.ledger.push({
        id: createId(),
        text: input.text,
        deliverAs: input.deliverAs,
        createdAt: this.o.clock.now(),
        ref: input.ref,
      })
      this.emit({ type: 'queue', queue: this.queue() })
      return
    }
    if (input.deliverAs !== 'turn') {
    }
    this.turnCount++
    const ordinal = this.turnCount
    this.step = 0
    const turn = turnId(ordinal)
    const userStep = stepId(turn, 1)
    this.step = 1
    const startedAt = new Date(this.o.clock.now()).toISOString()
    this.push([
      {
        type: 'run.started',
        durability: 'committed',
        schema: 1,
        at: startedAt,
        runId: turn,
        run: {
          kind: 'turn',
          turnId: turn,
          ordinal,
          state: 'running',
          origin: { kind: 'user' },
          prompt: input.text,
        },
      },
      {
        type: 'step.started',
        durability: 'committed',
        schema: 1,
        at: startedAt,
        runId: turn,
        turnId: turn,
        step: { kind: 'step', stepId: userStep, turnId: turn, ordinal: 1, state: 'completed' },
      },
    ])
    this.maybeAutoTitle(input)
    this.setState('running')
    const steps = this.o.script(input, ordinal - 1)
    this.o.clock.setTimeout(() => {
      void this.run(steps, turn)
    }, 0)
  }

  private async run(steps: readonly ScenarioStep[], turn: string): Promise<void> {
    for (const step of steps) {
      if (this.disposed) return
      if (step.kind === 'fail') {
        this.push([
          {
            type: 'run.completed',
            durability: 'committed',
            schema: 1,
            at: new Date(this.o.clock.now()).toISOString(),
            runId: turn,
            outcome: 'failed',
            error: step.message,
          },
        ])
        this.setState('idle', { code: step.code, message: step.message })
        return
      }
      const events = await this.apply(step, turn)
      this.push(events)
    }
    if (this.disposed) return
    this.push([
      {
        type: 'run.completed',
        durability: 'committed',
        schema: 1,
        at: new Date(this.o.clock.now()).toISOString(),
        runId: turn,
        outcome: 'completed',
      },
    ])
    this.setState('idle')
    this.reportContextUsage()
  }

  private async apply(step: ScenarioStep, turn: string): Promise<AgentEvent[]> {
    switch (step.kind) {
      case 'text':
      case 'thinking': {
        if (this.step <= 1) this.step = 2
        const at = stepId(turn, this.step)
        const frame = frameId(at, 1)
        const now = new Date(this.o.clock.now()).toISOString()
        const out: AgentEvent[] = [
          {
            type: 'step.started',
            durability: 'committed',
            schema: 1,
            at: now,
            runId: turn,
            turnId: turn,
            step: { kind: 'step', stepId: at, turnId: turn, ordinal: this.step, state: 'running' },
          },
          {
            type: 'item.started',
            durability: 'committed',
            schema: 1,
            at: now,
            runId: turn,
            turnId: turn,
            stepId: at,
            itemId: frame,
            frame:
              step.kind === 'text'
                ? { kind: 'text', frameId: frame, text: '', role: 'assistant' }
                : { kind: 'thinking', frameId: frame, text: '' },
          },
        ]
        const half = Math.ceil(step.text.length / 2)
        const head = step.text.slice(0, half)
        const tail = step.text.slice(half)
        out.push({
          type: 'item.delta',
          durability: 'ephemeral',
          schema: 1,
          at: now,
          turnId: turn,
          stepId: at,
          frameId: frame,
          channel: step.kind,
          offset: 0,
          text: head,
        })
        if (tail.length > 0) {
          out.push({
            type: 'item.delta',
            durability: 'ephemeral',
            schema: 1,
            at: now,
            turnId: turn,
            stepId: at,
            frameId: frame,
            channel: step.kind,
            offset: head.length,
            text: tail,
          })
        }
        out.push({
          type: 'item.completed',
          durability: 'committed',
          schema: 1,
          at: now,
          runId: turn,
          turnId: turn,
          stepId: at,
          itemId: frame,
          frame:
            step.kind === 'text'
              ? { kind: 'text', frameId: frame, text: step.text, role: 'assistant' }
              : { kind: 'thinking', frameId: frame, text: step.text },
        })
        return out
      }
      case 'tool':
        return await this.runTool(step.name, step.args, step.result, turn)
      case 'interaction': {
        const request = {
          ...step.interaction,
          id: createId(),
          createdAt: this.o.clock.now(),
          timeoutAt: null,
        } as Interaction
        this.outstanding.push(request)
        this.emit({ type: 'interactionRequested', interaction: request })
        this.setState('awaiting')
        const answer = await new Promise<InteractionAnswer>((resolve) => this.pending.set(request.id, resolve))
        this.pending.delete(request.id)
        this.outstanding.splice(this.outstanding.indexOf(request), 1)
        this.emit({ type: 'interactionResolved', interactionId: request.id })
        if (!this.disposed) this.setState('running')
        return [
          {
            type: 'interaction.resolved',
            durability: 'committed',
            schema: 1,
            at: new Date(this.o.clock.now()).toISOString(),
            itemId: request.id,
            interaction: interactionCardOf(request, { answer }),
          },
        ]
      }
      case 'usage': {
        const usage: UsageSample = { ...step.usage, at: this.o.clock.now() }
        this.emit({ type: 'usage', usage })
        this.emit({ type: 'contextUsage', usage: this.o.contextUsage() })
        return []
      }
      case 'fail':
        return []
    }
  }

  private async requestApproval(name: string, args: unknown): Promise<InteractionAnswer> {
    const request: Interaction = {
      id: createId(),
      kind: 'approval',
      tool: name,
      title: `允许使用工具：${name}`,
      detail: JSON.stringify(args ?? {}),
      allowSessionScope: true,
      createdAt: this.o.clock.now(),
      timeoutAt: null,
    }
    this.outstanding.push(request)
    this.emit({ type: 'interactionRequested', interaction: request })
    this.setState('awaiting')
    const answer = await new Promise<InteractionAnswer>((resolve) => this.pending.set(request.id, resolve))
    this.pending.delete(request.id)
    this.outstanding.splice(this.outstanding.indexOf(request), 1)
    this.emit({ type: 'interactionResolved', interactionId: request.id })
    if (!this.disposed) this.setState('running')
    return answer
  }

  private async runTool(name: string, args: unknown, fallback: string, turn: string): Promise<AgentEvent[]> {
    this.step++
    const at = stepId(turn, this.step)
    const frame = frameId(at, 1)
    const spec = this.o.tools.get(name)
    let text = fallback
    let isError = false
    let approved = true
    if (spec !== undefined && needsApproval(this.posture, spec.approval) && !this.granted.has(name)) {
      const answer = await this.requestApproval(name, args)
      approved = answer.kind === 'approval' && answer.decision === 'approve'
      if (approved && answer.kind === 'approval' && answer.scope === 'session') this.granted.add(name)
    }
    if (spec !== undefined && isBusyOrNot(approved)) {
      text = '用户拒绝'
      isError = true
    } else if (spec !== undefined) {
      const parsed = spec.parameters.safeParse(args)
      const params = parsed.success ? parsed.data : args
      const outcome = await spec.execute(params as never, {
        cwd: this.o.spec.cwd,
        signal: new AbortController().signal,
        sessionKey: this.o.spec.key,
      })
      text = outcome.text
      this.o.toolCalls.push({ sessionKey: this.o.spec.key, name, params, result: text })
    }
    const now = new Date(this.o.clock.now()).toISOString()
    return [
      {
        type: 'step.started',
        durability: 'committed',
        schema: 1,
        at: now,
        runId: turn,
        turnId: turn,
        step: { kind: 'step', stepId: at, turnId: turn, ordinal: this.step, state: 'running' },
      },
      {
        type: 'item.completed',
        durability: 'committed',
        schema: 1,
        at: now,
        runId: turn,
        turnId: turn,
        stepId: at,
        itemId: frame,
        frame: {
          kind: 'tool',
          frameId: frame,
          toolCallId: createId(),
          name,
          state: isError ? 'error' : 'done',
          input: args as OmpToolInputOf,
          output: text,
          ...(isError ? { error: text } : {}),
        },
      },
    ]
  }

  async cancel(): Promise<void> {
    this.assertLive()
    for (const [id, settle] of [...this.pending]) {
      settle({ kind: 'dismiss' })
      this.emit({ type: 'interactionResolved', interactionId: id })
      this.pending.delete(id)
    }
    this.outstanding.length = 0
    if (this.current !== 'idle') this.setState('idle')
  }

  queue(): QueueSnapshot {
    return {
      items: this.ledger.map((e) => ({
        id: e.id,
        text: e.text,
        deliverAs: e.deliverAs,
        createdAt: e.createdAt,
        ...(e.ref === undefined ? {} : { ref: e.ref }),
      })),
      modes: { ...this.modes },
    }
  }

  async withdraw(queueItemId: string): Promise<QueueSnapshot> {
    this.refuseControl('withdraw')
    const at = this.ledger.findIndex((e) => e.id === queueItemId)
    if (at < 0) throw new AppError(SystemErrorCode.notFound, '队列里没有这一项')
    const [entry] = this.ledger.splice(at, 1)
    this.emit({ type: 'queue', queue: this.queue() })
    if (entry?.ref !== undefined) this.emit({ type: 'queueSettled', ref: entry.ref, outcome: 'withdrawn' })
    return this.queue()
  }

  async moveQueued(queueItemId: string, deliverAs: 'steer' | 'followUp'): Promise<void> {
    const at = this.ledger.findIndex((e) => e.id === queueItemId)
    if (at < 0) throw new AppError(SystemErrorCode.notFound, '队列里没有这一项')
    const [entry] = this.ledger.splice(at, 1)
    if (entry === undefined) throw new AppError(SystemErrorCode.notFound, '队列里没有这一项')
    this.ledger.push({ ...entry, id: createId(), deliverAs })
    this.emit({ type: 'queue', queue: this.queue() })
  }

  async setQueueModes(modes: Partial<QueueSnapshot['modes']>): Promise<QueueSnapshot> {
    Object.assign(this.modes, modes)
    this.emit({ type: 'queue', queue: this.queue() })
    return this.queue()
  }

  controls(): Controls {
    return {
      model: {
        current: this.model,
        choices:
          this.model === null
            ? []
            : [{ ref: this.model, label: `${this.model.provider}/${this.model.id}`, reasoning: true, images: true }],
      },
      thinking: {
        current: this.thinking,
        choices: this.thinking === null ? [] : [{ id: this.thinking, label: this.thinking }],
      },
      posture: this.posture,
      planMode: this.planMode,
      goal: this.goal?.objective ?? null,
      goalSnapshot:
        this.goal === null
          ? null
          : {
              objective: this.goal.objective,
              completionCriterion: null,
              status: this.goal.status,
              turnsUsed: 0,
              tokensUsed: 0,
              wallClockMs: 0,
            },
      available: { plan: true, goal: true },
      context: null,
    }
  }

  private controlsChanged(): void {
    this.emit({ type: 'controls', controls: this.controls() })
  }

  private reportContextUsage(): void {
    this.emit({ type: 'contextUsage', usage: this.o.contextUsage() })
  }

  async setModel(model: ModelRef): Promise<void> {
    this.assertLive()
    this.model = model
    this.controlsChanged()
  }

  async setThinking(level: string): Promise<Controls> {
    this.assertLive()
    this.refuseControl('setThinking')
    this.thinking = level
    this.controlsChanged()
    return this.controls()
  }

  async setPosture(posture: Posture): Promise<Controls> {
    this.assertLive()
    this.refuseControl('setPosture')
    this.posture = posture
    this.controlsChanged()
    return this.controls()
  }

  private refuseControl(method: string): void {
    if (this.o.refusedControls.has(method)) {
      throw new AppError(SystemErrorCode.internal, `替身拒绝执行 ${method}`)
    }
  }

  async setPlanMode(enabled: boolean): Promise<void> {
    this.assertLive()
    this.planMode = enabled
    this.controlsChanged()
  }

  async setGoal(goal: string | null): Promise<void> {
    this.assertLive()
    if (goal === null) {
      this.goal = null
    } else if (this.goal === null) {
      this.goal = { objective: goal, status: 'active' }
    } else {
      this.goal = { objective: goal, status: this.goal.status }
    }
    this.controlsChanged()
  }

  async pauseGoal(): Promise<void> {
    this.assertLive()
    if (this.goal === null) throw new AppError(SystemErrorCode.notFound, '这条对话没有进行中的目标')
    if (this.goal.status === 'paused') return
    this.goal = { objective: this.goal.objective, status: 'paused' }
    this.controlsChanged()
  }

  async resumeGoal(): Promise<void> {
    this.assertLive()
    if (this.goal === null) throw new AppError(SystemErrorCode.notFound, '这条对话没有已暂停的目标')
    if (this.goal.status === 'active') return
    this.goal = { objective: this.goal.objective, status: 'active' }
    this.controlsChanged()
  }

  async commands(): Promise<readonly SlashCommand[]> {
    this.assertLive()
    return FAKE_COMMANDS
  }

  async runCommand(text: string): Promise<void> {
    this.assertLive()
    if (this.current !== 'idle') throw new AppError(EngineErrorCode.busy, 'agent 正忙')
    const [name = '', verb = ''] = text.trim().slice(1).split(/\s+/)
    const blocked = name === 'session' && verb === 'delete'
    const command = blocked ? undefined : FAKE_COMMANDS.find((candidate) => candidate.name === name)
    if (command === undefined) throw new AppError(EngineErrorCode.commandUnknown, `没有这条命令：/${name}`)
    if (command.name === 'retry') {
      await this.submit({ text, images: [], files: [], skills: [], deliverAs: 'turn' })
      return
    }
    this.setState('running')
    this.emit({ type: 'commandOutput', text: `${command.name}: ok`, tone: 'success' })
    this.emit({ type: 'timelineReset', agentId: 'main' })
    this.emit({ type: 'contextUsage', usage: this.o.contextUsage() })
    this.setState('idle')
  }

  interactions(): readonly Interaction[] {
    return [...this.outstanding]
  }

  async respond(interactionId: string, answer: InteractionAnswer): Promise<readonly Interaction[]> {
    this.assertLive()
    this.refuseControl('respond')
    const settle = this.pending.get(interactionId)
    if (settle === undefined) {
      throw new AppError(EngineErrorCode.interactionExpired, '该请求已失效')
    }
    settle(answer)
    return this.interactions()
  }

  async page(agentId: string, beforeTurnId: string | null): Promise<TranscriptPage> {
    return pageOfEvents(this.events, agentId, beforeTurnId)
  }

  async cancelSubagent(_agentId: string): Promise<boolean> {
    this.assertLive()
    return false
  }

  async steerSubagent(agentId: string, text: string): Promise<void> {
    this.assertLive()
    if (text.trim() === '') throw new AppError(SystemErrorCode.invalidParams, '引导的话不能为空')
    throw new AppError(EngineErrorCode.subagentNotRunning, `这个子代理已经结束了：${agentId}`)
  }

  async cancelBackgroundTask(_taskId: string): Promise<boolean> {
    this.assertLive()
    return false
  }

  private sideTopicsOf(): SideTopic[] {
    return this.o.sides.get(this.sessionFile) ?? []
  }

  private writeSideTopic(topic: SideTopic): void {
    const others = this.sideTopicsOf().filter((held) => held.id !== topic.id)
    this.o.sides.set(this.sessionFile, [...others, topic])
  }

  private patchSideTurn(run: SideRun, patch: Partial<SideTurn>): SideTopic | null {
    const topic = this.sideTopicsOf().find((held) => held.id === run.topicId)
    const turn = topic?.turns[run.turn]
    if (topic === undefined || turn === undefined) return null
    const next: SideTopic = {
      ...topic,
      turns: topic.turns.map((held, index) => (index === run.turn ? { ...turn, ...patch } : held)),
    }
    this.writeSideTopic(next)
    return next
  }

  async askSide(question: string, topicId: string | null): Promise<SideTopic> {
    this.assertLive()
    const text = question.trim()
    if (text === '') throw new AppError(SystemErrorCode.invalidParams, '侧边提问不能为空')
    if (this.side !== null) throw new AppError(EngineErrorCode.sideBusy, '上一个侧边提问还没答完')
    const previous = topicId === null ? undefined : this.sideTopicsOf().find((topic) => topic.id === topicId)
    if (topicId !== null && previous === undefined) {
      throw new AppError(EngineErrorCode.sideTopicUnknown, `找不到这个侧边话题：${topicId}`)
    }
    const now = this.o.clock.now()
    const turn: SideTurn = {
      question: text,
      answer: '',
      status: 'running',
      createdAt: now,
      updatedAt: now,
      error: null,
    }
    const topic: SideTopic =
      previous === undefined
        ? {
            id: `side-${createId()}`,
            leafId: this.events.length === 0 ? null : `leaf-${this.turnCount}`,
            turns: [turn],
          }
        : { ...previous, turns: [...previous.turns, turn] }
    this.writeSideTopic(topic)
    const run: SideRun = { topicId: topic.id, turn: topic.turns.length - 1, cancelled: false }
    this.side = run
    this.emit({ type: 'sideTopic', topic })
    const steps = this.o.script({ text, images: [], files: [], skills: [], deliverAs: 'turn' }, SIDE_TURN_INDEX)
    this.o.clock.setTimeout(() => {
      void this.answerSide(run, steps).catch(() => undefined)
    }, 0)
    return topic
  }

  private async answerSide(run: SideRun, steps: readonly ScenarioStep[]): Promise<void> {
    let answer = ''
    for (const step of steps) {
      if (run.cancelled || this.disposed) return
      if (step.kind === 'fail') {
        this.finishSide(run, { status: 'error', error: step.message })
        return
      }
      if (step.kind !== 'text') continue
      const offset = answer.length
      answer += step.text
      this.patchSideTurn(run, { answer, updatedAt: this.o.clock.now() })
      this.emit({ type: 'sideDelta', topicId: run.topicId, turn: run.turn, offset, delta: step.text })
      await new Promise<void>((resolve) => {
        this.o.clock.setTimeout(resolve, 0)
      })
    }
    if (run.cancelled || this.disposed) return
    this.finishSide(run, { status: 'complete' })
  }

  private finishSide(run: SideRun, patch: Partial<SideTurn>): void {
    if (this.side !== run) return
    this.side = null
    const topic = this.patchSideTurn(run, { ...patch, updatedAt: this.o.clock.now() })
    if (topic !== null) this.emit({ type: 'sideTopic', topic })
  }

  async cancelSide(topicId: string | null): Promise<boolean> {
    const run = this.side
    if (run === null || (topicId !== null && run.topicId !== topicId)) return false
    run.cancelled = true
    this.finishSide(run, { status: 'cancelled' })
    return true
  }

  async sideTopics(): Promise<readonly SideTopic[]> {
    this.assertLive()
    return newestFirst(this.sideTopicsOf())
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.cancelSide(null)
    this.disposed = true
    for (const [, settle] of this.pending) settle({ kind: 'dismiss' })
    this.pending.clear()
    this.outstanding.length = 0
  }
}

const FAKE_THINKING_LEVELS: readonly string[] = Object.freeze(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

const FAKE_ROLES: readonly { role: string; name: string; section: 'chat' | 'kind' }[] = Object.freeze([
  { role: 'default', name: 'Default', section: 'chat' },
  { role: 'smol', name: 'Fast', section: 'chat' },
  { role: 'tiny', name: 'Tiny', section: 'chat' },
  { role: 'image', name: 'Image generation', section: 'kind' },
])

const FAKE_COMMANDS: readonly SlashCommand[] = Object.freeze([
  {
    name: 'compact',
    aliases: [],
    description: 'Compact the conversation',
    hint: '[focus]',
    source: 'builtin',
    subcommands: [],
  },
  {
    name: 'retry',
    aliases: [],
    description: 'Retry the last failed agent turn',
    hint: null,
    source: 'builtin',
    subcommands: [],
  },
  {
    name: 'session',
    aliases: [],
    description: 'Show or configure the current session',
    hint: null,
    source: 'builtin',
    subcommands: [],
  },
])

function isBusyOrNot(approved: boolean): boolean {
  return !approved
}

export function createFakeEngine(opts: FakeEngineOptions = {}): FakeEngine {
  const clock = opts.clock ?? systemClock
  const script = opts.script ?? defaultScript
  const tools = new Map<string, EngineToolSpec>()
  const opened: OpenSessionSpec[] = []
  const toolCalls: FakeToolCall[] = []
  const prompts: FakePrompt[] = []
  const sessions = new Set<FakeSession>()
  const store: SessionLedger = new Map()
  const sides: SideLedger = new Map()
  const sessionNames = new Map<string, string>()
  let frozen = false
  const change = new Emitter<void>()
  let providers: ProviderInfoValue[] = []
  const signedIn = new Map<string, string>()
  let models: ModelInfoValue[] = []
  let settings: SettingDescriptorValue[] = []
  let skills: SkillInfoValue[] = []
  let mcpServers: McpServerInfoValue[] = []
  const mcpCatalog: McpCatalogEntryValue[] = [...(opts.mcpCatalog ?? [])]
  let plugins: PluginInfoValue[] = [...(opts.plugins ?? [])]
  const marketplaceEntries: MarketplaceEntryValue[] = [...(opts.marketplace ?? [])]
  let marketplaceRows: PluginMarketplaceInfoValue[] = [...(opts.marketplaces ?? [])]
  const discoveredEntries: MarketplaceEntryValue[] = [...(opts.discoveredPlugins ?? [])]
  let capabilities: CapabilitiesValue = { computerUse: false, browserControl: false }
  let defaultModelRef: ModelRef | null = null
  let defaultSuffix: string | null = null
  let defaultThinkingLevel: string | null = null
  const defaultsChange = new Emitter<void>()
  const roleSelectors = new Map<string, string>()
  let pythonInterpreter: string | null = null
  const pythonInterpreterCalls: (string | null)[] = []
  const apiKeys = new Map<string, string>()
  let storedApiKeys: ApiKeyEntry[] = [...(opts.storedApiKeys ?? [])]
  const injectedSecrets = new Map<string, string>()
  const setConfigured = (id: string, configured: boolean): void => {
    providers = providers.map((p) => (p.id === id ? { ...p, configured } : p))
  }

  const addTool = (spec: EngineToolSpec): { dispose(): void } => {
    if (tools.has(spec.name)) throw new AppError(SystemErrorCode.conflict, '工具重名')
    tools.set(spec.name, spec)
    return toDisposable(() => tools.delete(spec.name))
  }

  const engine: FakeEngine = {
    info: { name: 'omp', version: 'fake' } satisfies EngineInfo,
    browserRelay: () => null,
    opened,
    pythonInterpreterCalls,
    sessionNames,
    apiKeys,
    injectedSecrets,
    async commandCatalog(_cwd, options) {
      if (options?.history === true) return FAKE_COMMANDS
      return FAKE_COMMANDS.filter((command) => command.name !== 'compact' && command.name !== 'retry')
    },
    async draftControls(init) {
      const explicit = init?.model ?? null
      const current = explicit ?? defaultModelRef
      const suffix = explicit === null ? defaultSuffix : null
      const posture = init?.posture ?? 'auto-edit'
      return {
        model: {
          current: current ?? null,
          choices: models
            .filter((m) => m.enabled)
            .map((m) => ({
              ref: { provider: m.provider, id: m.id },
              label: m.name,
              reasoning: m.reasoning,
              images: m.vision,
            })),
        },
        thinking: {
          current: init?.thinking ?? suffix ?? defaultThinkingLevel,
          choices: (opts.thinkingLevels ?? []).map((level) => ({ id: level, label: level })),
        },
        posture,
        planMode: false,
        goal: null,
        available: { plan: true, goal: true },
        context: null,
      }
    },
    draftAliasOf: (m) => (m === null ? null : `${m.provider}/${m.id}`),
    toolCalls,
    prompts,
    toolSpecs: () => tools,
    registerTool(spec) {
      if (frozen) throw new AppError(EngineErrorCode.toolsFrozen, '工具注册已关闭')
      return addTool(spec)
    },
    registerDynamicTool(spec) {
      return addTool(spec)
    },
    freezeTools() {
      frozen = true
    },
    async openSession(spec) {
      if (!frozen) throw new AppError(EngineErrorCode.toolsFrozen, '工具注册尚未冻结')
      opened.push(spec)
      const session = new FakeSession({
        spec,
        script,
        tools: new Map(tools),
        toolCalls,
        prompts,
        clock,
        store,
        sides,
        names: sessionNames,
        posture: spec.posture ?? opts.posture ?? 'ask',
        contextUsage: () => opts.contextUsage ?? null,
        refusedControls: new Set(opts.refusedControls ?? []),
        ...(opts.autoTitle === undefined ? {} : { autoTitle: opts.autoTitle }),
      })
      sessions.add(session)
      const original = session.dispose.bind(session)
      let disposing: Promise<void> | undefined
      return Object.assign(session, {
        dispose(): Promise<void> {
          disposing ??= original().finally(() => {
            sessions.delete(session)
          })
          return disposing
        },
      })
    },
    sessionFiles: {
      async exists(file) {
        return store.has(file)
      },
      async readPage(file, agentId, beforeTurnId) {
        const events = store.get(file)
        if (events === undefined) throw new AppError(EngineErrorCode.sessionFileMissing, `会话文件不存在：${file}`)
        return pageOfEvents(events, agentId, beforeTurnId)
      },
      async sideTopics(file) {
        return newestFirst(sides.get(file) ?? [])
      },
      async fork(file, keepTurns, title) {
        const next = `${file}.fork-${createId()}`
        if (keepTurns !== undefined && (!Number.isInteger(keepTurns) || keepTurns < 0)) {
          throw new AppError(SystemErrorCode.invalidParams, `不能只留前 ${keepTurns} 轮`)
        }
        store.set(next, [...(store.get(file) ?? [])])
        const topics = sides.get(file)
        if (topics !== undefined) sides.set(next, [...topics])
        const name = title === undefined ? sessionNames.get(file) : title.trim()
        if (name !== undefined && name !== '') sessionNames.set(next, name)
        return { sessionId: createId(), sessionFile: next }
      },
      async rename(file, title) {
        if (!store.has(file)) throw new AppError(EngineErrorCode.sessionFileMissing, `会话文件不存在：${file}`)
        const name = title.trim()
        if (name === '') throw new AppError(SystemErrorCode.invalidParams, '会话名不能为空')
        sessionNames.set(file, name)
      },
      async delete(file) {
        store.delete(file)
        sides.delete(file)
      },
      async exportHtml(file, outFile) {
        store.set(outFile, [...(store.get(file) ?? [])])
      },
      async exportMarkdown() {
        return '# 会话\n'
      },
      async share(file) {
        if (!store.has(file)) throw new AppError(EngineErrorCode.sessionFileMissing, `会话文件不存在：${file}`)
        return { url: `https://share.example/${encodeURIComponent(file)}#test-key`, truncated: false }
      },
      async collectGarbage() {
        return { deletedFiles: 0, freedBytes: 0, errors: [] }
      },
    },
    models: {
      async providers() {
        return providers
      },
      async models() {
        return models
      },
      async setApiKey(id, key) {
        await engine.models.loadApiKeys([{ provider: id, key }])
      },
      async loadApiKeys(entries) {
        if (entries.length === 0) return
        for (const entry of entries) {
          apiKeys.set(entry.provider, entry.key)
          storedApiKeys = storedApiKeys.filter((stored) => stored.provider !== entry.provider)
          setConfigured(entry.provider, true)
        }
        change.fire()
      },
      async clearApiKey(id) {
        apiKeys.delete(id)
        storedApiKeys = storedApiKeys.filter((stored) => stored.provider !== id)
        setConfigured(id, false)
        change.fire()
      },
      async storedApiKeys() {
        return [...storedApiKeys]
      },
      async loginProviders() {
        return providers
          .filter((p) => !p.custom)
          .map((p) => ({
            id: p.id,
            name: p.name,
            provider: p.id,
            available: true,
            authenticated: signedIn.has(p.id),
            account: signedIn.get(p.id) ?? null,
            issuesApiKey: false,
          }))
      },
      async logout(providerId) {
        if (!signedIn.delete(providerId)) return
        providers = providers.map((p) => (p.id === providerId ? { ...p, configured: false } : p))
        change.fire()
      },
      async login(providerId, io) {
        if (!providers.some((p) => p.id === providerId && !p.custom)) {
          throw new AppError(SystemErrorCode.invalidParams, `不支持用账号登录：${providerId}`)
        }
        io.onAuth({ url: `https://login.example/${providerId}`, launchUrl: null, code: null, instructions: null })
        io.onProgress('等待授权')
        const code = await io.onPrompt({
          message: '授权码',
          placeholder: null,
          secret: false,
          allowEmpty: false,
          fallback: false,
        })
        if (io.signal.aborted) throw new AppError(SystemErrorCode.cancelled, '登录已取消')
        if (code === '') throw new AppError(SystemErrorCode.invalidParams, '没有填授权码')
        signedIn.set(providerId, 'fake@example.com')
        providers = providers.map((p) => (p.id === providerId ? { ...p, configured: true } : p))
        change.fire()
        return { kind: 'oauth' as const, email: 'fake@example.com', orgName: null }
      },
      async setModelEnabled(ref, enabled) {
        models = models.map((m) => (m.provider === ref.provider && m.id === ref.id ? { ...m, enabled } : m))
        change.fire()
      },
      async defaultModel() {
        return defaultModelRef
      },
      async defaultSelection() {
        return { model: defaultModelRef, thinking: defaultModelRef === null ? null : defaultSuffix }
      },
      async setDefaultModel(ref, thinking) {
        if (typeof thinking === 'string' && !FAKE_THINKING_LEVELS.includes(thinking)) {
          throw new AppError(SystemErrorCode.invalidParams, `unknown thinking level: ${thinking}`)
        }
        defaultModelRef = ref
        if (thinking !== undefined) defaultSuffix = thinking
        defaultsChange.fire()
      },
      async defaultThinking() {
        return defaultThinkingLevel
      },
      async setDefaultThinking(level) {
        defaultThinkingLevel = level
        defaultsChange.fire()
      },
      async modelRoles() {
        const candidates = models
          .filter((m) => m.enabled)
          .map((m) => ({ selector: `${m.provider}/${m.id}`, label: m.name }))
        return FAKE_ROLES.map(({ role, name, section }) => ({
          role,
          name,
          description: null,
          section,
          selector: roleSelectors.get(role) ?? null,
          candidates,
          fallback: { kind: 'auto' as const, model: candidates[0]?.label ?? null },
        }))
      },
      async setModelRole(role, selector) {
        if (!FAKE_ROLES.some((r) => r.role === role)) {
          throw new AppError(SystemErrorCode.invalidParams, `unknown model role: ${role}`)
        }
        if (selector === null || selector === '') roleSelectors.delete(role)
        else roleSelectors.set(role, selector)
        if (role === 'default') defaultsChange.fire()
        else change.fire()
      },
      async upsertCustomProvider(def: CustomProviderDef) {
        providers = [
          ...providers.filter((p) => p.id !== def.id),
          {
            id: def.id,
            name: def.name,
            configured: true,
            custom: true,
            authKind: 'api_key',
            docsUrl: null,
            api: def.api,
            baseUrl: def.baseUrl,
          },
        ]
        change.fire()
      },
      async removeCustomProvider(id) {
        providers = providers.filter((p) => p.id !== id)
        change.fire()
      },
      onDidChange: change.event,
      onDidChangeDefaults: defaultsChange.event,
    },
    settings: {
      groupOrder: [],
      async catalog() {
        return settings
      },
      async set(path, value) {
        if (settings.find((s) => s.path === path)?.secret === true) {
          throw new AppError(SystemErrorCode.invalidParams, `凭据类设置不能写进配置文件：${path}`)
        }
        settings = settings.map((s) => (s.path === path ? { ...s, value } : s))
        change.fire()
      },
      async injectSecret(path, value) {
        if (value === null) injectedSecrets.delete(path)
        else injectedSecrets.set(path, value)
        settings = settings.map((s) => (s.path === path ? { ...s, hasValue: value !== null } : s))
        change.fire()
      },
      async reset(path) {
        settings = settings.map((s) => (s.path === path ? { ...s, value: s.defaultValue } : s))
        change.fire()
      },
      async capabilities() {
        return capabilities
      },
      async setCapability(name, enabled) {
        capabilities = { ...capabilities, [name]: enabled }
        change.fire()
      },
      async getPythonInterpreter() {
        return pythonInterpreter
      },
      async setPythonInterpreter(exePath) {
        pythonInterpreter = exePath
        pythonInterpreterCalls.push(exePath)
        change.fire()
      },
      onDidChange: (listener) => change.event(() => listener({ paths: [] })),
    },
    skills: {
      async list() {
        return skills
      },
      async setEnabled(id, enabled) {
        skills = skills.map((s) => (s.id === id ? { ...s, enabled } : s))
      },
      async installFromDirectory(dir) {
        const skill: SkillInfoValue = { id: dir, name: dir, description: '', source: 'user', enabled: true, path: dir }
        skills = [...skills, skill]
        return skill
      },
      async installFromZip(zipFile) {
        return engine.skills.installFromDirectory(zipFile)
      },
      async forget(id) {
        skills = skills.filter((s) => s.id !== id)
      },
      async read() {
        return { markdown: '' }
      },
    },
    mcp: {
      async list() {
        return mcpServers
      },
      async upsert(server) {
        mcpServers = [...mcpServers.filter((s) => s.name !== server.name), server]
      },
      async remove(name) {
        mcpServers = mcpServers.filter((s) => s.name !== name)
      },
      async status(): Promise<McpStatusValue[]> {
        return []
      },
      async catalog(query) {
        const needle = query.trim().toLowerCase()
        if (needle === '') return []
        return mcpCatalog.filter(
          (entry) => entry.title.toLowerCase().includes(needle) || entry.description.toLowerCase().includes(needle),
        )
      },
      onDidChangeStatus: () => toDisposable(() => undefined),
    },
    plugins: {
      async list() {
        return plugins
      },
      async marketplace(query): Promise<MarketplaceEntryValue[]> {
        const needle = query === null ? null : query.trim().toLowerCase()
        return marketplaceEntries.filter((entry) => needle === null || entry.name.toLowerCase().includes(needle))
      },
      async marketplaces(): Promise<PluginMarketplaceInfoValue[]> {
        return marketplaceRows
      },
      async discover(refresh) {
        void refresh
        return discoveredEntries
      },
      async addMarketplace(source) {
        const row: PluginMarketplaceInfoValue = { name: source, sourceType: 'local', sourceUri: source, updatedAt: '' }
        marketplaceRows = [...marketplaceRows, row]
        return row
      },
      async refreshMarketplace(name) {
        const row = marketplaceRows.find((entry) => entry.name === name)
        if (row === undefined) throw new AppError(SystemErrorCode.notFound, `没有这个插件市场：${name}`)
        return row
      },
      async install(id) {
        const plugin: PluginInfoValue = {
          id,
          name: id,
          version: '0.0.0',
          description: '',
          enabled: true,
          source: 'market',
        }
        plugins = [...plugins, plugin]
        return plugin
      },
      async uninstall(id) {
        plugins = plugins.filter((p) => p.id !== id)
      },
      async setEnabled(id, enabled) {
        plugins = plugins.map((p) => (p.id === id ? { ...p, enabled } : p))
      },
    },
    async dispose() {
      await Promise.all([...sessions].map((session) => session.dispose()))
      sessions.clear()
      change.dispose()
      defaultsChange.dispose()
    },
  }
  return engine
}
