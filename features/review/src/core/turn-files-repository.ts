import type { ModuleDatabase } from '@poietica/storage-sqlite'

export interface TurnFileRow {
  readonly threadId: string
  readonly turn: number
  readonly path: string
  readonly before: string | null
  readonly after: string | null
  readonly state: 'applied' | 'reverted'
  readonly createdAt: number
}

interface Raw {
  thread_id: string
  turn: number
  path: string
  before: string | null
  after: string | null
  state: string
  created_at: number
}

const COLUMNS = 'thread_id, turn, path, before, after, state, created_at'

function toRow(r: Raw): TurnFileRow {
  return {
    threadId: r.thread_id,
    turn: r.turn,
    path: r.path,
    before: r.before,
    after: r.after,
    state: r.state as TurnFileRow['state'],
    createdAt: r.created_at,
  }
}

export interface TurnFilesRepository {
  upsert(row: Omit<TurnFileRow, 'state'>): void
  listByThread(threadId: string): TurnFileRow[]
  listByTurn(threadId: string, turn: number): TurnFileRow[]
  markReverted(threadId: string, turn: number, at?: number): void
  isTurnReverted(threadId: string, turn: number): boolean
  revertedTurns(threadId: string): Set<number>
  removeThread(threadId: string): void
}

export function createTurnFilesRepository(db: ModuleDatabase): TurnFilesRepository {
  const run = (sql: string, ...params: readonly (string | number | null)[]): void => {
    db.prepare(sql).run(...(params as never[]))
  }

  return {
    upsert(row) {
      run(
        `INSERT INTO review_turn_files (${COLUMNS}) VALUES (?, ?, ?, ?, ?, 'applied', ?)
         ON CONFLICT (thread_id, turn, path) DO UPDATE SET after = excluded.after`,
        row.threadId,
        row.turn,
        row.path,
        row.before,
        row.after,
        row.createdAt,
      )
    },
    listByThread(threadId) {
      return db
        .prepare<Raw>(`SELECT ${COLUMNS} FROM review_turn_files WHERE thread_id = ? ORDER BY turn, path`)
        .all(threadId)
        .map(toRow)
    },
    listByTurn(threadId, turn) {
      return db
        .prepare<Raw>(`SELECT ${COLUMNS} FROM review_turn_files WHERE thread_id = ? AND turn = ? ORDER BY path`)
        .all(threadId, turn)
        .map(toRow)
    },
    markReverted(threadId, turn, at = Date.now()) {
      run("UPDATE review_turn_files SET state = 'reverted' WHERE thread_id = ? AND turn = ?", threadId, turn)
      run(
        `INSERT INTO review_reverted_turns (thread_id, turn, reverted_at) VALUES (?, ?, ?)
         ON CONFLICT (thread_id, turn) DO UPDATE SET reverted_at = excluded.reverted_at`,
        threadId,
        turn,
        at,
      )
    },
    isTurnReverted(threadId, turn) {
      return (
        db.prepare('SELECT 1 FROM review_reverted_turns WHERE thread_id = ? AND turn = ?').get(threadId, turn) !== null
      )
    },
    revertedTurns(threadId) {
      return new Set(
        db
          .prepare<{ turn: number }>('SELECT turn FROM review_reverted_turns WHERE thread_id = ?')
          .all(threadId)
          .map((row) => row.turn),
      )
    },
    removeThread(threadId) {
      run('DELETE FROM review_turn_files WHERE thread_id = ?', threadId)
      run('DELETE FROM review_reverted_turns WHERE thread_id = ?', threadId)
    },
  }
}
