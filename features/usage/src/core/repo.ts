import { randomUUID } from 'node:crypto'
import type { UsageSample } from '@poietica/runtime-protocol'
import type { ModuleDatabase } from '@poietica/storage-sqlite'

export function localDay(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function createUsageRepo(db: ModuleDatabase) {
  const ins =
    db.prepare(`INSERT OR IGNORE INTO usage_events (event_id, thread_id, day, at, provider, model, input, output, cache_read, cache_write, cost)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const rollup =
    db.prepare(`INSERT INTO usage_daily (day, provider, model, input, output, cache_read, cache_write, cost)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                          ON CONFLICT (day, provider, model) DO UPDATE SET
                            input = input + excluded.input, output = output + excluded.output,
                            cache_read = cache_read + excluded.cache_read, cache_write = cache_write + excluded.cache_write,
                            cost = cost + excluded.cost`)
  const insMessage = db.prepare(
    'INSERT OR IGNORE INTO usage_messages (event_id, thread_id, day, at) VALUES (?, ?, ?, ?)',
  )
  return {
    insert(r: { threadId: string; day: string; eventId?: string } & UsageSample): void {
      db.transaction(() => {
        const result = ins.run(
          r.eventId ?? randomUUID(),
          r.threadId,
          r.day,
          r.at,
          r.provider,
          r.model,
          r.input,
          r.output,
          r.cacheRead,
          r.cacheWrite,
          r.cost,
        )
        if (result.changes > 0) {
          rollup.run(r.day, r.provider, r.model, r.input, r.output, r.cacheRead, r.cacheWrite, r.cost)
        }
      })
    },
    insertMessage(r: { threadId: string; at: number; eventId?: string }): void {
      insMessage.run(r.eventId ?? randomUUID(), r.threadId, localDay(r.at), r.at)
    },
    tokenDays(from: string, to: string) {
      return db
        .prepare(
          `SELECT day, SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cacheRead,
                                SUM(cache_write) AS cacheWrite, SUM(cost) AS cost
                         FROM usage_daily WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`,
        )
        .all(from, to) as Array<{
        day: string
        input: number
        output: number
        cacheRead: number
        cacheWrite: number
        cost: number
      }>
    },
    modelDays(from: string, to: string) {
      return db
        .prepare(
          `SELECT day, provider, model, input, output, cost
                         FROM usage_daily WHERE day BETWEEN ? AND ? ORDER BY day, provider, model`,
        )
        .all(from, to) as Array<{
        day: string
        provider: string
        model: string
        input: number
        output: number
        cost: number
      }>
    },
    messageCount(from: string, to: string) {
      return db
        .prepare(
          `SELECT day, COUNT(*) AS count FROM usage_messages WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`,
        )
        .all(from, to) as Array<{ day: string; count: number }>
    },
  }
}
