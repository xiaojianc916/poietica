import { Cron } from 'croner'

import type { Schedule } from '../contract/entities'
import { computeRuleNext } from './schedule-rule'

export type ScheduleProblem = 'unreadable' | 'never_runs' | 'too_frequent' | 'time_zone' | 'in_past' | 'conflict'
export interface ScheduleResult {
  readonly next: number | null
  readonly problem: ScheduleProblem | null
}

export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const CRON_OPTIONS = { domAndDow: false, sloppyRanges: true } as const

function parse(expression: string, timeZone: string): Cron | ScheduleProblem {
  if (expression.includes('?')) return 'unreadable'
  let cron: Cron
  try {
    cron = new Cron(expression, { timezone: timeZone, paused: true, ...CRON_OPTIONS })
  } catch {
    return 'unreadable'
  }
  const fields = expression.trim().split(/\s+/)
  if (fields.length === 6) {
    const sec = fields[0]!
    if (!/^\d{1,2}$/.test(sec) || Number(sec) > 59) return 'too_frequent'
  }
  return cron
}

export function nextAfter(cron: string | null, timeZone: string, now: number): ScheduleResult {
  if (!validTimeZone(timeZone)) return { next: null, problem: 'time_zone' }
  if (cron === null) return { next: null, problem: null }
  const parsed = parse(cron, timeZone)
  if (typeof parsed === 'string') return { next: null, problem: parsed }
  const next = parsed.nextRun(new Date(now))
  return next === null ? { next: null, problem: 'never_runs' } : { next: next.getTime(), problem: null }
}

export function preview(
  cron: string | null,
  timeZone: string,
  now: number,
  count: number,
): { times: number[]; problem: ScheduleProblem | null } {
  const times: number[] = []
  let cursor = now
  for (let i = 0; i < count; i++) {
    const r = nextAfter(cron, timeZone, cursor)
    if (r.problem !== null) return { times, problem: times.length === 0 ? r.problem : null }
    if (r.next === null) break
    times.push(r.next)
    cursor = r.next
  }
  return { times, problem: null }
}

export function nextOf(schedule: Schedule, now: number): ScheduleResult {
  if (!validTimeZone(schedule.timeZone)) return { next: null, problem: 'time_zone' }
  const modes = Number(schedule.cron !== null) + Number(schedule.at !== null) + Number((schedule.rule ?? null) !== null)
  if (modes > 1) return { next: null, problem: 'conflict' }
  if (modes === 0) return { next: null, problem: null }
  if (schedule.rule != null) {
    const next = computeRuleNext(schedule.rule, schedule.timeZone, now)
    return next === null ? { next: null, problem: 'never_runs' } : { next, problem: null }
  }
  if (schedule.at !== null)
    return schedule.at > now ? { next: schedule.at, problem: null } : { next: null, problem: 'in_past' }
  return nextAfter(schedule.cron, schedule.timeZone, now)
}

export function previewOf(
  schedule: Schedule,
  now: number,
  count: number,
): { times: number[]; problem: ScheduleProblem | null } {
  if (!validTimeZone(schedule.timeZone)) return { times: [], problem: 'time_zone' }
  const modes = Number(schedule.cron !== null) + Number(schedule.at !== null) + Number((schedule.rule ?? null) !== null)
  if (modes > 1) return { times: [], problem: 'conflict' }
  if (modes === 0) return { times: [], problem: null }
  if (schedule.at === null && schedule.rule != null) {
    const times: number[] = []
    let cursor = now
    for (let i = 0; i < count; i++) {
      const next = computeRuleNext(schedule.rule, schedule.timeZone, cursor)
      if (next === null) break
      times.push(next)
      cursor = next
    }
    return { times, problem: null }
  }
  if (schedule.at === null) {
    return preview(schedule.cron, schedule.timeZone, now, count)
  }
  const r = nextOf(schedule, now)
  return r.next === null ? { times: [], problem: r.problem } : { times: [r.next], problem: null }
}

export const PROBLEM_TEXT: Record<ScheduleProblem, string> = {
  unreadable: '读不懂这段 crontab 表达式',
  never_runs: '这段表达式没有下一次运行',
  too_frequent: '最小调度粒度为一分钟：秒字段只能命中一个值',
  time_zone: '不是有效的 IANA 时区',
  in_past: '一次性任务的运行时间已经过去',
  conflict: 'cron、自定义间隔与一次性时间只能保留一种',
}

export function isOnceSchedule(schedule: Pick<Schedule, 'cron' | 'at' | 'rule'>): boolean {
  return schedule.at !== null && schedule.cron === null && (schedule.rule ?? null) === null
}
