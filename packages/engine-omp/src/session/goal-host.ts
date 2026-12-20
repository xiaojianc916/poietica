import {
  RPC_GOAL_CONTINUATION_MODE,
  RpcGoalController,
  type RpcGoalSession,
} from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-goal'
import type { AgentSessionEvent } from '@oh-my-pi/pi-coding-agent/session/agent-session'
import type { Logger } from '@poietica/foundation'
import { overrideSetting, readSetting, type SettingsScope } from '../settings-access'
import { GOAL_CONTINUATION_TYPE } from './prompt'

const CONTINUATION_MODES_PATH = 'goal.continuationModes'
const INTERACTIVE_CONTINUATION_MODE = 'interactive'

export interface GoalTurnHooks {
  reserveContinuation(): boolean
  releaseContinuation(error: unknown): void
  continuationDropped(): void
}

export interface GoalHost {
  observe(event: Record<string, unknown>): void
  continuationPending(): boolean
  stopForHostAbort(): void
  reconcile(): Promise<void>
  create(objective: string): Promise<void>
  resume(): Promise<void>
  pause(): Promise<void>
  drop(): Promise<void>
}

export function allowGoalContinuation(scope: SettingsScope): void {
  const current = readSetting(scope, CONTINUATION_MODES_PATH)
  const modes = Array.isArray(current) ? current.filter((mode): mode is string => typeof mode === 'string') : []
  if (!modes.includes(INTERACTIVE_CONTINUATION_MODE) || modes.includes(RPC_GOAL_CONTINUATION_MODE)) return
  overrideSetting(scope, CONTINUATION_MODES_PATH, [...modes, RPC_GOAL_CONTINUATION_MODE])
}

export function createGoalHost(input: {
  readonly session: RpcGoalSession
  readonly hooks: GoalTurnHooks
  readonly logger: Logger
}): GoalHost {
  const { session, hooks, logger } = input
  let awaitingFirstTurn = false

  const prompt: RpcGoalSession['promptCustomMessage'] = async (message, options) => {
    if (message.customType !== GOAL_CONTINUATION_TYPE) return await session.promptCustomMessage(message, options)
    if (awaitingFirstTurn || !hooks.reserveContinuation()) return false
    try {
      const dispatched = await session.promptCustomMessage(message, options)
      if (!dispatched) hooks.releaseContinuation(null)
      return dispatched
    } catch (error) {
      hooks.releaseContinuation(error)
      throw error
    }
  }

  const controller = new RpcGoalController(controllerSessionOf(session, prompt), () => {
    hooks.continuationDropped()
  })

  return {
    observe(event) {
      controller.observe(event as unknown as AgentSessionEvent)
      if (event.type === 'agent_end') awaitingFirstTurn = false
    },
    continuationPending: () => controller.continuationPending,
    stopForHostAbort: () => controller.stopForHostAbort(),
    async reconcile() {
      try {
        await controller.reconcile()
      } catch (error) {
        logger.warn('goal reconcile failed', { event: 'goal.reconcile.failed', error })
      }
    },
    async create(objective) {
      await controller.handle({ op: 'create', objective })
      awaitingFirstTurn = true
    },
    async resume() {
      awaitingFirstTurn = false
      await controller.handle({ op: 'resume' })
    },
    async pause() {
      awaitingFirstTurn = false
      await controller.handle({ op: 'pause' })
    },
    async drop() {
      awaitingFirstTurn = false
      await controller.handle({ op: 'drop' })
    },
  }
}

function controllerSessionOf(session: RpcGoalSession, prompt: RpcGoalSession['promptCustomMessage']): RpcGoalSession {
  return {
    get settings() {
      return session.settings
    },
    get sessionManager() {
      return session.sessionManager
    },
    get goalRuntime() {
      return session.goalRuntime
    },
    getGoalModeState: () => session.getGoalModeState(),
    setGoalModeState: (state) => session.setGoalModeState(state),
    getPlanModeState: () => session.getPlanModeState(),
    get restrictToolNames() {
      return session.restrictToolNames
    },
    getEnabledToolNames: () => session.getEnabledToolNames(),
    setActiveToolsByName: async (names) => await session.setActiveToolsByName(names),
    sendGoalModeContext: async (options) => await session.sendGoalModeContext(options),
    getTodoPhases: () => session.getTodoPhases(),
    promptCustomMessage: prompt,
    waitForIdle: async () => await session.waitForIdle(),
    get isStreaming() {
      return session.isStreaming
    },
    get isRunActive() {
      return session.isRunActive
    },
    get isDisposed() {
      return session.isDisposed
    },
    get isSessionTransitioning() {
      return session.isSessionTransitioning
    },
    get hasAdmittedSubmission() {
      return session.hasAdmittedSubmission
    },
    get queuedMessageCount() {
      return session.queuedMessageCount
    },
  }
}
