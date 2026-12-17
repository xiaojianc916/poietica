import { noopLogger } from '@poietica/foundation'
import type { OpenSessionSpec } from '@poietica/runtime-protocol'
import { InteractionBroker } from '../../interactions/broker'
import { LiveProjector } from '../../projector/live'
import { hashMediaRef } from '../../projector/media'
import type { OmpSessionHost } from '../session'

export const NOW = 1_700_000_000_000

export const SPEC: OpenSessionSpec = {
  key: 'controls',
  cwd: 'C:\\work',
  sessionFile: null,
  posture: 'ask',
  model: null,
  thinking: null,
}

export const EMPTY_PAGE: Awaited<ReturnType<OmpSessionHost['page']>> = {
  items: [],
  tasks: [],
  interactions: [],
  attachments: [],
  todos: [],
  prompts: [],
  meta: {},
  hasMoreOlder: false,
}

export function hostOf(over: Partial<OmpSessionHost> = {}): OmpSessionHost {
  let planMode = false
  let goal: string | null = null
  return {
    spec: SPEC,
    logger: noopLogger,
    broker: new InteractionBroker(() => NOW),
    projector: new LiveProjector({ now: () => NOW }),
    loadImages: async () => [],
    mediaRef: hashMediaRef,
    setSessionName: async () => true,
    commands: async () => [],
    resolveCommand: async () => null,
    runBuiltinCommand: async () => ({ kind: 'local' }),
    reseat: () => undefined,
    promptWithImages: async () => true,
    cancelSubagent: async () => false,
    steerSubagent: async () => undefined,
    cancelBackgroundTask: async () => false,
    side: {
      busy: false,
      ask: async () => Promise.reject(new Error('side questions are not wired')),
      cancel: () => false,
      topics: async () => [],
      close: async () => undefined,
    },
    steer: async () => ({ wireText: '', chipText: '' }),
    abort: async () => undefined,
    disposeSession: async () => undefined,
    queueOf: () => ({ steering: [], followUp: [] }),
    removeQueued: () => true,
    setQueueMode: () => undefined,
    setApprovalMode: () => undefined,
    grantTool: () => undefined,
    liveModel: () => null,
    liveThinking: () => null,
    lastAssistant: () => undefined,
    contextUsage: () => null,
    thinkingChoices: () => [],
    modelChoices: () => [],
    modelLabel: (model) => `${model.provider}/${model.id}`,
    thinkingFallback: () => [],
    defaultThinking: () => null,
    setModelOnSession: async () => undefined,
    setThinkingOnSession: () => undefined,
    skillMessage: async () => null,
    applyPlanMode: async (enabled) => {
      planMode = enabled
    },
    applyGoal: async (next) => {
      goal = next
    },
    pauseGoal: async () => undefined,
    resumeGoal: async () => undefined,
    goalContinuationPending: () => false,
    stopGoalContinuation: () => undefined,
    planAvailable: () => true,
    goalAvailable: () => true,
    livePlanMode: () => planMode,
    liveGoal: () => goal,
    liveGoalSnapshot: () =>
      goal === null
        ? null
        : {
            objective: goal,
            completionCriterion: null,
            status: 'active' as const,
            turnsUsed: 0,
            tokensUsed: 0,
            wallClockMs: 0,
          },
    page: async () => EMPTY_PAGE,
    now: () => NOW,
    ...over,
  }
}
