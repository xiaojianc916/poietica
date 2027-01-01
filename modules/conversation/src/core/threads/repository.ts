import type { ModuleDatabase, SqlValue } from '@poietica/storage/sqlite'
import type { ControlsSnapshot } from '../../contract/conversation'
import type { ThreadsRepository } from '../../services/threads'
import type { ThreadRow } from '../../services/threads/types'

interface Row {
  id: string
  workspace_id: string
  source_workspace_id: string | null
  worktree_requested: number
  worktree_from: string | null
  worktree_name: string | null
  worktree_path: string | null
  worktree_branch: string | null
  worktree_base_commit: string | null
  worktree_repository_root: string | null
  worktree_workspace_id: string | null
  worktree_locked: number
  worktree_owned: number
  worktree_restoring: number
  title: string
  title_source: string
  posture: string
  origin: string
  session_id: string | null
  session_file: string | null
  initial_model_provider: string | null
  initial_model_id: string | null
  initial_thinking: string | null
  forked_from: string | null
  pinned: number
  archived: number
  created_at: number
  updated_at: number
  controls_snapshot?: string | null
}

const COLUMNS = [
  'id',
  'workspace_id',
  'source_workspace_id',
  'worktree_requested',
  'worktree_from',
  'worktree_name',
  'worktree_path',
  'worktree_branch',
  'worktree_base_commit',
  'worktree_repository_root',
  'worktree_workspace_id',
  'worktree_locked',
  'worktree_owned',
  'worktree_restoring',
  'title',
  'title_source',
  'posture',
  'origin',
  'session_id',
  'session_file',
  'initial_model_provider',
  'initial_model_id',
  'initial_thinking',
  'forked_from',
  'pinned',
  'archived',
  'created_at',
  'updated_at',
].join(', ')

