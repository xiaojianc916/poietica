import { describe, expect, test } from 'bun:test'
import { openDatabase } from '@poietica/storage-sqlite'
import { migrations } from '../migrations'
import { createUsageRepo } from '../repo'

type Sample = Parameters<ReturnType<typeof createUsageRepo>['insert']>[0]

function sample(day: string, provider: string, model: string, n: number): Sample {
  return {
    threadId: `t${n % 3}`,
    day,
    at: n,
    provider,
    model,
    input: 10 * n,
    output: n,
    cacheRead: 2 * n,
    cacheWrite: 3 * n,
    cost: 0,
  }
}

function fresh() {
  const db = openDatabase(':memory:')
  const mdb = db.forModule('usage')
  for (const m of migrations) mdb.exec(m.sql)
  return { db, mdb, repo: createUsageRepo(mdb) }
}

function fromEvents(mdb: ReturnType<typeof fresh>['mdb'], from: string, to: string) {
  return {
    days: mdb
      .prepare(
        `SELECT day, SUM(input + output + cache_read + cache_write) AS tokens
           FROM usage_events WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`,
      )
      .all(from, to),
    models: mdb
      .prepare(
        `SELECT day, provider, model, SUM(input + output + cache_read + cache_write) AS tokens
           FROM usage_events WHERE day BETWEEN ? AND ? GROUP BY day, provider, model ORDER BY day, provider, model`,
      )
      .all(from, to),
  }
}

const SAMPLES: Sample[] = [
  sample('2026-10-01', 'anthropic', 'opus', 1),
  sample('2026-10-01', 'anthropic', 'opus', 2),
  sample('2026-10-01', 'openai', 'gpt', 3),
  sample('2026-10-02', 'anthropic', 'sonnet', 4),
  sample('2026-10-03', 'anthropic', 'opus', 5),
  sample('2026-10-03', 'anthropic', 'opus', 6),
  sample('2026-10-03', 'openai', 'gpt', 7),
]

describe('usage_daily：落账时累加', () => {
  test('同一天同一模型多次采样累加成一行；与从明细现算逐格相同', () => {
    const { db, mdb, repo } = fresh()
    for (const s of SAMPLES) repo.insert(s)

    expect(repo.tokenDays('2026-10-01', '2026-10-03')).toEqual(
      fromEvents(mdb, '2026-10-01', '2026-10-03').days as never,
    )
    expect(repo.modelDays('2026-10-01', '2026-10-03')).toEqual(
      fromEvents(mdb, '2026-10-01', '2026-10-03').models as never,
    )
    expect(repo.modelDays('2026-10-01', '2026-10-01')).toEqual([
      { day: '2026-10-01', provider: 'anthropic', model: 'opus', tokens: 48 },
      { day: '2026-10-01', provider: 'openai', model: 'gpt', tokens: 48 },
    ])
    expect(mdb.prepare<{ n: number }>('SELECT COUNT(*) AS n FROM usage_events').get()).toEqual({ n: SAMPLES.length })
    db.close()
  })

  test('窗口是闭区间，窗口外的天不读', () => {
    const { db, repo } = fresh()
    for (const s of SAMPLES) repo.insert(s)
    expect(repo.tokenDays('2026-10-02', '2026-10-02').map((d) => d.day)).toEqual(['2026-10-02'])
    expect(repo.modelDays('2026-10-04', '2026-10-09')).toEqual([])
    db.close()
  })
})

describe('汇总表的索引结构', () => {
  test('主键按 (day, provider, model) 排列，按天与按模型读取都顺着主键顺序', () => {
    const { db } = fresh()
    const columns = db.raw.query("PRAGMA table_info('usage_daily')").all() as Array<{ name: string; pk: number }>
    const primaryKey = columns
      .filter((column) => column.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((column) => column.name)
    expect(primaryKey).toEqual(['day', 'provider', 'model'])
    db.close()
  })
})
