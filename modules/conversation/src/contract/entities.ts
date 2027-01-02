import { ModelRef, Posture, QueueSnapshot, SessionState } from '@poietica/runtime/contract'
import { type TranscriptPage, transcriptPageSchema } from '@poietica/runtime/model'
import { SessionWorktree } from '@poietica/workspace/contract'
import { z } from 'zod'

export const ThreadId = z.string().min(1)
export const MAIN_AGENT_ID = 'main'

export const attachmentOwnerKeyOf = (threadId: string): string => `conversation:thread:${threadId}`

export const DEFAULT_POSTURE: Posture = 'auto-edit'

export const PendingInteraction = z.enum(['approval', 'plan', 'question'])
export type PendingInteraction = z.infer<typeof PendingInteraction>

export const Thread = z.object({
  id: ThreadId,
  workspaceId: z.string(),
  sourceWorkspaceId: z.string(),
  worktree: SessionWorktree.nullable(),
  title: z.string(),
  titleSource: z.enum(['pending', 'auto', 'user']),
  posture: Posture,
  origin: z.enum(['user', 'automation']),
  state: SessionState,
  pendingInteraction: PendingInteraction.nullable(),
  hasSession: z.boolean(),
  sessionId: z.string().nullable(),
  forkedFrom: ThreadId.nullable(),
  pinned: z.boolean(),
  archived: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
})
export type Thread = z.infer<typeof Thread>

export const TurnState = z.object({
  threadId: ThreadId,
  state: SessionState,
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  startedAt: z.number().int().nullable(),
})
export type TurnState = z.infer<typeof TurnState>

export const SubmissionStatus = z.enum(['pending', 'started', 'queued', 'failed'])
export type SubmissionStatus = z.infer<typeof SubmissionStatus>

export const SubmissionAttachment = z.object({
  id: z.string().min(1),
  name: z.string(),
  mime: z.string(),
  kind: z.enum(['image', 'file']),
  size: z.number().int().nonnegative(),
  previewUrl: z.string().nullable(),
})
export type SubmissionAttachment = z.infer<typeof SubmissionAttachment>

export const SubmissionOrigin = z.enum(['user', 'automation'])
export type SubmissionOrigin = z.infer<typeof SubmissionOrigin>

export const SubmissionView = z.object({
  clientTurnId: z.string().min(1),
  threadId: ThreadId,
  text: z.string(),
  origin: SubmissionOrigin,
  attachments: z.array(SubmissionAttachment),
  skills: z.array(z.string()),
  deliverAs: z.enum(['turn', 'steer', 'followUp']),
  status: SubmissionStatus,
  turnId: z.string().nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  rev: z.number().int().nonnegative(),
  createdAt: z.number().int(),
})
export type SubmissionView = z.infer<typeof SubmissionView>

export const SUBMISSION_ERROR_TEXT: Readonly<Record<string, string>> = {
  'conversation.submit_dropped': '这句话没能发出',
  'conversation.submit_cancelled': '这句话已停止',
  'conversation.core_restarted': 'Core 已重启，这条消息没有发出',
}

export function submissionErrorText(code: string): string {
  return SUBMISSION_ERROR_TEXT[code] ?? code
}

export const QueuedItemView = z.object({
  id: z.string(),
  text: z.string(),
  deliverAs: z.enum(['steer', 'followUp']),
  createdAt: z.number().int(),
  attachments: z.array(SubmissionAttachment),
})
export type QueuedItemView = z.infer<typeof QueuedItemView>

export const QueueView = z.object({
  items: z.array(QueuedItemView),
  modes: QueueSnapshot.shape.modes,
})
export type QueueView = z.infer<typeof QueueView>

export interface TimelineSnapshot {
  readonly page: TranscriptPage
  readonly epoch: number
  readonly seq: number
  readonly submissions: readonly SubmissionView[]
  readonly turnState: TurnState
}

export const TimelineSnapshot: z.ZodType<TimelineSnapshot> = z.object({
  page: transcriptPageSchema,
  epoch: z.number().int().positive(),
  seq: z.number().int().nonnegative(),
  submissions: z.array(SubmissionView),
  turnState: TurnState,
}) as unknown as z.ZodType<TimelineSnapshot>

export const ThreadInit = z.object({
  workspaceId: z.string(),
  posture: Posture.optional(),
  model: ModelRef.optional(),
  thinking: z.string().optional(),
  worktree: z
    .object({
      from: z.string().min(1).nullable(),
      name: z.string().min(1).nullable().optional(),
    })
    .optional(),
})
export type ThreadInit = z.infer<typeof ThreadInit>
