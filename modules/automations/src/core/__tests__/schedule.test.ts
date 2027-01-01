import { describe, expect, test } from 'bun:test'
import { nextAfter, nextOf, preview, previewOf } from '../schedule'

const millis = (iso: string): number => Date.parse(iso)

describe('schedule（legacy crates/automation/src/schedule.rs 全部用例）', () => {
  test('显式时区与错过的时刻', () => {
    const now = millis('2026-01-04T10:00:00+08:00')
    expect(nextAfter('0 9 * * *', 'Asia/Shanghai', now).next).toBe(millis('2026-01-05T01:00:00.000Z'))
    expect(preview('0 0 31 2 *', 'UTC', now, 5).problem).toBe('never_runs')
    expect(preview(null, 'not/a-zone', now, 5).problem).toBe('time_zone')
  })

  test('夏令时固定时刻只跑一次，跳过的时刻用第一个真实瞬间', () => {
    const before = millis('2025-10-26T00:00:00Z')
    const first = nextAfter('30 2 * * *', 'Europe/Stockholm', before).next
    expect(first).toBe(millis('2025-10-26T00:30:00.000Z'))
    expect(nextAfter('30 2 * * *', 'Europe/Stockholm', first!).next).toBe(millis('2025-10-27T01:30:00.000Z'))
    expect(nextAfter('30 2 * * *', 'Europe/Stockholm', millis('2025-03-30T00:59:59Z')).next).toBe(
      millis('2025-03-30T01:00:00.000Z'),
    )
  })

  test('手动计划无下一次；任意两种计划同时出现都判冲突', () => {
    const now = millis('2026-01-04T10:00:00+08:00')
    expect(nextOf({ cron: null, at: null, timeZone: 'UTC', rule: null }, now)).toEqual({ next: null, problem: null })
    const rule = { unit: 'minute' as const, interval: 30, hour: 0, minute: 0, anchorAt: now }
    expect(nextOf({ cron: '0 9 * * *', at: null, timeZone: 'UTC', rule }, now).problem).toBe('conflict')
    expect(nextOf({ cron: '0 9 * * *', at: now + 1, timeZone: 'UTC', rule: null }, now).problem).toBe('conflict')
    expect(nextOf({ cron: null, at: now + 1, timeZone: 'UTC', rule }, now).problem).toBe('conflict')
    expect(previewOf({ cron: '0 9 * * *', at: null, timeZone: 'UTC', rule }, now, 3).problem).toBe('conflict')
  })
})
