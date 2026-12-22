import { buildSkillPromptMessage, type Settings } from '@oh-my-pi/pi-coding-agent'
import type { LocalProtocolOptions } from '@oh-my-pi/pi-coding-agent/internal-urls/local-protocol'
import { RpcBtwController } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-btw'
import type { RpcGoalSession } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-goal'
import { computeSessionContextBreakdown } from '@oh-my-pi/pi-coding-agent/session/context-usage-runtime'
import type { TranscriptSessionContextOptions } from '@oh-my-pi/pi-coding-agent/session/session-context'
import {
  TASK_SUBAGENT_LIFECYCLE_CHANNEL,
  TASK_SUBAGENT_PROGRESS_CHANNEL,
} from '@oh-my-pi/pi-coding-agent/task/session-observer-registry'
import { AppError, type Logger, SystemErrorCode, systemClock } from '@poietica/foundation'
import {
  type ContextUsage,
  EngineErrorCode,
  type EngineSession,
  type EngineToolSpec,
  type OpenSessionSpec,
  type SessionGoalSnapshot,
  type SubmitInput,
} from '@poietica/runtime-protocol'
import { InteractionBroker } from '../interactions/broker'
import { planInteraction, planOutcomeOf } from '../interactions/plan'
import { createUiContext } from '../interactions/ui-context'
import { BackgroundJobLedger, jobIdOf } from '../projector/background-jobs'
import { compactionEndPayload, latestCompactionOf } from '../projector/compaction'
import { lastTurnOrdinal, type OmpMessage, projectHistoryPage } from '../projector/history'
import { LiveProjector } from '../projector/live'
import type { MediaRef } from '../projector/media'
import { retryEndOf, retryStartOf } from '../projector/retry'
import { canonicalModelRef, canonicalModels } from '../ports/model-helpers'
import { SubagentLedger } from '../projector/subagents'
import { TodoMirror } from '../projector/todos'
import type { SettingsScope } from '../settings-access'
import { type OmpUsageStatisticsLike, toContextUsage } from './context-usage'
import { describeError, EventFaults } from './event-faults'
import { captureBefore, changesOf, writePathsOf } from './file-changes'
import { createGoalHost, type GoalHost } from './goal-host'
import type { GoalCapableSession, PlanArtifactSession, PlanCapableSession } from './plan-goal'
import {
  applyGoal,
  applyPlanMode,
  availabilityOf,
  DEFAULT_PLAN_FILE,
  pauseGoalMode,
  resumeGoalMode,
  settlePlanProposal,
} from './plan-goal'
import type { PolicyGate } from './policy-gate'
import { applyPosture, delegateApprovalToHost, grantToolForSession } from './posture'
import {
  expandSkillMessage,
  imageContentsOf,
  isGoalContinuationMessage,
  isUserSkillMessage,
  type LoadedImage,
  loadImages,
  preparePrompt,
  queueChipOf,
  type SkillPromptMessage,
} from './prompt'
import { OmpSession } from './session'
import { SideQuestions } from './side-questions'
import { listSlashCommands, resolveSlashCommand, runBuiltinCommand } from './slash-commands'
import { userTextOf } from './subagent-channels'
import { createSubagentHost, type SubagentHost } from './subagent-host'

type BreakdownSession = Parameters<typeof computeSessionContextBreakdown>[0]

interface OmpAgentSessionLike {
  readonly sessionId: string
  readonly sessionFile: string | undefined
  readonly model?: { readonly provider: string; readonly id: string } | undefined
  readonly thinkingLevel?: string | undefined
  readonly settings: SettingsScope
  readonly messages: readonly OmpMessage[]
  buildTranscriptSessionContext?(options?: TranscriptSessionContextOptions): {
    readonly messages: readonly OmpMessage[]
  }
  readonly sessionManager: {
    getArtifactsDir(): string | null
    getSessionId(): string
    getCwd(): string
    getSessionName?(): string | undefined
    onSessionNameChanged?(cb: () => void): () => void
    readonly titleSource?: 'auto' | 'user' | undefined
    setSessionName?(name: string, source: 'auto' | 'user'): Promise<boolean>
    getUsageStatistics?(): OmpUsageStatisticsLike
  }
  readonly skills: readonly {
    readonly name: string
    readonly filePath?: string
    readonly baseDir?: string
  }[]
  subscribe(listener: (event: Record<string, unknown>) => void): () => void
  prompt(text: string, options?: Record<string, unknown>): Promise<boolean>
  promptCustomMessage(message: Record<string, unknown>, options?: Record<string, unknown>): Promise<boolean>
  steer(text: string, images?: readonly unknown[], options?: Record<string, unknown>): Promise<void>
  followUp(text: string, images?: readonly unknown[], options?: Record<string, unknown>): Promise<void>
  abort(options?: Record<string, unknown>): Promise<void>
  dispose(options?: Record<string, unknown>): Promise<void>
  setPromptDropped(handler: ((prompt: { readonly text: string }) => void) | undefined): void
  setThinkingLevel(level: unknown, persist?: boolean): void
  setSteeringMode(mode: 'all' | 'one-at-a-time', persist?: boolean): void
  setFollowUpMode(mode: 'all' | 'one-at-a-time', persist?: boolean): void
  getQueuedMessages(): { readonly steering: readonly string[]; readonly followUp: readonly string[] }
  removeQueuedMessage(text: string, queue: 'steering' | 'followUp'): boolean
  getContextUsage(): { readonly tokens?: number; readonly contextWindow?: number } | undefined
  getAvailableThinkingLevels?(): readonly string[]
  getAvailableModels?(): readonly {
    readonly provider: string
    readonly id: string
    readonly name?: string
    readonly reasoning?: boolean
    readonly input?: readonly string[]
  }[]
  setModel?(model: unknown, role?: string, options?: { readonly persist?: boolean }): Promise<unknown>
  getLastAssistantMessage(): { readonly stopReason?: string; readonly errorMessage?: string } | undefined
  getEnabledToolNames?(): string[]
  hasBuiltInTool?(name: string): boolean
  setActiveToolsByName?(toolNames: string[]): Promise<void>
  getPlanModeState?(): { enabled: boolean; planFilePath: string; workflow?: string } | undefined
  setPlanModeState?(
    state: { enabled: boolean; planFilePath: string; workflow?: string; reentry?: boolean } | undefined,
  ): void
  setPlanProposalHandler?(handler: ((title: string) => Promise<unknown>) | null): void
  setPlanReferencePath?(path: string): void
  getGoalModeState?(): { goal: { objective?: string; status?: string } } | undefined
  setGoalModeState?(state: unknown): void
  readonly goalRuntime?: {
    createGoal(input: { objective: string }): Promise<unknown>
    replaceGoal(input: { objective: string }): Promise<unknown>
    resumeGoal(): Promise<unknown>
    pauseGoal(): Promise<unknown>
    dropGoal(): Promise<unknown>
  }
  readonly isStreaming?: boolean
  waitForIdle?(): Promise<void>
  hasPendingAsyncWork?(): boolean
  settleAsyncWork?(): Promise<void>
  readonly hasAdmittedSubmission?: boolean
  readonly queuedMessageCount?: number
  subscribeCommandMetadataChanged?(listener: () => void): () => void
  sendPlanModeContext?(options?: { deliverAs?: 'steer' | 'followUp' | 'nextTurn' | 'aside' }): Promise<void>
  sendGoalModeContext?(options?: { deliverAs?: 'steer' | 'followUp' | 'nextTurn' | 'aside' }): Promise<void>
  getTodoPhases?(): unknown
  getAsyncJobSnapshot?(options?: { readonly recentLimit?: number }): unknown
  cancelAsyncJob?(id: string): boolean
}

