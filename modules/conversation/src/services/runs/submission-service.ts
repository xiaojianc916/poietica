import { defineServiceToken } from '@poietica/core-kernel/services'
import type { EngineSession, QueueOutcome, QueueSnapshot } from '@poietica/runtime/contract'
import type { TranscriptPage } from '@poietica/runtime/model'
import {
  type QueueView,
  type SubmissionAttachment,
  type SubmissionOrigin,
  type SubmissionView,
  submissionErrorText,
} from '../../contract/conversation'
import type { CollectedContext } from './turn-context'

export interface SubmissionWorkspacesPort {
  requireUsable(id: string): { readonly path: string }
  get(id: string): { readonly path: string } | null
}

export interface SubmissionResolvedAttachment {
  readonly kind: 'image' | 'file'
  readonly path: string
  readonly mime: string
  readonly name: string
}

export interface SubmissionAttachmentsPort {
  describe(ids: readonly string[]): readonly SubmissionAttachment[]
  retain(ids: readonly string[], ownerKey: string): void
  resolve(ids: readonly string[]): readonly SubmissionResolvedAttachment[]
}

export interface SubmissionCheckpointsPort {
  beginTurn(input: { threadId: string; clientTurnId: string }): Promise<void>
}

export interface SubmissionWriteLeasePort {
  acquire(input: {
    workspaceId: string
    threadId: string
    runId?: string
    ttlMs?: number
  }):
    | { readonly granted: true; readonly lease: { readonly id: string } }
    | { readonly granted: false; readonly holder: { readonly threadId: string } }
  release(leaseId: string): void
}

export interface SubmissionWorktreesPort {
  beforeDelivery(threadId: string): Promise<void>
}

export interface SubmissionServicePorts {
  readonly workspaces: SubmissionWorkspacesPort
  readonly worktrees?: SubmissionWorktreesPort
  readonly attachments: SubmissionAttachmentsPort
  readonly checkpoints?: SubmissionCheckpointsPort
  readonly writeLease?: SubmissionWriteLeasePort
  readonly requireThread: (threadId: string) => {
    readonly id: string
    readonly workspaceId: string
    readonly worktreePath?: string | null
  }
  readonly autoTitle: (threadId: string, text: string) => void
  readonly markActivity: (threadId: string) => void
  readonly emitChanged: (submission: SubmissionView) => void
  readonly emitRemoved: (p: { threadId: string; clientTurnId: string }) => void
  readonly emitFailed: (p: {
    threadId: string
    clientTurnId: string
    deliverAs: 'turn' | 'steer' | 'followUp'
    error: { code: string; message: string }
  }) => void
  readonly acquireSession: (threadId: string) => Promise<EngineSession>
  readonly emitUserMessage: (p: { threadId: string; at: number }) => void
  readonly collectContext?: (threadId: string) => CollectedContext
}

export interface SubmissionService {
  configure(ports: SubmissionServicePorts): void
  submit(input: {
    threadId: string
    clientTurnId: string
    text: string
    attachmentIds: readonly string[]
    skills: readonly string[]
    deliverAs: 'turn' | 'steer' | 'followUp'
    origin?: SubmissionOrigin | undefined
  }): SubmissionView
  retry(clientTurnId: string): SubmissionView
  discard(clientTurnId: string): { threadId: string; clientTurnId: string }
  settleQueued(threadId: string, clientTurnId: string, outcome: QueueOutcome): void
  viewOfThread(threadId: string): SubmissionView[]
  stampPage(threadId: string, page: TranscriptPage): TranscriptPage
  queueViewOf(threadId: string, snapshot: QueueSnapshot): QueueView
  clientTurnIdOf(threadId: string, turnId: string): string | null
  turnIdOf(clientTurnId: string): string | null
  claimPendingTurn(threadId: string): string | null
  markTurn(threadId: string, clientTurnId: string, turnId: string): void
  settleUnstarted(threadId: string, error: { code: string; message: string }): void
  releaseWriteLease(threadId: string): void
  cancelUnhanded(threadId: string): void
  cancelUnhandedTurn(threadId: string, expected?: string): void
  activeClientTurnId(threadId: string): string | null
  recoverOnStart(): void
  forget(threadId: string): void
  has(threadId: string): boolean
}

export const SubmissionServiceToken = defineServiceToken<SubmissionService>('runs', 'SubmissionService')

export const SubmissionErrorCode = {
  threadNotFound: 'conversation.thread_not_found',
  threadBusy: 'conversation.thread_busy',
  submitDropped: 'conversation.submit_dropped',
  submitCancelled: 'conversation.submit_cancelled',
  coreRestarted: 'conversation.core_restarted',
} as const

export function submissionFailure(code: string): { code: string; message: string } {
  return { code, message: submissionErrorText(code) }
}
