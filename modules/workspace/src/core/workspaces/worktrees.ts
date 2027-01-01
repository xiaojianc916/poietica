import { AppError, createId, errorMessageOf, WORKTREE_DIRECTORY, WORKTREE_NAME_PREFIX } from '@poietica/foundation'
import { resolvePathKey as pathKey } from '@poietica/foundation/platform'
import {
  checkWorktreeMissing,
  createWorktree,
  inspectSourceCheckout,
  listWorktreeBases,
  removeWorktreeIfClean,
  restoreWorktree,
  validateWorktreeBranch,
  type WorktreeConfig,
  WorktreeError,
  type WorktreeErrorCode,
} from '@poietica/git/worktree'
import type { Workspace } from '../../contract/workspaces'
import { workspacesErrors } from '../../contract/workspaces/errors'
import type { WorkspacesService } from '../../services/workspaces'
import type { WorktreesService } from '../../services/workspaces/worktrees'
import { type WorkspaceRow, type WorkspacesRepository, workspaceOf } from './repository'

interface WorktreesServiceDeps {
  readonly repo: WorkspacesRepository
  readonly workspaces: WorkspacesService
  readonly clock: { now(): number }
  readonly emitChanged: () => void
  readonly config?: Partial<WorktreeConfig>
}

const CONFIG: WorktreeConfig = {
  directory: WORKTREE_DIRECTORY,
  namePrefix: WORKTREE_NAME_PREFIX,
  gitCommand: 'git',
  timeoutMs: 300_000,
  queryTimeoutMs: 10_000,
  maxOutputBytes: 65_536,
  maxBaseBranches: 50,
  maxBaseListBytes: 8_388_608,
}

const ERROR_CODES: Record<WorktreeErrorCode, string> = {
  WORKTREE_INVALID_ARGUMENT: workspacesErrors.worktree_invalid_argument,
  WORKTREE_ALREADY_EXISTS: workspacesErrors.worktree_already_exists,
  WORKTREE_LOCKED: workspacesErrors.worktree_locked,
  WORKTREE_NOT_FOUND: workspacesErrors.worktree_not_found,
  WORKTREE_NOT_ENTERED: workspacesErrors.worktree_not_found,
  WORKTREE_COMMAND_FAILED: workspacesErrors.worktree_command_failed,
  WORKTREE_OUTPUT_TOO_LARGE: workspacesErrors.worktree_output_too_large,
  WORKTREE_TIMEOUT: workspacesErrors.worktree_timeout,
  WORKTREE_HOST_UNSUPPORTED: workspacesErrors.worktree_unavailable,
  WORKTREE_UNAVAILABLE: workspacesErrors.worktree_unavailable,
  WORKTREE_NOT_A_CHECKOUT: workspacesErrors.worktree_not_a_checkout,
  WORKTREE_SESSION_STARTED: workspacesErrors.worktree_unavailable,
  WORKTREE_SESSION_BUSY: workspacesErrors.worktree_unavailable,
  WORKTREE_NOT_WAITING: workspacesErrors.worktree_unavailable,
  WORKTREE_NO_SESSION_WORKTREE: workspacesErrors.worktree_not_found,
}

function translated(error: unknown, signal?: AbortSignal): never {
  if (signal?.aborted === true) throw error
  if (error instanceof WorktreeError) {
    throw new AppError(ERROR_CODES[error.code], error.message, { worktreeCode: error.code })
  }
  throw error
}

