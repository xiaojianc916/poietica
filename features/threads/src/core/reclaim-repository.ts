import type { ModuleDatabase } from '@poietica/storage-sqlite'

export interface ReclaimEntry {
  readonly sessionFile: string
  readonly threadId: string
  readonly attempts: number
  readonly lastError: string | null
}

export interface ReclaimRepository {
  enqueue(sessionFile: string, threadId: string, now: number): void
  pending(): ReclaimEntry[]
  done(sessionFile: string): void
  failed(sessionFile: string, error: string, now: number): void
}

interface Row {
  session_file: string
  thread_id: string
  attempts: number
  last_error: string | null
}

export function createReclaimRepository(db: ModuleDatabase): ReclaimRepository {
  return {
    enqueue(sessionFile, threadId, now) {
      db.prepare(
        `INSERT INTO conversation_reclaim (session_file, thread_id, attempts, last_error, created_at, updated_at)
         VALUES (?, ?, 0, NULL, ?, ?)
         ON CONFLICT (session_file) DO UPDATE SET thread_id = excluded.thread_id, updated_at = excluded.updated_at`,
      ).run(sessionFile, threadId, now, now)
    },
    pending() {
      return db
        .prepare<Row>(
          'SELECT session_file, thread_id, attempts, last_error FROM conversation_reclaim ORDER BY created_at, session_file',
        )
        .all()
        .map((r) => ({
          sessionFile: r.session_file,
          threadId: r.thread_id,
          attempts: r.attempts,
          lastError: r.last_error,
        }))
    },
    done(sessionFile) {
      db.prepare('DELETE FROM conversation_reclaim WHERE session_file = ?').run(sessionFile)
    },
    failed(sessionFile, error, now) {
      db.prepare(
        'UPDATE conversation_reclaim SET attempts = attempts + 1, last_error = ?, updated_at = ? WHERE session_file = ?',
      ).run(error, now, sessionFile)
    },
  }
}