const JOB_POLL_MS = 1000
const JOB_RECENT_LIMIT = 50

export interface WrapOmpSessionInput {
  readonly spec: OpenSessionSpec
  readonly settings: SettingsScope
  readonly agentSession: unknown
  readonly setToolUIContext: (ui: unknown, hasUI: boolean) => void
  readonly mcpManager: unknown
  readonly tools: ReadonlyMap<string, EngineToolSpec>
  readonly policyGate?: PolicyGate
  readonly logger: Logger
  readonly subagentBus: { on(channel: string, listener: (data: unknown) => void): () => void } | null
  readonly initializeExtensions: (session: unknown, ui: unknown) => Promise<void>
  readonly model: { provider: string; id: string } | null
  readonly thinking: string | null
  readonly modelCatalog: (ref: { readonly provider: string; readonly id: string }) => {
    readonly label: string
    readonly efforts: readonly string[]
    readonly defaultLevel: string | null
  } | null
  readonly loadImageFiles?: (
    images: readonly { readonly path: string; readonly mime: string }[],
  ) => Promise<readonly LoadedImage[]>
  readonly mediaRef: MediaRef
}

export async function wrapOmpSession(input: WrapOmpSessionInput): Promise<EngineSession> {
  const session = input.agentSession as OmpAgentSessionLike
  const broker = new InteractionBroker(
    () => systemClock.now(),
    (error) =>
      input.logger.warn('interaction listener threw', {
        event: 'interaction.listener.failed',
        sessionId: session.sessionId,
        error,
      }),
  )
  input.policyGate?.bindSession({
    sessionId: session.sessionId,
    ...(session.sessionFile === undefined ? {} : { sessionFile: session.sessionFile }),
  })
  input.policyGate?.bindApproval(async ({ tool, detail, rule, reason, risk, category }) => {
    const answer = await broker.ask({
      kind: 'approval',
      tool,
      title: `允许使用工具：${tool}`,
      detail,
      allowSessionScope: true,
      risk,
      rule,
      category,
      reason,
    })
    if (answer.kind !== 'approval') return { approved: false, session: false }
    return {
      approved: answer.decision === 'approve',
      session: answer.decision === 'approve' && answer.scope === 'session',
    }
  })
  const projector = new LiveProjector({ now: () => systemClock.now() })
  const sessionKey = input.spec.key
  const ledger = new SubagentLedger({ now: () => systemClock.now() })
  const todos = new TodoMirror(() => systemClock.now())
  const jobs = new BackgroundJobLedger()
  let subagents: SubagentHost | null = null
  /*
   * omp 知识 #19：屏幕上的经过 = omp 的**显示经过**（压缩只在原处留一格摘要，前文都在），
   * 不是 session.messages —— 那是模型上下文，压缩之后只剩「摘要 + 保留的尾巴」（审查 R-21-1）；
   * 分页与落座必须读同一份，否则落座的号比屏幕上的少，下一句话会盖掉已有的轮。
   * 开着一轮时让 omp 保留悬挂调用（正在跑的工具还没结果，剥掉屏幕上那一行就没了）；
   * 封了口的轮里的悬挂调用由历史投影自己剥。形状里没有这个方法（测试替身）才退回模型上下文。
   */
  const transcriptOf = (): readonly OmpMessage[] =>
    session.buildTranscriptSessionContext === undefined
      ? session.messages
      : session.buildTranscriptSessionContext({
          collapseCompactedHistory: false,
          keepInFlightToolCalls: projector.isTurnOpen,
        }).messages
  projector.seat(lastTurnOrdinal(transcriptOf()))
  const readContextUsage = (): ContextUsage | null => {
    let breakdown: Parameters<typeof toContextUsage>[1]
    try {
      breakdown = computeSessionContextBreakdown(session as unknown as BreakdownSession)
    } catch (cause) {
      input.logger.warn('context breakdown failed', { event: 'session.context_breakdown.failed', error: cause })
    }
    let stats: OmpUsageStatisticsLike | undefined
    try {
      stats = session.sessionManager.getUsageStatistics?.()
    } catch (cause) {
      input.logger.warn('session usage statistics failed', {
        event: 'session.usage_statistics.failed',
        error: cause,
      })
    }
    return toContextUsage(session.getContextUsage(), breakdown, stats)
  }

  const ui = createUiContext(broker, { grantTool: (tool) => grantToolForSession(input.settings, tool) })
  const planner = createPlanner({
    session,
    broker,
    root: input.settings,
    logger: input.logger,
    emitControls: () => ompSession.controlsChanged(),
  })
  const goal = createGoalHost({
    session: input.agentSession as RpcGoalSession,
    logger: input.logger,
    hooks: {
      reserveContinuation: () => ompSession.reserveGoalContinuation(),
      releaseContinuation: (error) => ompSession.releaseGoalContinuation(error),
      continuationDropped: () => ompSession.goalContinuationDropped(),
    },
  })
  /*
   * 侧边提问（omp 知识 #21）：控制器只在开问时才碰会话（model / runEphemeralTurn / sessionManager），所以测试里的
   * 结构替身也能照常建它。真身形状由 omp 的类型说了算，这里与 goal 那一条一样直接交 agentSession。
   */
  const side = new SideQuestions({
    createController: (output) =>
      new RpcBtwController(input.agentSession as ConstructorParameters<typeof RpcBtwController>[0], output),
    hasModel: () => session.model !== undefined && session.model !== null,
    emit: (event) => ompSession.emitSide(event),
    logger: input.logger,
  })
  const ompSession = new OmpSession(
    {
      spec: input.spec,
      side,
      logger: input.logger,
      broker,
      projector,
      loadImages: async (images) => await (input.loadImageFiles ?? loadImages)(images),
      mediaRef: input.mediaRef,
      promptWithImages: async (submit, images, skillMessage) =>
        await deliverPrompt(session, submit, skillMessage, images),
      steer: async (submit, deliverAs, skillMessage, images) => {
        const prepared = preparePrompt(submit, images === undefined ? {} : { loadedImages: images })
        if (skillMessage !== null) {
          await session.promptCustomMessage(skillMessage as unknown as Record<string, unknown>, {
            streamingBehavior: deliverAs,
            queueChipText: submit.text,
          })
          return { wireText: submit.text, chipText: submit.text }
        }
        if (deliverAs === 'steer') await session.steer(prepared.text, [...prepared.imageContents])
        else await session.followUp(prepared.text, [...prepared.imageContents])
        return { wireText: prepared.text, chipText: queueChipOf(prepared.text, prepared.imageContents.length) }
      },
      abort: async () => await session.abort(),
      disposeSession: async () => await session.dispose(),
      queueOf: () => session.getQueuedMessages(),
      removeQueued: (wireText, deliverAs) =>
        session.removeQueuedMessage(wireText, deliverAs === 'steer' ? 'steering' : 'followUp'),
      setQueueMode: (kind, value) => {
        if (kind === 'steer') session.setSteeringMode(value, false)
        else session.setFollowUpMode(value, false)
      },
      setApprovalMode: (posture) => {
        applyPosture(input.settings, posture)
        if (input.policyGate !== undefined) {
          input.policyGate.setPreset(posture)
          delegateApprovalToHost(input.settings)
        }
      },
      grantTool: (tool) => grantToolForSession(input.settings, tool),
      liveModel: () => {
        const current = session.model
        if (current === undefined || current === null) return null
        const canonical = canonicalModelRef(current, canonicalModels(session.getAvailableModels?.() ?? []))
        return { provider: current.provider, id: canonical.id }
      },
      liveThinking: () => session.thinkingLevel ?? null,
      lastAssistant: () => session.getLastAssistantMessage(),
      thinkingChoices: () => thinkingLevelsOf(session),
      modelChoices: () => modelsOf(session),
      modelLabel: (model) => input.modelCatalog(model)?.label ?? `${model.provider}/${model.id}`,
      thinkingFallback: (model) => (model === null ? [] : (input.modelCatalog(model)?.efforts ?? [])),
      defaultThinking: (model) => (model === null ? null : (input.modelCatalog(model)?.defaultLevel ?? null)),
      setModelOnSession: async (model) => {
        const target = canonicalModels(session.getAvailableModels?.() ?? []).find(
          (entry) => entry.provider === model.provider && entry.id === model.id,
        )
        if (target === undefined) {
          throw new AppError(EngineErrorCode.modelNotFound, `找不到所选模型：${model.provider}/${model.id}`)
        }
        if (session.setModel === undefined) {
          throw new AppError(SystemErrorCode.internal, '这条会话不支持切换模型')
        }
        await session.setModel(target, undefined, { persist: false })
      },
      setThinkingOnSession: (level) => session.setThinkingLevel(level, false),
      contextUsage: readContextUsage,
      skillMessage: async (submit, images) => {
        const imageContents = images === undefined ? preparePrompt(submit, {}).imageContents : imageContentsOf(images)
        return await expandSkillMessage(submit, imageContents, {
          availableSkills: session.skills.map((skill) => skill.name),
          skillMessage: (name, args) => skillPromptOf(session, name, args),
        })
      },
      applyPlanMode: (enabled) => planner.setPlanMode(enabled),
      applyGoal: async (objective) => {
        await applyGoal({ session: goalSessionOf(session), host: goal, root: input.settings, goal: objective })
      },
      pauseGoal: async () => {
        await pauseGoalMode({ session: goalSessionOf(session), host: goal })
      },
      resumeGoal: async () => {
        await resumeGoalMode({ session: goalSessionOf(session), host: goal, root: input.settings })
      },
      goalContinuationPending: () => goal.continuationPending(),
      stopGoalContinuation: () => goal.stopForHostAbort(),
      planAvailable: () => availabilityOf(input.settings).plan,
      goalAvailable: () => availabilityOf(input.settings).goal,
      livePlanMode: () => planner.isPlanModeOn(),
      liveGoal: () => goalOf(session),
      liveGoalSnapshot: () => goalSnapshotOf(session),
      page: async (agentId, beforeTurnId, { openTurnShown, throughTurnId }) => {
        if (agentId !== 'main') {
          return subagents === null ? projectHistoryPage([], null) : await subagents.page(agentId, beforeTurnId)
        }
        const page = projectHistoryPage(transcriptOf(), beforeTurnId, {
          ...(throughTurnId === undefined ? {} : { throughTurnId }),
          isTurnOpen: projector.isTurnOpen && !openTurnShown,
          openTurnAttachments: projector.openTurnAttachments,
          mediaRef: input.mediaRef,
        })
        const current = todos.current
        return {
          ...page,
          tasks: [...ledger.tasks, ...jobs.tasks],
          todos: current === null ? [] : [current],
        }
      },
      cancelSubagent: async (agentId) => (subagents === null ? false : await subagents.cancel(agentId)),
      steerSubagent: async (agentId, text) => {
        if (subagents === null) throw new AppError(EngineErrorCode.subagentNotRunning, '这个子代理已经结束了')
        await subagents.steer(agentId, text)
      },
      cancelBackgroundTask: async (taskId) => {
        const jobId = jobIdOf(taskId)
        if (jobId === null || session.cancelAsyncJob === undefined) return false
        const cancelled = session.cancelAsyncJob(jobId)
        refreshJobs()
        return cancelled
      },
      now: () => systemClock.now(),
      commands: async () => await listSlashCommands(session),
      resolveCommand: async (text) => await resolveSlashCommand(session, text),
      setSessionName: async (name) => (await session.sessionManager?.setSessionName?.(name, 'user')) ?? false,
      runBuiltinCommand: async (text, hooks) => await runBuiltinCommand(session, text, hooks),
      reseat: () => projector.seat(lastTurnOrdinal(transcriptOf())),
    },
    { sessionId: session.sessionId, sessionFile: session.sessionFile ?? '' },
  )
  void agentIdNote(sessionKey)
  // omp 知识 #8：必须接上 setPromptDropped —— 不接的话 omp 丢弃用户输入（例如压缩期间）时消息会凭空消失
  session.setPromptDropped((prompt) => ompSession.emitPromptDropped(prompt.text))
  interface PendingWrite {
    readonly turn: number
    readonly before: Promise<ReadonlyMap<string, string | null | undefined>>
  }
  const pendingWrites = new Map<string, PendingWrite>()
  const fileChanges: ToolFileChanges = {
    capture(toolCallId, toolName, args) {
      const paths = writePathsOf(toolName, args)
      if (paths.length === 0) return
      if (pendingWrites.has(toolCallId)) return
      const cwd = session.sessionManager.getCwd()
      pendingWrites.set(toolCallId, {
        turn: projector.turnOrdinal,
        before: captureBefore(cwd, paths).catch((error: unknown) => {
          input.logger.warn('file change capture failed', {
            event: 'tool.file_change.capture_failed',
            tool: toolName,
            error: describeError(error),
          })
          return new Map<string, string | null | undefined>()
        }),
      })
    },
    async settle(toolCallId, toolName, result) {
      const held = pendingWrites.get(toolCallId)
      pendingWrites.delete(toolCallId)
      if (held === undefined) return
      try {
        const changes = await changesOf(session.sessionManager.getCwd(), toolName, result, await held.before)
        for (const change of changes) ompSession.emitFileChanged({ turn: held.turn, ...change })
      } catch (error) {
        input.logger.warn('file change settle failed', {
          event: 'tool.file_change.settle_failed',
          tool: toolName,
          error: describeError(error),
        })
      }
    },
  }
  const pump: EventPump = {
    session: ompSession,
    projector,
    goal,
    faults: new EventFaults(input.logger, () => projector.turnOrdinal),
    latestCompaction: () => latestCompactionOf(transcriptOf()),
    logger: input.logger,
    streamsInput: (toolName) => input.tools.get(toolName)?.streamInput === true,
    fileChanges,
    afterEvent: (type) => {
      if (type === 'tool_execution_end' || type === 'todo_auto_clear' || type === 'agent_end') syncTodos()
      if (type === 'tool_execution_end' || type === 'message_end' || type === 'agent_end') refreshJobs()
    },
  }
  let closed = false
  const syncTodos = (): void => {
    if (closed || session.getTodoPhases === undefined) return
    try {
      ompSession.requestTimeline(todos.sync(session.getTodoPhases()))
    } catch (error) {
      input.logger.warn('todo sync failed', { event: 'session.todo_sync.failed', error: describeError(error) })
    }
  }
  let jobTimer: ReturnType<typeof setTimeout> | null = null
  const refreshJobs = (): void => {
    if (closed || session.getAsyncJobSnapshot === undefined) return
    try {
      const snapshot = session.getAsyncJobSnapshot({ recentLimit: JOB_RECENT_LIMIT })
      if (snapshot !== null && snapshot !== undefined) ompSession.requestTimeline(jobs.reconcile(snapshot))
    } catch (error) {
      input.logger.warn('background job sync failed', {
        event: 'session.background_jobs.sync_failed',
        error: describeError(error),
      })
    }
    if (jobTimer === null && jobs.hasRunning && !closed) {
      const timer = setTimeout(() => {
        jobTimer = null
        refreshJobs()
      }, JOB_POLL_MS)
      timer.unref?.()
      jobTimer = timer
    }
  }
  const subscriptions = [
    toSub(() => {
      closed = true
      if (jobTimer !== null) clearTimeout(jobTimer)
      jobTimer = null
      pendingWrites.clear()
    }),
    ompSession.attachBroker(),
    /* omp 知识 #17：回调**不带名字**（要自己读 getSessionName），订阅**没有回放** */
    toSub(
      session.sessionManager?.onSessionNameChanged?.(() => {
        const name = session.sessionManager?.getSessionName?.()
        if (typeof name === 'string' && name !== '') ompSession.emitSessionTitle(name, titleSourceOf(session))
      }) ?? (() => undefined),
    ),
    toSub(session.subscribe((event) => handleOmpEvent(event, pump))),
    toSub(session.subscribeCommandMetadataChanged?.(() => ompSession.commandsChanged()) ?? (() => undefined)),
  ]
  if (input.subagentBus !== null) {
    subscriptions.push(
      toSub(
        input.subagentBus.on(TASK_SUBAGENT_LIFECYCLE_CHANNEL, (data) => {
          ompSession.requestTimeline(ledger.lifecycle(data))
        }),
      ),
    )
    subscriptions.push(
      toSub(
        input.subagentBus.on(TASK_SUBAGENT_PROGRESS_CHANNEL, (data) => {
          ompSession.requestTimeline(ledger.progress(data))
        }),
      ),
    )
    const host = createSubagentHost({
      bus: input.subagentBus,
      now: () => systemClock.now(),
      logger: input.logger,
      emit: (agentId, ops) => ompSession.emitAgentTimeline(agentId, ops),
      artifactsDir: () => session.sessionManager?.getArtifactsDir() ?? null,
    })
    subagents = host
    subscriptions.push({
      dispose: () => {
        subagents = null
        host.dispose()
      },
    })
  }
  const policyGate = input.policyGate
  if (policyGate !== undefined) subscriptions.push(toSub(() => policyGate.dispose()))
  ompSession.attach(subscriptions)
  // omp 知识 #6：hasUI + setToolUIContext + initializeExtensions 三者缺一不可
  input.setToolUIContext(ui, true)
  await input.initializeExtensions(session, ui)
  await goal.reconcile()
  if (input.model !== null) await ompSession.setModel(input.model)
  if (input.thinking !== null) ompSession.setThinking(input.thinking)
  const seededName = session.sessionManager?.getSessionName?.()
  if (typeof seededName === 'string' && seededName !== '')
    ompSession.emitSessionTitle(seededName, titleSourceOf(session))
  syncTodos()
  refreshJobs()
  return ompSession
}

