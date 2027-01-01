import type { ModelRef, Posture } from '@poietica/runtime/contract'
import type { ControlsSnapshot } from '../../contract/conversation'

export interface ThreadRow {
  id: string
  workspaceId: string
  sourceWorkspaceId: string
  worktreeRequested: boolean
  worktreeFrom: string | null
  worktreeName: string | null
  worktreePath: string | null
  worktreeBranch: string | null
  worktreeBaseCommit: string | null
  worktreeRepositoryRoot: string | null
  worktreeWorkspaceId: string | null
  worktreeLocked: boolean
  worktreeOwned: boolean
  worktreeRestoring: boolean
  title: string
  titleSource: 'pending' | 'auto' | 'user'
  posture: Posture
  origin: 'user' | 'automation'
  sessionId: string | null
  sessionFile: string | null
  forkedFrom: string | null
  pinned: boolean
  archived: boolean
  initialModel: ModelRef | null
  initialThinking: string | null
  createdAt: number
  updatedAt: number
}

export interface ThreadsRepository {
  insert(row: ThreadRow): void
  get(id: string): ThreadRow | null
  list(q: { workspaceId?: string | undefined; includeArchived: boolean }): ThreadRow[]
  update(id: string, patch: Partial<Omit<ThreadRow, 'id'>>): void
  delete(id: string): void
  listByWorkspace(workspaceId: string): ThreadRow[]
  listBound(): Array<{ readonly id: string; readonly sessionFile: string }>
  controlsSnapshot(id: string): ControlsSnapshot | null
  saveControlsSnapshot(id: string, snapshot: ControlsSnapshot): void
}
