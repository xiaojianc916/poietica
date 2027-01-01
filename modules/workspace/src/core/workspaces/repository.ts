import type { ModuleDatabase, SqlValue } from '@poietica/storage/sqlite'
import type { Workspace } from '../../contract/workspaces'

export interface WorkspaceRow {
  id: string
  path: string
  pathKey: string
  name: string
  createdAt: number
  lastOpenedAt: number
  mode: 'local' | 'worktree'
  sourceWorkspaceId: string | null
  repositoryRoot: string | null
  from: string | null
  baseCommit: string | null
  branch: string | null
}

interface Row {
  id: string
  path: string
  path_key: string
  name: string
  created_at: number
  last_opened_at: number
  mode: string
  source_workspace_id: string | null
  repository_root: string | null
  base_ref: string | null
  base_commit: string | null
  branch: string | null
}

export interface WorkspacesRepository {
  insert(row: WorkspaceRow): void
  get(id: string): WorkspaceRow | null
  findByKey(pathKey: string): WorkspaceRow | null
  list(): WorkspaceRow[]
  update(id: string, patch: Partial<Omit<WorkspaceRow, 'id'>>): void
  delete(id: string): void
}

const COLUMNS =
  'id, path, path_key, name, created_at, last_opened_at, mode, source_workspace_id, repository_root, base_ref, base_commit, branch'

const UPDATABLE = [
  ['path', 'path'],
  ['pathKey', 'path_key'],
  ['name', 'name'],
  ['createdAt', 'created_at'],
  ['lastOpenedAt', 'last_opened_at'],
  ['mode', 'mode'],
  ['sourceWorkspaceId', 'source_workspace_id'],
  ['repositoryRoot', 'repository_root'],
  ['from', 'base_ref'],
  ['baseCommit', 'base_commit'],
  ['branch', 'branch'],
] as const satisfies readonly (readonly [keyof Omit<WorkspaceRow, 'id'>, string])[]

function toRow(r: Row): WorkspaceRow {
  return {
    id: r.id,
    path: r.path,
    pathKey: r.path_key,
    name: r.name,
    createdAt: r.created_at,
    lastOpenedAt: r.last_opened_at,
    mode: r.mode === 'worktree' ? 'worktree' : 'local',
    sourceWorkspaceId: r.source_workspace_id,
    repositoryRoot: r.repository_root,
    from: r.base_ref,
    baseCommit: r.base_commit,
    branch: r.branch,
  }
}

export function workspaceOf(row: WorkspaceRow, exists: boolean): Workspace {
  return {
    id: row.id,
    path: row.path,
    name: row.name,
    createdAt: row.createdAt,
    lastOpenedAt: row.lastOpenedAt,
    exists,
    mode: row.mode,
    sourceWorkspaceId: row.sourceWorkspaceId,
    repositoryRoot: row.repositoryRoot,
    from: row.from,
    baseCommit: row.baseCommit,
    branch: row.branch,
  }
}

export function createWorkspacesRepository(db: ModuleDatabase): WorkspacesRepository {
  return {
    insert(row) {
      db.prepare(`INSERT INTO workspaces_workspaces (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        row.id,
        row.path,
        row.pathKey,
        row.name,
        row.createdAt,
        row.lastOpenedAt,
        row.mode,
        row.sourceWorkspaceId,
        row.repositoryRoot,
        row.from,
        row.baseCommit,
        row.branch,
      )
    },
    get(id) {
      const r = db.prepare<Row>(`SELECT ${COLUMNS} FROM workspaces_workspaces WHERE id = ?`).get(id)
      return r === null || r === undefined ? null : toRow(r)
    },
    findByKey(key) {
      const r = db.prepare<Row>(`SELECT ${COLUMNS} FROM workspaces_workspaces WHERE path_key = ?`).get(key)
      return r === null || r === undefined ? null : toRow(r)
    },
    list() {
      return db
        .prepare<Row>(`SELECT ${COLUMNS} FROM workspaces_workspaces ORDER BY last_opened_at DESC`)
        .all()
        .map(toRow)
    },
    update(id, patch) {
      const sets: string[] = []
      const params: SqlValue[] = []
      for (const [key, column] of UPDATABLE) {
        const value = patch[key]
        if (value === undefined) continue
        sets.push(`${column} = ?`)
        params.push(value)
      }
      if (sets.length === 0) return
      params.push(id)
      db.prepare(`UPDATE workspaces_workspaces SET ${sets.join(', ')} WHERE id = ?`).run(...params)
    },
    delete(id) {
      db.prepare('DELETE FROM workspaces_workspaces WHERE id = ?').run(id)
    },
  }
}