function titleSourceOf(session: OmpAgentSessionLike): 'auto' | 'user' {
  return session.sessionManager?.titleSource === 'user' ? 'user' : 'auto'
}

function thinkingLevelsOf(session: OmpAgentSessionLike): readonly string[] {
  try {
    return session.getAvailableThinkingLevels?.() ?? []
  } catch {
    return []
  }
}

function modelsOf(session: OmpAgentSessionLike): readonly {
  readonly ref: { readonly provider: string; readonly id: string }
  readonly label: string
  readonly reasoning: boolean
  readonly images: boolean
}[] {
  try {
    return canonicalModels(session.getAvailableModels?.() ?? []).map((model) => ({
      ref: { provider: model.provider, id: model.id },
      label: model.name ?? model.id,
      reasoning: model.reasoning === true,
      images: model.input?.includes('image') === true,
    }))
  } catch {
    return []
  }
}

function toSub(unsubscribe: () => void): { dispose(): void } {
  return { dispose: unsubscribe }
}

function startedRoleOf(raw: unknown): unknown {
  const message = raw as { readonly role?: unknown } | undefined
  return message?.role
}

function claimStartedMessage(raw: unknown, session: OmpSession): void {
  const message = raw as
    | {
        readonly role?: string
        readonly content?: unknown
        readonly customType?: unknown
        readonly attribution?: unknown
      }
    | undefined
  if (message === undefined) return
  if (message.role === 'user') {
    session.onUserMessageStart(userTextOf(message.content))
    return
  }
  if (isUserSkillMessage(message)) session.onSkillMessageStart()
  else if (isGoalContinuationMessage(message)) session.startGoalContinuationTurn()
}

