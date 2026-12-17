import { type CoreEvent, defineCoreEvent } from '@poietica/core-kernel/events'
import { defineServiceToken } from '@poietica/foundation'
import type { ModelRef, Posture, UsageSample } from '@poietica/runtime-protocol'
import { z } from 'zod'
import type { Thread } from '../contract'

export interface ConversationService {
  createThread(init: {
    workspaceId: string
    title: string
    origin: 'user' | 'automation'
    posture: Posture
    model: ModelRef | null
    thinking: string | null
  }): Thread
  submit(input: { threadId: string; text: string; origin?: 'user' | 'automation' }): Promise<void>
  cancel(threadId: string): Promise<void>
  get(threadId: string): Thread | null
}
export const ConversationServiceToken = defineServiceToken<ConversationService>('conversation', 'ConversationService')

export interface TurnSettled {
  readonly threadId: string
  readonly outcome: 'completed' | 'cancelled' | 'failed'
  readonly error: { code: string; message: string } | null
}
export const turnSettled: CoreEvent<TurnSettled> = defineCoreEvent<TurnSettled>('conversation', 'turnSettled')

export interface TurnFileChanged {
  readonly threadId: string
  readonly turn: number
  readonly path: string
  readonly before: string | null
  readonly after: string | null
}
export const turnFileChanged: CoreEvent<TurnFileChanged> = defineCoreEvent<TurnFileChanged>(
  'conversation',
  'turnFileChanged',
)

export interface SubmissionFailed {
  readonly threadId: string
  readonly clientTurnId: string
  readonly deliverAs: 'turn' | 'steer' | 'followUp'
  readonly error: { readonly code: string; readonly message: string }
}
export const submissionFailed: CoreEvent<SubmissionFailed> = defineCoreEvent<SubmissionFailed>(
  'conversation',
  'submissionFailed',
)

export interface ThreadRemoved {
  readonly threadId: string
}
export const THREAD_REMOVED_TOPIC = 'conversation.threadRemoved'
export const threadRemovedPayload = z.object({ threadId: z.string().min(1) })

export interface UsageSampled {
  readonly threadId: string
  readonly sample: UsageSample
  readonly at: number
}
export const usageSampled: CoreEvent<UsageSampled> = defineCoreEvent<UsageSampled>('conversation', 'usageSampled')

export interface UserMessageSubmitted {
  readonly threadId: string
  readonly at: number
}
export const userMessageSubmitted: CoreEvent<UserMessageSubmitted> = defineCoreEvent<UserMessageSubmitted>(
  'conversation',
  'userMessageSubmitted',
)

export const TURN_SETTLED_TOPIC = 'conversation.turnSettled'
export const TURN_FILE_CHANGED_TOPIC = 'conversation.turnFileChanged'
export const SUBMISSION_FAILED_TOPIC = 'conversation.submissionFailed'
export const USAGE_SAMPLED_TOPIC = 'conversation.usageSampled'
export const USER_MESSAGE_SUBMITTED_TOPIC = 'conversation.userMessageSubmitted'

export const turnSettledPayload = z.object({
  threadId: z.string(),
  outcome: z.enum(['completed', 'cancelled', 'failed']),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
})

export const turnFileChangedPayload = z.object({
  threadId: z.string(),
  turn: z.number().int().nonnegative(),
  path: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
})

export const submissionFailedPayload = z.object({
  threadId: z.string(),
  clientTurnId: z.string(),
  deliverAs: z.enum(['turn', 'steer', 'followUp']),
  error: z.object({ code: z.string(), message: z.string() }),
})

export const usageSampledPayload = z.object({
  eventId: z.string(),
  threadId: z.string(),
  sample: z.custom<UsageSample>(),
  at: z.number(),
})

export const userMessageSubmittedPayload = z.object({
  eventId: z.string(),
  threadId: z.string(),
  at: z.number(),
})
