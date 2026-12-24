import { randomUUID } from 'node:crypto'
import type { UsageSample } from '@poietica/runtime-protocol'
import type { ModuleDatabase } from '@poietica/storage-sqlite'

const THINKING_SUFFIX = /:(?:minimal|low|medium|high|xhigh|max|off|auto)$/

export function localDay(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function canonicalModelOf(model: string): string {
  let base = model
  for (;;) {
    const next = base.replace(THINKING_SUFFIX, '')
    if (next === base) return base
    base = next
  }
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
  const tokenDaysStmt = db.prepare<{ day: string; tokens: number }>(
    `SELECT day, SUM(input + output + cache_read + cache_write) AS tokens
       FROM usage_daily WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`,
  )
  const modelDaysStmt = db.prepare<{ day: string; provider: string; model: string; tokens: number }>(
    `SELECT day, provider, model, input + output + cache_read + cache_write AS tokens
       FROM usage_daily WHERE day BETWEEN ? AND ? ORDER BY day, provider, model`,
  )
  const messageCountStmt = db.prepare<{ day: string; count: number }>(
    `SELECT day, COUNT(*) AS count FROM usage_messages WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`,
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
          rollup.run(r.day, r.provider, canonicalModelOf(r.model), r.input, r.output, r.cacheRead, r.cacheWrite, r.cost)
        }
      })
    },
    insertMessage(r: { threadId: string; at: number; eventId?: string }): void {
      insMessage.run(r.eventId ?? randomUUID(), r.threadId, localDay(r.at), r.at)
    },
    tokenDays(from: string, to: string): readonly { readonly day: string; readonly tokens: number }[] {
      return tokenDaysStmt.all(from, to)
    },
    modelDays(
      from: string,
      to: string,
    ): readonly { readonly day: string; readonly provider: string; readonly model: string; readonly tokens: number }[] {
      return modelDaysStmt.all(from, to)
    },
    messageCount(from: string, to: string): readonly { readonly day: string; readonly count: number }[] {
      return messageCountStmt.all(from, to)
    },
  }
}
