import path from 'node:path'
import { AppError, type Clock, createId, SystemErrorCode } from '@poietica/foundation'
import { resolvePathKey as pathKey } from '@poietica/foundation/platform'
import type { Workspace } from '../../contract/workspaces'
import { workspacesErrors } from '../../contract/workspaces/errors'
import type { WorkspaceRemoved } from '../../services/workspaces'
import { type WorkspaceRow, type WorkspacesRepository, workspaceOf } from './repository'

export interface WorkspacesService {
  get(id: string): Workspace | null
  requireUsable(id: string): Workspace
  list(): readonly Workspace[]
}

export interface WorkspacesServiceDeps {
  readonly repo: WorkspacesRepository
  readonly clock: Clock
  readonly emitChanged: () => void
  readonly transaction: <T>(fn: () => T) => T
  readonly onRemoved: (e: WorkspaceRemoved) => void
  readonly fs: {
    isDirectory(p: string): boolean
  }
}

export interface WorkspacesApi extends WorkspacesService {
  add(p: string, name?: string): Workspace
  rename(id: string, name: string): Workspace
  remove(id: string): Promise<void>
  touch(id: string): void
}

export function nameOfPath(p: string): string {
  const resolved = path.resolve(p)
  const base = path.basename(resolved)
  if (base !== '') return base
  const parsed = path.parse(resolved)
  return parsed.root.replace(/[\\/]+$/, '') || parsed.root
}

export function createWorkspacesService(d: WorkspacesServiceDeps): WorkspacesApi {
  const exists = (p: string): boolean => {
    try {
      return d.fs.isDirectory(p)
    } catch {
      return false
    }
  }

  const toEntity = (row: WorkspaceRow): Workspace => workspaceOf(row, exists(row.path))

  const requireRow = (id: string): WorkspaceRow => {
    const row = d.repo.get(id)
    if (row === null) throw new AppError(workspacesErrors.not_found, '工作区不存在')
    return row
  }

  return {
    list() {
      return d.repo.list().map(toEntity)
    },
    get(id) {
      const row = d.repo.get(id)
      return row === null ? null : toEntity(row)
    },
    requireUsable(id) {
      const row = requireRow(id)
      if (!exists(row.path)) throw new AppError(workspacesErrors.directory_missing, '工作区文件夹已不存在')
      return toEntity(row)
    },
    add(p, name) {
      if (!exists(p)) throw new AppError(workspacesErrors.not_a_directory, '所选路径不是文件夹')
      const resolved = path.resolve(p)
      const key = pathKey(resolved)
      const existing = d.repo.findByKey(key)
      const now = d.clock.now()
      if (existing !== null) {
        d.repo.update(existing.id, { lastOpenedAt: now })
        return toEntity({ ...existing, lastOpenedAt: now })
      }
      const row: WorkspaceRow = {
        id: createId(),
        path: resolved,
        pathKey: key,
        name: name === undefined || name.trim() === '' ? nameOfPath(resolved) : name.trim(),
        createdAt: now,
        lastOpenedAt: now,
        mode: 'local',
        sourceWorkspaceId: null,
        repositoryRoot: null,
        from: null,
        baseCommit: null,
        branch: null,
      }
      d.repo.insert(row)
      d.emitChanged()
      return toEntity(row)
    },
    rename(id, name) {
      const row = requireRow(id)
      if (row.mode === 'worktree')
        throw new AppError(workspacesErrors.worktree_managed, '工作树由对话管理，不能作为工作区重命名')
      const trimmed = name.trim()
      if (trimmed === '') throw new AppError(SystemErrorCode.invalidParams, '工作区名字不能为空')
      d.repo.update(id, { name: trimmed })
      d.emitChanged()
      return toEntity({ ...row, name: trimmed })
    },
    async remove(id) {
      const row = requireRow(id)
      if (row.mode === 'worktree')
        throw new AppError(workspacesErrors.worktree_managed, '工作树由对话管理，不能作为工作区移除')
      d.transaction(() => {
        d.repo.delete(id)
        d.onRemoved({ workspaceId: id, path: row.path })
      })
      d.emitChanged()
    },
    touch(id) {
      const row = requireRow(id)
      d.repo.update(id, { lastOpenedAt: d.clock.now() })
      void row
    },
  }
}
