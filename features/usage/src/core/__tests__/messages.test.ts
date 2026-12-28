import { describe, expect, test } from 'bun:test'
import { openDatabase } from '@poietica/storage-sqlite'
import { migrations } from '../migrations'
import { createUsageRepo } from '../repo'

function makeRepo() {
  const db = openDatabase(':memory:')
  for (const m of migrations) db.forModule('usage').exec(m.sql)
  return { db, repo: createUsageRepo(db.forModule('usage')) }
}

function sample(day: string) {
  return {
    threadId: 't1',
    day,
    at: 0,
    provider: 'p',
    model: 'm',
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0,
  }
}

describe('消息数量数的是准入账，不是采样条数', () => {
  test('一天里 5 次采样但用户只说了 1 句 → 消息数 1', () => {
    const { db, repo } = makeRepo()

    for (let i = 0; i < 5; i += 1) {
      repo.insert(sample('2026-10-07'))
    }
    repo.insertMessage({ threadId: 't1', at: new Date(2026, 9, 7, 10, 0).getTime() })

    expect(repo.messageCount('2026-10-07', '2026-10-07')).toEqual([{ day: '2026-10-07', count: 1 }])
    db.close()
  })

  test('没有采样也可以有消息（只说了一句、模型还没回）', () => {
    const { db, repo } = makeRepo()
    repo.insertMessage({ threadId: 't1', at: new Date(2026, 9, 7, 9, 0).getTime() })

    expect(repo.messageCount('2026-10-07', '2026-10-07')).toEqual([{ day: '2026-10-07', count: 1 }])
    expect(repo.tokenDays('2026-10-07', '2026-10-07')).toEqual([])
    db.close()
  })

  test('本地日界：23:59 与次日 00:00 落在两天', () => {
    const { db, repo } = makeRepo()
    repo.insertMessage({ threadId: 't1', at: new Date(2026, 9, 7, 23, 59, 59).getTime() })
    repo.insertMessage({ threadId: 't1', at: new Date(2026, 9, 8, 0, 0, 1).getTime() })

    expect(repo.messageCount('2026-10-07', '2026-10-08')).toEqual([
      { day: '2026-10-07', count: 1 },
      { day: '2026-10-08', count: 1 },
    ])
    db.close()
  })
})