export function createWorktreesService(d: WorktreesServiceDeps): WorktreesService {
  const config: WorktreeConfig = { ...CONFIG, ...(d.config ?? {}) }

  const requireWorktree = (id: string): WorkspaceRow => {
    const row = d.repo.get(id)
    if (row === null || row.mode !== 'worktree') {
      throw new AppError(workspacesErrors.worktree_not_found, '没有找到这个工作树')
    }
    return row
  }

  const createdInput = (
    row: WorkspaceRow,
  ): {
    readonly path: string
    readonly branch: string
    readonly baseCommit: string
    readonly repositoryRoot: string
  } => {
    if (row.repositoryRoot === null || row.baseCommit === null || row.branch === null) {
      throw new AppError(workspacesErrors.worktree_not_found, '工作树记录不完整')
    }
    return { path: row.path, branch: row.branch, baseCommit: row.baseCommit, repositoryRoot: row.repositoryRoot }
  }

  return {
    async inspectCheckout(workspaceId) {
      const workspace = d.workspaces.requireUsable(workspaceId)
      try {
        const source = await inspectSourceCheckout(workspace.path, undefined, config)
        if (source === null) return { state: 'none' }
        return { state: 'ready', checkout: { branch: source.branch, commit: source.commit } }
      } catch (error) {
        return { state: 'failed', message: errorMessageOf(error) }
      }
    },
    async bases(workspaceId, query) {
      const workspace = d.workspaces.requireUsable(workspaceId)
      try {
        const result = await listWorktreeBases(workspace.path, query, undefined, config)
        return {
          current: result.current === null ? null : { ...result.current },
          defaults: result.defaults.map((entry) => ({ ...entry })),
          local: result.local.map((entry) => ({ ...entry })),
          remotes: result.remotes.map((remote) => ({
            name: remote.name,
            repository: remote.repository,
            branches: remote.branches.map((entry) => ({ ...entry })),
          })),
        }
      } catch (error) {
        return translated(error)
      }
    },
    async validateName(workspaceId, name) {
      const workspace = d.workspaces.requireUsable(workspaceId)
      try {
        return await validateWorktreeBranch(workspace.path, name, undefined, config)
      } catch (error) {
        return translated(error)
      }
    },
    async create(input) {
      const source = d.workspaces.requireUsable(input.sourceWorkspaceId)
      let created: Awaited<ReturnType<typeof createWorktree>>
      try {
        created = await createWorktree({
          repoPath: source.path,
          ...(input.name === null ? {} : { name: input.name }),
          ...(input.from === null ? {} : { from: input.from }),
          fetch: input.fetch,
          sessionId: input.threadId,
          ...(input.signal === undefined ? {} : { signal: input.signal }),
          ...(input.onPhase === undefined ? {} : { onPhase: input.onPhase }),
          config,
        })
      } catch (error) {
        return translated(error, input.signal)
      }
      const now = d.clock.now()
      const row: WorkspaceRow = {
        id: createId(),
        path: created.path,
        pathKey: pathKey(created.path),
        name: created.branch,
        createdAt: now,
        lastOpenedAt: now,
        mode: 'worktree',
        sourceWorkspaceId: source.id,
        repositoryRoot: created.repositoryRoot,
        from: input.from,
        baseCommit: created.baseCommit,
        branch: created.branch,
      }
      d.repo.insert(row)
      d.emitChanged()
      const workspace: Workspace = workspaceOf(row, true)
      return { workspace, created: { ...created, from: input.from } }
    },
    async restore(worktreeWorkspaceId, signal, onPhase) {
      const row = requireWorktree(worktreeWorkspaceId)
      const created = createdInput(row)
      try {
        return await restoreWorktree({
          repositoryRoot: created.repositoryRoot,
          path: created.path,
          branch: created.branch,
          baseCommit: created.baseCommit,
          ...(signal === undefined ? {} : { signal }),
          ...(onPhase === undefined ? {} : { onPhase }),
          config,
        })
      } catch (error) {
        return translated(error, signal)
      }
    },
    async checkMissing(worktreeWorkspaceId, directory, restoring, signal) {
      const row = d.repo.get(worktreeWorkspaceId)
      if (row === null || row.mode !== 'worktree') return null
      const created = createdInput(row)
      try {
        return await checkWorktreeMissing(
          { created, directory, restoring, ...(signal === undefined ? {} : { signal }) },
          config,
        )
      } catch (error) {
        return translated(error, signal)
      }
    },
    async removeClean(worktreeWorkspaceId, signal, admit) {
      const row = d.repo.get(worktreeWorkspaceId)
      if (row === null || row.mode !== 'worktree') return false
      const created = createdInput(row)
      let removed: boolean
      try {
        removed = await removeWorktreeIfClean(
          { created, ...(signal === undefined ? {} : { signal }), ...(admit === undefined ? {} : { admit }) },
          config,
        )
      } catch (error) {
        return translated(error, signal)
      }
      if (removed) {
        d.repo.delete(worktreeWorkspaceId)
        d.emitChanged()
      }
      return removed
    },
    deleteRecord(worktreeWorkspaceId) {
      if (d.repo.get(worktreeWorkspaceId) === null) return
      d.repo.delete(worktreeWorkspaceId)
      d.emitChanged()
    },
  }
}
