import { describe, expect, test } from 'bun:test'
import type { ScheduleRule } from '../../contract/entities'
import { computeRuleNext, fieldsFromCron, ruleFromInterval } from '../schedule-rule'

const SH = 'Asia/Shanghai'

function rule(over: Partial<ScheduleRule> & Pick<ScheduleRule, 'unit' | 'anchorAt'>): ScheduleRule {
  return { interval: 1, hour: 9, minute: 0, ...over }
}

describe('schedule rule', () => {
  test('分钟间隔从锚点起算，晚派发不累积漂移', () => {
    const anchorAt = Date.UTC(2026, 0, 1, 0, 0, 30)
    const every90 = rule({ unit: 'minute', interval: 90, anchorAt })
    expect(computeRuleNext(every90, 'UTC', anchorAt)).toBe(anchorAt + 90 * 60_000)
    expect(computeRuleNext(every90, 'UTC', anchorAt + 90 * 60_000)).toBe(anchorAt + 180 * 60_000)
  })

  test('每日按任务时区的墙钟 09:00，不是 UTC 09:00', () => {
    const anchorAt = Date.UTC(2026, 0, 1, 1, 0)
    const daily = rule({ unit: 'daily', anchorAt })
    expect(computeRuleNext(daily, SH, anchorAt)).toBe(Date.UTC(2026, 0, 2, 1, 0))
  })

  test('每月 31 日：当月没有这一天就跳过去，不滚到别的日期', () => {
    const anchorAt = Date.UTC(2026, 0, 1, 1, 0)
    const monthly = rule({ unit: 'monthly', anchorAt, monthDays: [31] })
    expect(computeRuleNext(monthly, SH, Date.UTC(2026, 1, 1, 0, 0))).toBe(Date.UTC(2026, 2, 31, 1, 0))
  })

  test('DST 跳变后仍是墙钟 09:00：纽约 3 月 8 日对应 13:00Z，而 3 月 7 日是 14:00Z', () => {
    const anchorAt = Date.UTC(2026, 0, 1, 14, 0)
    const daily = rule({ unit: 'daily', anchorAt })
    expect(computeRuleNext(daily, 'America/New_York', Date.UTC(2026, 2, 7, 15, 0))).toBe(Date.UTC(2026, 2, 8, 13, 0))
  })

  test('DST 春季不存在的墙钟时刻落在跳时后的第一个真实瞬间', () => {
    const anchorAt = Date.UTC(2026, 0, 1, 7, 30)
    const daily = rule({ unit: 'daily', anchorAt, hour: 2, minute: 30 })
    expect(computeRuleNext(daily, 'America/New_York', Date.UTC(2026, 2, 7, 8, 0))).toBe(Date.UTC(2026, 2, 8, 7, 0))
  })

  test('间隔规则从 cron 取时分与星期，间隔由 interval 决定', () => {
    const anchorAt = Date.UTC(2026, 0, 5, 1, 30)
    const fields = fieldsFromCron('30 9 * * 1,3,5', anchorAt, SH)
    expect(fields).toEqual({ minute: 30, hour: 9, weekdays: [1, 3, 5], monthDays: undefined, months: undefined })
    const weekly = ruleFromInterval('weekly', 2, fields, anchorAt)
    expect(computeRuleNext(weekly, SH, anchorAt)).toBe(Date.UTC(2026, 0, 7, 1, 30))
  })
})
