import type { TranscriptFrame, TranscriptUserOrigin } from './frame'
import type { AttachmentId, StepId, TaskId, TurnId } from './ids'

export type SystemTrigger = 'goal_continuation'

export type TurnOrigin =
  | TranscriptUserOrigin
  | { readonly kind: 'cron'; readonly taskId?: TaskId }
  | { readonly kind: 'task'; readonly taskId: TaskId }
  | { readonly kind: 'hook' }
  | { readonly kind: 'compaction' }
  | { readonly kind: 'side' }
  | { readonly kind: 'other'; readonly trigger?: SystemTrigger }

export type TurnState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export type StepState = 'running' | 'completed' | 'interrupted' | 'failed'

export interface TranscriptUsage {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cachedTokens?: number
  readonly cost?: number
}

export interface StepUsage {
  readonly inputOther: number
  readonly output: number
  readonly inputCacheRead: number
  readonly inputCacheCreation: number
}

export interface StepTiming {
  readonly llmFirstTokenLatencyMs?: number
  readonly llmStreamDurationMs?: number
  readonly llmRequestBuildMs?: number
  readonly llmServerFirstTokenMs?: number
  readonly llmServerDecodeMs?: number
  readonly llmClientConsumeMs?: number
}

export interface StepRetry {
  readonly failedAttempt: number
  readonly nextAttempt: number
  readonly maxAttempts: number
  readonly delayMs: number
  readonly errorName: string
  readonly errorMessage: string
  readonly statusCode?: number
}

export interface TranscriptTurn {
  readonly kind: 'turn'
  readonly turnId: TurnId
  readonly triggerPromptId?: string
  readonly ordinal: number
  readonly state: TurnState
  readonly origin: TurnOrigin
  readonly prompt?: string
  readonly attachmentIds?: readonly AttachmentId[]
  readonly clientTurnId?: string
  readonly steps: TranscriptStep[]
  readonly startedAt?: string
  readonly endedAt?: string
  readonly usage?: TranscriptUsage
  readonly durationMs?: number
  readonly error?: string
}

export interface TranscriptStep {
  readonly kind: 'step'
  readonly stepId: StepId
  readonly turnId: TurnId
  readonly ordinal: number
  readonly state: StepState
  readonly frames: TranscriptFrame[]
  readonly startedAt?: string
  readonly endedAt?: string
  readonly usage?: StepUsage
  readonly finishReason?: string
  readonly timing?: StepTiming
  readonly retry?: StepRetry
  readonly endReason?: string
  readonly endMessage?: string
}