function planSessionOf(session: OmpAgentSessionLike): PlanCapableSession {
  const missing: () => never = () => {
    throw new AppError(SystemErrorCode.internal, '这条会话不支持计划模式')
  }
  return {
    getEnabledToolNames: () => session.getEnabledToolNames?.() ?? missing(),
    hasBuiltInTool: (name) => session.hasBuiltInTool?.(name) ?? missing(),
    setActiveToolsByName: async (names) => {
      if (session.setActiveToolsByName === undefined) missing()
      await session.setActiveToolsByName(names)
    },
    getPlanModeState: () => session.getPlanModeState?.(),
    setPlanModeState: (state) => (session.setPlanModeState as ((s: unknown) => void) | undefined)?.(state),
    setPlanProposalHandler: (handler) => session.setPlanProposalHandler?.(handler),
    setPlanReferencePath: (path) => session.setPlanReferencePath?.(path),
    get isStreaming(): boolean {
      return session.isStreaming === true
    },
    sendPlanModeContext: async (options) => await session.sendPlanModeContext?.(options),
  }
}

function goalSessionOf(session: OmpAgentSessionLike): GoalCapableSession {
  const missing: () => never = () => {
    throw new AppError(SystemErrorCode.internal, '这条会话不支持目标模式')
  }
  return {
    hasBuiltInTool: (name) => session.hasBuiltInTool?.(name) ?? missing(),
    getPlanModeState: () => session.getPlanModeState?.(),
    getGoalModeState: () =>
      session.getGoalModeState?.() as GoalCapableSession['getGoalModeState'] extends () => infer R ? R : never,
    setGoalModeState: (state) => session.setGoalModeState?.(state),
    goalRuntime: session.goalRuntime ?? (missing() as never),
    get isStreaming(): boolean {
      return session.isStreaming === true
    },
    sendGoalModeContext: async (options) => await session.sendGoalModeContext?.(options),
  }
}

