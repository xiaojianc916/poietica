import { defineServiceToken } from '@poietica/core-kernel/services'
import type { EngineSession, ModelRef, OpenSessionSpec, Posture, RuntimeServices } from '@poietica/runtime/contract'
import type { Thread, TurnState } from '../../contract/conversation'
import { attachmentOwnerKeyOf } from '../../contract/conversation'
import type { ThreadRow } from './types'

export interface ThreadsRuntimePort {
  readonly sessionFiles: RuntimeServices['sessions']['sessionFiles']
}

export interface ThreadsWorkspacesPort {
  requireUsable(id: string): { readonly path: string; readonly mode?: 'local' | 'worktree' }
}

export interface ThreadsAttachmentsPort {
  copyOwner(from: string, to: string): void
  releaseOwner(ownerKey: string): void
}

export interface ThreadsTimelinePort {
  resetAdvanced(threadId: string): void
  dropHistory(threadId: string): void
  disposeThread(threadId: string): void
}

export interface ThreadServicePorts {
  readonly runtime: ThreadsRuntimePort
  readonly workspaces: ThreadsWorkspacesPort
  readonly attachments: ThreadsAttachmentsPort
  readonly hub: ThreadsTimelinePort
  readonly sessionState: (threadId: string) => TurnState['state']
  readonly peekSession: (threadId: string) => EngineSession | undefined
  readonly isOpening: (threadId: string) => boolean
  readonly releaseSession: (threadId: string) => Promise<void>
  readonly emitThreadUpdated: (thread: Thread) => void
  readonly emitThreadRemoved: (threadId: string) => void
  readonly onThreadRemoved: (threadId: string) => void
  readonly onThreadDeleted?: (threadId: string) => void
  readonly onThreadArchived?: (row: import('./types').ThreadRow) => void
  readonly onThreadUnarchived?: (row: import('./types').ThreadRow) => void
  readonly onThreadDeletedRow?: (row: import('./types').ThreadRow) => void
}

export interface ThreadsService {
  configure(ports: ThreadServicePorts): void
  row(id: string): ThreadRow | null
  requireRow(id: string): ThreadRow
  threadOf(row: ThreadRow): Thread
  pendingInteractionOf(threadId: string): Thread['pendingInteraction']
  stateOf(threadId: string): TurnState['state']
  list(q: { workspaceId?: string | undefined; includeArchived: boolean }): Thread[]
  create(init: {
    workspaceId: string
    posture?: Posture | undefined
    model?: ModelRef | undefined
    thinking?: string | undefined
    title?: string
    origin?: 'user' | 'automation'
    worktree?: { readonly from: string | null; readonly name?: string | null | undefined } | undefined
  }): ThreadRow
  rename(id: string, title: string): Promise<ThreadRow>
  setPinned(id: string, pinned: boolean): ThreadRow
  setArchived(id: string, archived: boolean): ThreadRow
  setPosture(id: string, posture: Posture): void
  markActivity(threadId: string): void
  autoTitle(threadId: string, text: string): void
  setTitleFromSession(threadId: string, title: string, source: 'auto' | 'user', sessionFile: string): void
  rebindSession(threadId: string, sessionId: string, from: string, to: string): void
  describe(threadId: string): OpenSessionSpec
  onOpened(threadId: string, session: EngineSession): void
  onReleased(threadId: string): void
  delete(threadId: string): Promise<void>
  fork(threadId: string, keepTurns: number | undefined, title?: string): Promise<ThreadRow>
  exportThread(threadId: string, format: 'html' | 'markdown', targetPath: string): Promise<{ path: string }>
  shareThread(threadId: string): Promise<{ url: string; truncated: boolean }>
  removeWorkspaceThreads(workspaceId: string): Promise<void>
  reclaimPending(): Promise<{ reclaimed: number; failed: number }>
  reconcileSessionFiles(): Promise<{ unbound: number }>
}

export const ThreadsServiceToken = defineServiceToken<ThreadsService>('threads', 'ThreadsService')

export const ownerKeyOf = attachmentOwnerKeyOf

export const ThreadsErrorCode = {
  notFound: 'conversation.thread_not_found',
  busy: 'conversation.thread_busy',
  empty: 'conversation.thread_empty',
  worktreeNotLocal: 'conversation.worktree_not_local',
  worktreeInvalidArgument: 'conversation.worktree_invalid_argument',
} as const
