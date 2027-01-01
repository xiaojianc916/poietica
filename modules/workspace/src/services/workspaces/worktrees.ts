import { defineServiceToken } from '@poietica/core-kernel/services'
import type {
  MissingSessionWorktree,
  Workspace,
  WorktreeBases,
  WorktreeCreatePhase,
  WorktreeNameCheck,
  WorktreeRestorePhase,
  WorktreeUiCheckout,
} from '../../contract/workspaces'

export interface WorktreeCreated {
  readonly workspace: Workspace
  readonly created: {
    readonly path: string
    readonly branch: string
    readonly baseCommit: string
    readonly repositoryRoot: string
    readonly from: string | null
  }
}

export interface WorktreesService {
  inspectCheckout(workspaceId: string): Promise<WorktreeUiCheckout>
  bases(workspaceId: string, query: string): Promise<WorktreeBases>
  validateName(workspaceId: string, name: string): Promise<WorktreeNameCheck>
  create(input: {
    readonly sourceWorkspaceId: string
    readonly threadId: string
    readonly from: string | null
    readonly name: string | null
    readonly fetch: boolean
    readonly signal?: AbortSignal
    readonly onPhase?: (phase: WorktreeCreatePhase) => void
  }): Promise<WorktreeCreated>
  restore(
    worktreeWorkspaceId: string,
    signal?: AbortSignal,
    onPhase?: (phase: WorktreeRestorePhase) => void,
  ): Promise<{ readonly path: string; readonly branchRecreated: boolean }>
  checkMissing(
    worktreeWorkspaceId: string,
    directory: string,
    restoring: boolean,
    signal?: AbortSignal,
  ): Promise<MissingSessionWorktree | null>
  removeClean(
    worktreeWorkspaceId: string,
    signal?: AbortSignal,
    admit?: () => boolean | Promise<boolean>,
  ): Promise<boolean>
  deleteRecord(worktreeWorkspaceId: string): void
}

export const WorktreesServiceToken = defineServiceToken<WorktreesService>('workspaces', 'WorktreesService')