function goalSnapshotOf(session: OmpAgentSessionLike): SessionGoalSnapshot | null {
  const goal = session.getGoalModeState?.()?.goal
  if (goal === undefined || goal.status === undefined || goal.status === 'dropped') return null
  if (typeof goal.objective !== 'string') return null
  const raw = goal as {
    readonly status: string
    readonly tokensUsed?: unknown
    readonly timeUsedSeconds?: unknown
  }
  const status: SessionGoalSnapshot['status'] =
    raw.status === 'budget-limited' ? 'blocked' : (raw.status as SessionGoalSnapshot['status'])
  return {
    objective: goal.objective,
    completionCriterion: null,
    status,
    turnsUsed: 0,
    tokensUsed: typeof raw.tokensUsed === 'number' ? raw.tokensUsed : 0,
    wallClockMs: typeof raw.timeUsedSeconds === 'number' ? raw.timeUsedSeconds * 1000 : 0,
  }
}

function goalOf(session: OmpAgentSessionLike): string | null {
  const snapshot = goalSnapshotOf(session)
  return snapshot === null || snapshot.status === 'complete' ? null : snapshot.objective
}

async function skillPromptOf(
  session: OmpAgentSessionLike,
  name: string,
  args: string,
): Promise<{ message: string; details: unknown }> {
  const skill = session.skills.find((entry) => entry.name === name)
  if (skill === undefined || skill.filePath === undefined || skill.baseDir === undefined) {
    throw new AppError(SystemErrorCode.notFound, `这个技能现在不在会话里：${name}`)
  }
  const built = await buildSkillPromptMessage(
    { name: skill.name, filePath: skill.filePath, baseDir: skill.baseDir },
    { args },
    'user',
  )
  return { message: built.message, details: built.details }
}

