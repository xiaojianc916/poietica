import { describe, expect, test } from 'bun:test'
import { openDatabase } from '@poietica/storage-sqlite'
import { usageContract } from '../../contract'
import { migrations } from '../migrations'
import { createUsageRepo } from '../repo'

function makeRepo() {
  const db = openDatabase(':memory:')
  for (const m of migrations) db.forModule('usage').exec(m.sql)
  return { db, repo: createUsageRepo(db.forModule('usage')) }
}

describe('US-1（core 半边）：tokenDays / modelDays 的按天分组', () => {
  test('跨 3 天 2 个模型：tokenDays 3 行，modelDays 按 day/provider/model 分组', () => {
    const { db, repo } = makeRepo()
    const rows = [
      ['2026-10-01', 'anthropic', 'opus', 100, 10],
      ['2026-10-01', 'anthropic', 'opus', 50, 5],
      ['2026-10-02', 'openai', 'gpt', 20, 2],
      ['2026-10-03', 'anthropic', 'opus', 1, 1],
    ] as const
    let at = 0
    for (const [day, provider, model, input, output] of rows) {
      repo.insert({
        threadId: 't1',
        day,
        at: at++,
        provider,
        model,
        input,
        output,
        cacheRead: 0,
        cacheWrite: 0,
        cost: 0,
      })
    }

    const days = repo.tokenDays('2026-10-01', '2026-10-03')
    expect(days.map((d) => d.day)).toEqual(['2026-10-01', '2026-10-02', '2026-10-03'])
    expect(days[0]!.tokens).toBe(165)

    const models = repo.modelDays('2026-10-01', '2026-10-03')
    expect(models.map((m) => `${m.day} ${m.provider}/${m.model}`)).toEqual([
      '2026-10-01 anthropic/opus',
      '2026-10-02 openai/gpt',
      '2026-10-03 anthropic/opus',
    ])
    expect(models[0]!.tokens).toBe(165)
    db.close()
  })

  test('同模型的思考档位后缀合并为一行，并且把 cacheRead/cacheWrite 计入 token', () => {
    const { db, repo } = makeRepo()
    const write = (model: string, input: number, output: number, cacheRead: number, cacheWrite: number) =>
      repo.insert({
        threadId: 't1',
        day: '2026-10-01',
        at: input,
        provider: 'magpie',
        model,
        input,
        output,
        cacheRead,
        cacheWrite,
        cost: 0,
      })
    write('workbuddy/deepseek-v4.1-flash:max', 10, 2, 100, 5)
    write('workbuddy/deepseek-v4.1-flash', 20, 3, 50, 0)
    write('workbuddy/deepseek-v4.1-flash:max:max', 1, 1, 1, 1)

    expect(repo.modelDays('2026-10-01', '2026-10-01')).toEqual([
      { day: '2026-10-01', provider: 'magpie', model: 'workbuddy/deepseek-v4.1-flash', tokens: 194 },
    ])
    expect(repo.tokenDays('2026-10-01', '2026-10-01')).toEqual([{ day: '2026-10-01', tokens: 194 }])
    db.close()
  })

  test('迁移 v3 把旧库里带思考档位后缀的日汇总合并到基础模型，token 总数不变', () => {
    const db = openDatabase(':memory:')
    const mdb = db.forModule('usage')
    for (const m of migrations.slice(0, 2)) mdb.exec(m.sql)
    const ins = mdb.prepare(
      `INSERT INTO usage_daily (day, provider, model, input, output, cache_read, cache_write, cost)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    ins.run('2026-12-21', 'magpie', 'workbuddy/deepseek-v4.1-flash', 10, 2, 100, 5, 0.01)
    ins.run('2026-12-21', 'magpie', 'workbuddy/deepseek-v4.1-flash:max:max:max', 20, 3, 50, 1, 0.02)
    ins.run('2026-12-21', 'anthropic', 'claude-opus-4-5:high', 5, 5, 5, 5, 0.5)
    mdb.exec(migrations[2]!.sql)

    const repo = createUsageRepo(mdb)
    expect(repo.modelDays('2026-12-21', '2026-12-21')).toEqual([
      { day: '2026-12-21', provider: 'anthropic', model: 'claude-opus-4-5', tokens: 20 },
      { day: '2026-12-21', provider: 'magpie', model: 'workbuddy/deepseek-v4.1-flash', tokens: 191 },
    ])
    expect(repo.tokenDays('2026-12-21', '2026-12-21')).toEqual([{ day: '2026-12-21', tokens: 211 }])
    db.close()
  })
})

describe('US-5: from > to', () => {
  test('契约拒绝倒置区间，保留相等区间', () => {
    const def = usageContract.methods.find((m) => m.name === 'usage.tokenDays')!
    expect(def.params.safeParse({ from: '2026-10-02', to: '2026-10-01' }).success).toBe(false)
    expect(def.params.safeParse({ from: '2026-10-01', to: '2026-10-01' }).success).toBe(true)
  })

  test('超过 400 天同样被拒；三个按天方法共用同一条规则', () => {
    for (const name of ['usage.tokenDays', 'usage.modelDays', 'usage.messageCount']) {
      const def = usageContract.methods.find((m) => m.name === name)!
      expect(def.params.safeParse({ from: '2026-10-02', to: '2026-10-01' }).success).toBe(false)
      expect(def.params.safeParse({ from: '2024-01-01', to: '2026-10-01' }).success).toBe(false)
    }
  })
})

describe('outbox 重放', () => {
  test('同一个 eventId 的采样/消息只落一次账', () => {
    const { db, repo } = makeRepo()
    const sample = {
      eventId: 'e1',
      threadId: 't1',
      day: '2026-10-01',
      at: new Date(2026, 9, 1, 10).getTime(),
      provider: 'p',
      model: 'm',
      input: 10,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0,
    }
    repo.insert(sample)
    repo.insert(sample)
    repo.insertMessage({ eventId: 'm1', threadId: 't1', at: new Date(2026, 9, 1, 10).getTime() })
    repo.insertMessage({ eventId: 'm1', threadId: 't1', at: new Date(2026, 9, 1, 10).getTime() })
    expect(repo.tokenDays('2026-10-01', '2026-10-01')[0]?.tokens).toBe(12)
    expect(repo.messageCount('2026-10-01', '2026-10-01')[0]?.count).toBe(1)
    db.close()
  })
})
