import type { ModuleDatabase } from '@poietica/storage/sqlite'

export interface RevertedTurnsRepository {
  markReverted(threadId: string, turn: number, at?: number): void
  isTurnReverted(threadId: string, turn: number): boolean
  revertedTurns(threadId: string): Set<number>
  removeThread(threadId: string): void
}

export function createRevertedTurnsRepository(db: ModuleDatabase): RevertedTurnsRepository {
  const run = (sql: string, ...params: readonly (string | number)[]): void => {
    db.prepare(sql).run(...(params as never[]))
  }

  return {
    markReverted(threadId, turn, at = Date.now()) {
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
      run('DELETE FROM review_reverted_turns WHERE thread_id = ?', threadId)
    },
  }
}
