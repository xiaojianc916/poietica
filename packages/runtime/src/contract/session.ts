import type { Disposable } from '@poietica/foundation'
import type { AgentEvent, TranscriptPage } from '../model'
import type {
  CommandOutputTone,
  ContextUsage,
  Controls,
  DeliverAs,
  Interaction,
  InteractionAnswer,
  ModelRef,
  Posture,
  QueueSnapshot,
  SessionState,
  SideTopic,
  SlashCommand,
  UsageSample,
} from './values'

export interface PageOptions {
  readonly throughTurnId?: string
}

export interface OpenSessionSpec {
  readonly key: string
  readonly cwd: string
  readonly sessionFile: string | null
  readonly posture: Posture
  readonly model: ModelRef | null
  readonly thinking: string | null
  readonly autoTitle?: boolean
}

export interface TurnContextBlock {
  readonly source: string
  readonly text: string
}

export interface SubmitInput {
  readonly text: string
  readonly images: readonly { readonly path: string; readonly mime: string }[]
  readonly files: readonly { readonly path: string; readonly name: string }[]
  readonly skills: readonly string[]
  readonly deliverAs: DeliverAs
  readonly ref?: string | undefined
  readonly context?: readonly TurnContextBlock[] | undefined
  readonly origin?: 'automation' | undefined
}

export type QueueOutcome = 'delivered' | 'withdrawn' | 'dropped'

export type EngineSessionEvent =
  | { readonly type: 'timeline'; readonly agentId: string; readonly events: readonly AgentEvent[] }
  | { readonly type: 'timelineReset'; readonly agentId: string }
  | {
      readonly type: 'state'
      readonly state: SessionState
      readonly error: { readonly code: string; readonly message: string } | null
    }
  | { readonly type: 'interactionRequested'; readonly interaction: Interaction }
  | { readonly type: 'interactionResolved'; readonly interactionId: string }
  | { readonly type: 'queue'; readonly queue: QueueSnapshot }
  | { readonly type: 'controls'; readonly controls: Controls }
  | { readonly type: 'contextUsage'; readonly usage: ContextUsage | null }
  | { readonly type: 'usage'; readonly usage: UsageSample }
  | { readonly type: 'promptDropped'; readonly text: string }
  | { readonly type: 'queueSettled'; readonly ref: string; readonly outcome: QueueOutcome }
  | {
      readonly type: 'sessionTitle'
      readonly title: string
      readonly source: 'auto' | 'user'
      readonly sessionFile: string
    }
  | {
      readonly type: 'sessionMoved'
      readonly sessionId: string
      readonly from: string
      readonly to: string
    }
  | { readonly type: 'commandsChanged' }
  | { readonly type: 'commandOutput'; readonly text: string; readonly tone: CommandOutputTone }
  | { readonly type: 'sideTopic'; readonly topic: SideTopic }
  | {
      readonly type: 'sideDelta'
      readonly topicId: string
      readonly turn: number
      readonly offset: number
      readonly delta: string
    }
  | { readonly type: 'sideNotice'; readonly message: string }

export interface EngineSession {
  readonly sessionId: string
  readonly sessionFile: string
  state(): SessionState
  isBusy(): boolean
  subscribe(listener: (event: EngineSessionEvent) => void): Disposable
  submit(input: SubmitInput): Promise<void>
  cancel(): Promise<void>
  queue(): QueueSnapshot
  withdraw(queueItemId: string): Promise<QueueSnapshot>
  moveQueued(queueItemId: string, deliverAs: 'steer' | 'followUp'): Promise<void>
  setQueueModes(modes: Partial<QueueSnapshot['modes']>): Promise<QueueSnapshot>
  controls(): Controls
  setModel(model: ModelRef): Promise<void>
  setThinking(level: string): Promise<Controls>
  setPosture(posture: Posture): Promise<Controls>
  setPlanMode(enabled: boolean): Promise<void>
  setGoal(goal: string | null): Promise<void>
  pauseGoal(): Promise<void>
  resumeGoal(): Promise<void>
  rename(title: string): Promise<void>
  commands(): Promise<readonly SlashCommand[]>
  runCommand(text: string): Promise<void>
  interactions(): readonly Interaction[]
  respond(interactionId: string, answer: InteractionAnswer): Promise<readonly Interaction[]>
  page(agentId: string, beforeTurnId: string | null, options?: PageOptions): Promise<TranscriptPage>
  cancelSubagent(agentId: string): Promise<boolean>
  steerSubagent(agentId: string, text: string): Promise<void>
  cancelBackgroundTask(taskId: string): Promise<boolean>
  askSide(question: string, topicId: string | null): Promise<SideTopic>
  cancelSide(topicId: string | null): Promise<boolean>
  sideTopics(): Promise<readonly SideTopic[]>
  dispose(): Promise<void>
}
