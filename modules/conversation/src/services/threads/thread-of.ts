import type { SessionWorktree } from '@poietica/workspace/contract'
import type { Thread } from '../../contract/conversation'
import type { ThreadRow } from './types'

export function worktreeOfRow(row: ThreadRow): SessionWorktree | null {
  if (
    row.worktreePath === null ||
    row.worktreeBranch === null ||
    row.worktreeBaseCommit === null ||
    row.worktreeRepositoryRoot === null
  ) {
    return null
  }
  return {
    path: row.worktreePath,
    branch: row.worktreeBranch,
    from: row.worktreeFrom,
    baseCommit: row.worktreeBaseCommit,
    repositoryRoot: row.worktreeRepositoryRoot,
  }
}

export function threadOf(
  row: ThreadRow,
  state: Thread['state'],
  pendingInteraction: Thread['pendingInteraction'],
): Thread {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    sourceWorkspaceId: row.sourceWorkspaceId,
    worktree: worktreeOfRow(row),
    title: row.title,
    titleSource: row.titleSource,
    posture: row.posture,
    origin: row.origin,
    state,
    pendingInteraction,
    hasSession: row.sessionFile !== null,
    sessionId: row.sessionId,
    forkedFrom: row.forkedFrom,
    pinned: row.pinned,
    archived: row.archived,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