async function deliverPrompt(
  session: OmpAgentSessionLike,
  submit: {
    readonly text: string
    readonly images: readonly { readonly path: string; readonly mime: string }[]
    readonly files: readonly { readonly path: string; readonly name: string }[]
    readonly skills: readonly string[]
    readonly context?: SubmitInput['context']
  },
  skillMessage: SkillPromptMessage | null,
  images?: readonly { readonly path: string; readonly mime: string; readonly base64: string }[],
): Promise<boolean> {
  const prepared = prepareFor(submit, 'turn', images)
  if (skillMessage !== null) {
    return await session.promptCustomMessage(skillMessage as unknown as Record<string, unknown>)
  }
  return await session.prompt(
    prepared.text,
    prepared.imageContents.length === 0 ? undefined : ({ images: prepared.imageContents } as Record<string, unknown>),
  )
}

function prepareFor(
  submit: {
    readonly text: string
    readonly images: readonly { readonly path: string; readonly mime: string }[]
    readonly files: readonly { readonly path: string; readonly name: string }[]
    readonly skills: readonly string[]
    readonly context?: SubmitInput['context']
  },
  deliverAs: SubmitInput['deliverAs'],
  images?: readonly { readonly path: string; readonly mime: string; readonly base64: string }[],
) {
  return preparePrompt(
    {
      text: submit.text,
      images: submit.images,
      files: submit.files,
      skills: submit.skills,
      deliverAs,
      context: submit.context,
    },
    images === undefined ? {} : { loadedImages: images },
  )
}

function agentIdNote(sessionKey: string): string {
  return sessionKey
}

function createPlanner(d: {
  readonly session: OmpAgentSessionLike
  readonly broker: InteractionBroker
  readonly root: SettingsScope
  readonly logger: Logger
  readonly emitControls: () => void
}): {
  setPlanMode(enabled: boolean): Promise<void>
  isPlanModeOn(): boolean
} {
  let planTools: readonly string[] | undefined

  const propose = async (title: string): Promise<unknown> => {
    const proposal = await resolvePlanProposal(d.session, title)
    const answer = await d.broker.ask(
      planInteraction({
        title: proposal.title,
        planFilePath: proposal.planFilePath,
        markdown: proposal.planContent,
      }),
    )

    const handled = await settlePlanProposal({
      session: planSessionOf(d.session),
      details: { planFilePath: proposal.planFilePath, title: proposal.title, planExists: true },
      markdown: proposal.planContent,
      outcome: planOutcomeOf(answer),
    })
    if (!handled.approved) return handled.result

    const restore = planTools
    planTools = undefined
    if (restore !== undefined) await d.session.setActiveToolsByName?.([...restore])
    await autosaveApprovedPlanOf(d, proposal.title, proposal.planContent)
    d.emitControls()
    return handled.result
  }

  return {
    async setPlanMode(enabled: boolean): Promise<void> {
      const next = await applyPlanMode({
        session: planSessionOf(d.session),
        root: d.root,
        enabled,
        planTools,
        onProposal: enabled ? propose : null,
      })
      planTools = next.planTools
    },
    isPlanModeOn: () => d.session.getPlanModeState?.()?.enabled === true,
  }
}

function planLocalOptions(session: PlanArtifactSession): LocalProtocolOptions {
  return {
    getArtifactsDir: () => session.sessionManager.getArtifactsDir(),
    getSessionId: () => session.sessionManager.getSessionId(),
  }
}

async function resolvePlanProposal(
  session: OmpAgentSessionLike,
  title: string,
): Promise<{ readonly planFilePath: string; readonly planContent: string; readonly title: string }> {
  const [{ resolveApprovedPlan }, { readPlanFile, listPlanFiles }] = await Promise.all([
    import('@oh-my-pi/pi-coding-agent/plan-mode/approved-plan'),
    import('@oh-my-pi/pi-coding-agent/plan-mode/plan-files'),
  ])
  const localProtocolOptions = planLocalOptions(session)
  const cwd = session.sessionManager.getCwd()
  return await resolveApprovedPlan({
    suppliedTitle: title,
    statePlanFilePath: session.getPlanModeState?.()?.planFilePath ?? DEFAULT_PLAN_FILE,
    readPlan: async (url) => await readPlanFile(url, { localProtocolOptions, cwd }),
    listPlanFiles: async () => await listPlanFiles({ localProtocolOptions }),
  })
}