function toRow(r: Row): ThreadRow {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    sourceWorkspaceId: r.source_workspace_id ?? r.workspace_id,
    worktreeRequested: r.worktree_requested === 1,
    worktreeFrom: r.worktree_from,
    worktreeName: r.worktree_name,
    worktreePath: r.worktree_path,
    worktreeBranch: r.worktree_branch,
    worktreeBaseCommit: r.worktree_base_commit,
    worktreeRepositoryRoot: r.worktree_repository_root,
    worktreeWorkspaceId: r.worktree_workspace_id,
    worktreeLocked: r.worktree_locked === 1,
    worktreeOwned: r.worktree_owned === 1,
    worktreeRestoring: r.worktree_restoring === 1,
    title: r.title,
    titleSource: r.title_source as ThreadRow['titleSource'],
    posture: r.posture as ThreadRow['posture'],
    origin: r.origin as ThreadRow['origin'],
    sessionId: r.session_id,
    sessionFile: r.session_file,
    forkedFrom: r.forked_from,
    pinned: r.pinned === 1,
    archived: r.archived === 1,
    initialModel:
      r.initial_model_provider !== null && r.initial_model_id !== null
        ? { provider: r.initial_model_provider, id: r.initial_model_id }
        : null,
    initialThinking: r.initial_thinking,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

function parseSnapshot(text: string | null): ControlsSnapshot | null {
  if (text === null) return null
  try {
    return JSON.parse(text) as ControlsSnapshot
  } catch {
    return null
  }
}

type ThreadPatch = Partial<Omit<ThreadRow, 'id'>>

function threadPatchEntries(patch: ThreadPatch): Array<readonly [string, SqlValue]> {
  const out: Array<readonly [string, SqlValue]> = []
  const put = (column: string, value: SqlValue): void => {
    out.push([column, value])
  }
  if (patch.workspaceId !== undefined) put('workspace_id', patch.workspaceId)
  if (patch.sourceWorkspaceId !== undefined) put('source_workspace_id', patch.sourceWorkspaceId)
  if (patch.worktreeRequested !== undefined) put('worktree_requested', patch.worktreeRequested ? 1 : 0)
  if (patch.worktreeFrom !== undefined) put('worktree_from', patch.worktreeFrom)
  if (patch.worktreeName !== undefined) put('worktree_name', patch.worktreeName)
  if (patch.worktreePath !== undefined) put('worktree_path', patch.worktreePath)
  if (patch.worktreeBranch !== undefined) put('worktree_branch', patch.worktreeBranch)
  if (patch.worktreeBaseCommit !== undefined) put('worktree_base_commit', patch.worktreeBaseCommit)
  if (patch.worktreeRepositoryRoot !== undefined) put('worktree_repository_root', patch.worktreeRepositoryRoot)
  if (patch.worktreeWorkspaceId !== undefined) put('worktree_workspace_id', patch.worktreeWorkspaceId)
  if (patch.worktreeLocked !== undefined) put('worktree_locked', patch.worktreeLocked ? 1 : 0)
  if (patch.worktreeOwned !== undefined) put('worktree_owned', patch.worktreeOwned ? 1 : 0)
  if (patch.worktreeRestoring !== undefined) put('worktree_restoring', patch.worktreeRestoring ? 1 : 0)
  if (patch.title !== undefined) put('title', patch.title)
  if (patch.titleSource !== undefined) put('title_source', patch.titleSource)
  if (patch.posture !== undefined) put('posture', patch.posture)
  if (patch.origin !== undefined) put('origin', patch.origin)
  if (patch.sessionId !== undefined) put('session_id', patch.sessionId)
  if (patch.sessionFile !== undefined) put('session_file', patch.sessionFile)
  if (patch.forkedFrom !== undefined) put('forked_from', patch.forkedFrom)
  if (patch.pinned !== undefined) put('pinned', patch.pinned ? 1 : 0)
  if (patch.archived !== undefined) put('archived', patch.archived ? 1 : 0)
  if (patch.initialModel !== undefined) {
    put('initial_model_provider', patch.initialModel?.provider ?? null)
    put('initial_model_id', patch.initialModel?.id ?? null)
  }
  if (patch.initialThinking !== undefined) put('initial_thinking', patch.initialThinking)
  if (patch.createdAt !== undefined) put('created_at', patch.createdAt)
  if (patch.updatedAt !== undefined) put('updated_at', patch.updatedAt)
  return out
}

export function createThreadsRepository(db: ModuleDatabase): ThreadsRepository {
  const find = db.prepare<Row>(`SELECT ${COLUMNS} FROM conversation_threads WHERE id = ?`)

  return {
    insert(row) {
      db.prepare(
        `INSERT INTO conversation_threads (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        row.id,
        row.workspaceId,
        row.sourceWorkspaceId,
        row.worktreeRequested ? 1 : 0,
        row.worktreeFrom,
        row.worktreeName,
        row.worktreePath,
        row.worktreeBranch,
        row.worktreeBaseCommit,
        row.worktreeRepositoryRoot,
        row.worktreeWorkspaceId,
        row.worktreeLocked ? 1 : 0,
        row.worktreeOwned ? 1 : 0,
        row.worktreeRestoring ? 1 : 0,
        row.title,
        row.titleSource,
        row.posture,
        row.origin,
        row.sessionId,
        row.sessionFile,
        row.initialModel?.provider ?? null,
        row.initialModel?.id ?? null,
        row.initialThinking,
        row.forkedFrom,
        row.pinned ? 1 : 0,
        row.archived ? 1 : 0,
        row.createdAt,
        row.updatedAt,
      )
    },
    get(id) {
      const r = find.get(id)
      return r === null || r === undefined ? null : toRow(r)
    },
    list(q) {
      const where: string[] = []
      const params: SqlValue[] = []
      if (q.workspaceId !== undefined) {
        where.push('source_workspace_id = ?')
        params.push(q.workspaceId)
      }
      if (!q.includeArchived) where.push('archived = 0')
      const sql = `SELECT ${COLUMNS} FROM conversation_threads${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY pinned DESC, updated_at DESC`
      return db
        .prepare<Row>(sql)
        .all(...params)
        .map(toRow)
    },
    update(id, patch) {
      const entries = threadPatchEntries(patch)
      if (entries.length === 0) return
      const sets = entries.map(([column]) => `${column} = ?`)
      db.prepare(`UPDATE conversation_threads SET ${sets.join(', ')} WHERE id = ?`).run(
        ...entries.map(([, value]) => value),
        id,
      )
    },
    delete(id) {
      db.prepare('DELETE FROM conversation_threads WHERE id = ?').run(id)
    },
    listByWorkspace(workspaceId) {
      return db
        .prepare<Row>(
          `SELECT ${COLUMNS} FROM conversation_threads WHERE source_workspace_id = ? OR (source_workspace_id IS NULL AND workspace_id = ?) ORDER BY pinned DESC, updated_at DESC`,
        )
        .all(workspaceId, workspaceId)
        .map(toRow)
    },
    controlsSnapshot(id) {
      const r = db
        .prepare<{ controls_snapshot: string | null }>(
          'SELECT controls_snapshot FROM conversation_threads WHERE id = ?',
        )
        .get(id)
      return r === null || r === undefined ? null : parseSnapshot(r.controls_snapshot)
    },
    saveControlsSnapshot(id, snapshot) {
      const text = JSON.stringify(snapshot)
      db.prepare(
        'UPDATE conversation_threads SET controls_snapshot = ? WHERE id = ? AND controls_snapshot IS NOT ?',
      ).run(text, id, text)
    },
    listBound() {
      return db
        .prepare<{ id: string; session_file: string }>(
          'SELECT id, session_file FROM conversation_threads WHERE session_file IS NOT NULL',
        )
        .all()
        .map((r) => ({ id: r.id, sessionFile: r.session_file }))
    },
  }
}