async function autosaveApprovedPlanOf(
  d: { readonly session: OmpAgentSessionLike; readonly logger: Logger },
  title: string,
  planContent: string,
): Promise<void> {
  try {
    const { autosaveApprovedPlan } = await import('@oh-my-pi/pi-coding-agent/plan-mode/plan-autosave')
    await autosaveApprovedPlan({
      settings: d.session.settings as unknown as Settings,
      cwd: d.session.sessionManager.getCwd(),
      title,
      planContent,
    })
  } catch (error) {
    d.logger.warn('plan autosave failed', { event: 'plan.autosave.failed', error })
  }
}

interface EventPump {
  readonly session: OmpSession
  readonly projector: LiveProjector
  readonly goal: GoalHost
  readonly faults: EventFaults
  readonly latestCompaction: () => OmpMessage | undefined
  readonly logger: Logger
  readonly afterEvent: (type: string) => void
  readonly streamsInput: (toolName: string) => boolean
  readonly fileChanges: ToolFileChanges
}

interface ToolFileChanges {
  capture(toolCallId: string, toolName: string, args: unknown): void
  settle(
    toolCallId: string,
    toolName: string,
    result: { readonly details?: unknown; readonly isError: boolean },
  ): Promise<void>
}

const TOOL_EVENTS = new Set(['tool_execution_start', 'tool_execution_update', 'tool_execution_end'])

function noticeLevelOf(value: unknown): 'error' | 'warning' | 'info' {
  return value === 'error' || value === 'warning' ? value : 'info'
}

const KNOWN_OMP_EVENTS: ReadonlySet<string> = new Set([
  'agent_start',
  'agent_pause',
  'agent_end',
  'turn_start',
  'turn_end',
  'tool_stream_update',
  'manual_compaction_start',
  'manual_compaction_end',
  'cache_warming_start',
  'cache_warming_end',
  'retry_fallback_applied',
  'retry_fallback_succeeded',
  'config_warnings_changed',
  'advisor_cost_changed',
  'advisor_yielded',
  'ttsr_triggered',
  'todo_reminder',
  'todo_auto_clear',
  'irc_message',
])

function unknownEventMessage(eventType: string, event: Record<string, unknown>): string {
  let raw = ''
  try {
    raw = JSON.stringify(event).slice(0, 4_000)
  } catch {
    raw = '[无法序列化]'
  }
  return `未识别的 omp 事件：${eventType}\n${raw}`
}

function dispatchOmpEvent(event: Record<string, unknown>, pump: EventPump): void {
  const { session, projector } = pump
  const eventType = typeof event.type === 'string' ? event.type : 'unknown'
  switch (event.type) {
    case 'message_update':
      applyMessageUpdate(event, pump)
      break
    case 'tool_execution_start':
    case 'tool_execution_update':
    case 'tool_execution_end':
      applyToolEvent(event.type, event, pump)
      break
    case 'message_start': {
      if (startedRoleOf(event.message) === 'assistant') session.requestTimeline(projector.assistantMessageStart())
      claimStartedMessage(event.message, session)
      break
    }
    case 'message_end': {
      const message = event.message as Parameters<OmpSession['emitUsageFrom']>[0] | undefined
      if (message !== undefined) session.emitUsageFrom(message)
      session.reportContextUsage()
      break
    }
    case 'queue_update':
      session.reconcileQueue(
        Array.isArray(event.steering) ? (event.steering as string[]) : [],
        Array.isArray(event.followUp) ? (event.followUp as string[]) : [],
      )
      break
    case 'model_changed':
    case 'thinking_level_changed':
    case 'goal_updated':
      session.controlsChanged()
      break
    case 'notice':
      applyNotice(event, pump)
      break
    case 'auto_compaction_start':
      session.requestTimeline(projector.compactionStart({ reason: event.reason, action: event.action }))
      break
    case 'auto_compaction_end':
      applyCompactionEnd(event, pump)
      break
    case 'auto_retry_start':
      session.requestTimeline(projector.retryStart(retryStartOf(event)))
      break
    case 'auto_retry_end':
      if (event.success === true) {
        pump.logger.info('omp auto retry succeeded', {
          event: 'engine.auto_retry.succeeded',
          attempt: event.attempt ?? null,
          status: 'completed',
        })
      }
      session.requestTimeline(projector.retryEnd(retryEndOf(event)))
      break
    default:
      if (!KNOWN_OMP_EVENTS.has(eventType)) {
        session.requestTimeline(projector.notice('warning', unknownEventMessage(eventType, event), 'omp-upgrade'))
      }
      break
  }
}

function applyMessageUpdate(event: Record<string, unknown>, pump: EventPump): void {
  const { session, projector } = pump
  const assistant = event.assistantMessageEvent as Record<string, unknown> | undefined
  const deltaType = assistant?.type
  if (deltaType === 'toolcall_start' || deltaType === 'toolcall_delta' || deltaType === 'toolcall_end') {
    if (assistant !== undefined) streamToolInput(assistant, pump)
    return
  }
  const delta = assistant?.delta
  if (typeof delta !== 'string') return
  const index = typeof assistant?.contentIndex === 'number' ? assistant.contentIndex : undefined
  if (pump.logger.enabled('debug')) {
    pump.logger.debug('stream delta', {
      event: 'stream.delta',
      kind: deltaType,
      chars: delta.length,
      ...(index === undefined ? {} : { contentIndex: index }),
    })
  }
  if (deltaType === 'text_delta') session.requestTimeline(projector.textDelta(delta, index))
  else if (deltaType === 'thinking_delta') session.requestTimeline(projector.thinkingDelta(delta, index))
}

function toolLogFields(eventType: string, event: Record<string, unknown>): { event: string; status: string } {
  if (eventType === 'tool_execution_start') return { event: 'tool.started', status: 'started' }
  if (eventType === 'tool_execution_update') return { event: 'tool.updated', status: 'running' }
  return event.isError === true
    ? { event: 'tool.failed', status: 'failed' }
    : { event: 'tool.completed', status: 'completed' }
}

function applyToolEvent(eventType: string, event: Record<string, unknown>, pump: EventPump): void {
  const { session, projector } = pump
  const toolCallId = String(event.toolCallId)
  const toolName = String(event.toolName)
  if (pump.logger.enabled('debug')) {
    pump.logger.debug('tool event', { ...toolLogFields(eventType, event), toolName, toolCallId })
  }
  if (eventType === 'tool_execution_start') {
    pump.fileChanges.capture(toolCallId, toolName, event.args)
    session.requestTimeline(
      projector.toolStart({
        toolCallId,
        toolName,
        args: event.args,
        ...(typeof event.intent === 'string' ? { intent: event.intent } : {}),
      }),
    )
    session.onToolStart(toolCallId, toolName)
    return
  }
  if (eventType === 'tool_execution_update') {
    session.requestTimeline(projector.toolUpdate({ toolCallId, toolName, partial: event.partialResult }))
    return
  }
  session.requestTimeline(
    projector.toolEnd({
      toolCallId,
      toolName,
      result: event.result,
      ...(event.isError === true ? { isError: true } : {}),
    }),
  )
  session.onToolEnd(toolCallId, toolName)
  const result = event.result as { readonly details?: unknown; readonly isError?: unknown } | undefined
  void pump.fileChanges.settle(toolCallId, toolName, {
    details: result?.details,
    isError: result?.isError === true || event.isError === true,
  })
}

function applyNotice(event: Record<string, unknown>, pump: EventPump): void {
  const level = noticeLevelOf(event.level)
  const message = String(event.message)
  const source = typeof event.source === 'string' ? event.source : undefined
  if (level === 'info') {
    pump.logger.debug('omp notice', {
      event: 'engine.notice',
      source: source ?? null,
      chars: message.length,
    })
    return
  }
  pump.session.requestTimeline(pump.projector.notice(level, message, source))
}

function applyCompactionEnd(event: Record<string, unknown>, pump: EventPump): void {
  const persisted = event.result === undefined || event.result === null ? undefined : pump.latestCompaction()
  pump.session.requestTimeline(pump.projector.compactionEnd(compactionEndPayload(event, persisted)))
  pump.session.reportContextUsage()
}

function streamToolInput(assistant: Record<string, unknown>, pump: EventPump): void {
  const final = assistant.type === 'toolcall_end'
  const block = final ? assistant.toolCall : contentBlockOf(assistant.partial, assistant.contentIndex)
  if (typeof block !== 'object' || block === null) return
  const { id, name, arguments: args } = block as Record<string, unknown>
  if (typeof id !== 'string' || id === '' || typeof name !== 'string' || !pump.streamsInput(name)) return
  pump.session.requestTimeline(pump.projector.toolInput({ toolCallId: id, toolName: name, args: args ?? {}, final }))
}

function contentBlockOf(message: unknown, index: unknown): unknown {
  if (typeof index !== 'number' || typeof message !== 'object' || message === null) return undefined
  const content = (message as { readonly content?: unknown }).content
  return Array.isArray(content) ? content[index] : undefined
}

function handleOmpEvent(event: Record<string, unknown>, pump: EventPump): void {
  const eventType = typeof event.type === 'string' ? event.type : 'unknown'
  guarded(pump, `${eventType}.goal`, () => pump.goal.observe(event))
  if (eventType === 'agent_end') settleTerminalTurn(pump)
  else if (eventType === 'agent_pause') settlePause(pump)
  else {
    try {
      dispatchOmpEvent(event, pump)
    } catch (error) {
      reportDispatchFault(eventType, event, error, pump)
    }
  }
  guarded(pump, `${eventType}.side`, () => pump.afterEvent(eventType))
}

function guarded(pump: EventPump, scope: string, fn: () => void): void {
  try {
    fn()
  } catch (error) {
    pump.faults.report(scope, error)
  }
}

function reportDispatchFault(eventType: string, event: Record<string, unknown>, error: unknown, pump: EventPump): void {
  const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : null
  pump.faults.report(eventType, error, toolCallId === null ? {} : { toolCallId })
  if (TOOL_EVENTS.has(eventType) && toolCallId !== null) degradeTool(eventType, event, toolCallId, pump)
}

function degradeTool(eventType: string, event: Record<string, unknown>, toolCallId: string, pump: EventPump): void {
  const toolName = typeof event.toolName === 'string' ? event.toolName : 'tool'
  const ended = eventType === 'tool_execution_end' ? event.isError === true : null
  try {
    pump.session.requestTimeline(pump.projector.toolFallback({ toolCallId, toolName, ended }))
  } catch (error) {
    pump.faults.report(`${eventType}.fallback`, error, { toolCallId })
  }
}

function settlePause(pump: EventPump): void {
  settleTurnBooks(pump, 'agent_pause')
}

function settleTerminalTurn(pump: EventPump): void {
  try {
    pump.session.finishTurn()
  } catch (error) {
    pump.faults.report('agent_end', error)
  }
  settleTurnBooks(pump, 'agent_end')
}

function settleTurnBooks(pump: EventPump, source: string): void {
  try {
    pump.session.reportContextUsage()
  } catch (error) {
    pump.faults.report(`${source}.contextUsage`, error)
  }
  pump.faults.settle()
}
