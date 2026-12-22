import type { ScheduleRule } from '../contract/entities'

interface WallTime {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
}

const FIELDS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
}

const SEARCH_DAYS = 36_600
const SEARCH_WEEKS = 5_220
const SEARCH_MONTHS = 1_200
const SEARCH_YEARS = 400

// AOT 下全局 Date 因 vm.createContext(globalThis) 逃逸成为未知值，用整数历法运算替代循环内的 Date 查找。
const MS_PER_DAY = 86_400_000

const FORMATTERS = new Map<string, Intl.DateTimeFormat>()
const DateTimeFormat = Intl.DateTimeFormat

function formatterOf(timeZone: string): Intl.DateTimeFormat {
  const cached = FORMATTERS.get(timeZone)
  if (cached !== undefined) return cached
  const formatter = new DateTimeFormat('en-US', { ...FIELDS, timeZone })
  FORMATTERS.set(timeZone, formatter)
  return formatter
}

function normalizeYear(year: number): number {
  return year >= 0 && year <= 99 ? year + 1900 : year
}

function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year
  const era = Math.floor(y / 400)
  const yoe = y - era * 400
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + 719468
  const era = Math.floor(z / 146097)
  const doe = z - era * 146097
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365)
  const year = yoe + era * 400
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1
  const month = mp + (mp < 10 ? 3 : -9)
  return { year: year + (month <= 2 ? 1 : 0), month, day }
}

function utcMs(year: number, month: number, day: number, hour: number, minute: number): number {
  return daysFromCivil(normalizeYear(year), month, day) * MS_PER_DAY + hour * 3_600_000 + minute * 60_000
}

function weekdayOf(year: number, month: number, day: number): number {
  const dow = (((daysFromCivil(normalizeYear(year), month, day) + 4) % 7) + 7) % 7
  return dow === 0 ? 7 : dow
}

function wallAt(year: number, month: number, day: number, hour: number, minute: number): WallTime {
  return { year, month, day, hour, minute }
}

function wallOf(at: number, timeZone: string): WallTime {
  const parts = formatterOf(timeZone).formatToParts(at)
  let year = 0
  let month = 0
  let day = 0
  let hour = 0
  let minute = 0
  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number(part.value)
        break
      case 'month':
        month = Number(part.value)
        break
      case 'day':
        day = Number(part.value)
        break
      case 'hour':
        hour = Number(part.value)
        break
      case 'minute':
        minute = Number(part.value)
        break
    }
  }
  return wallAt(year, month, day, hour, minute)
}

function offsetOf(epoch: number, timeZone: string): number {
  const wall = wallOf(epoch, timeZone)
  return utcMs(wall.year, wall.month, wall.day, wall.hour, wall.minute) - epoch
}

function epochOfWall(wall: WallTime, timeZone: string): number {
  const asUtc = utcMs(wall.year, wall.month, wall.day, wall.hour, wall.minute)
  const first = asUtc - offsetOf(asUtc, timeZone)
  const second = asUtc - offsetOf(first, timeZone)
  return second === first ? first : second
}

function addDays(wall: WallTime, days: number): WallTime {
  const date = civilFromDays(daysFromCivil(normalizeYear(wall.year), wall.month, wall.day) + days)
  return wallAt(date.year, date.month, date.day, wall.hour, wall.minute)
}

function monthFirst(year: number, month: number, offset: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + offset
  const targetYear = Math.floor(total / 12)
  return { year: targetYear, month: total - targetYear * 12 + 1 }
}

function daysInMonth(year: number, month: number): number {
  const y = normalizeYear(year)
  if (month === 2) return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

function isoWeekday(wall: WallTime): number {
  return weekdayOf(wall.year, wall.month, wall.day)
}

function mondayOf(wall: WallTime): WallTime {
  return addDays(wall, -(isoWeekday(wall) - 1))
}

function firstWeekdayOfMonth(year: number, month: number, weekday: number): number {
  const firstIso = weekdayOf(year, month, 1)
  return 1 + ((weekday - firstIso + 7) % 7)
}

function atTime(wall: WallTime, hour: number, minute: number): WallTime {
  return wallAt(wall.year, wall.month, wall.day, hour, minute)
}

function nextMinute(rule: ScheduleRule, from: number): number {
  const step = rule.interval * 60_000
  const steps = Math.max(1, Math.floor((from - rule.anchorAt) / step) + 1)
  return rule.anchorAt + steps * step
}

function nextHourly(rule: ScheduleRule, anchor: WallTime, timeZone: string, from: number): number {
  const base = epochOfWall(atTime(anchor, anchor.hour, rule.minute), timeZone)
  const step = rule.interval * 3_600_000
  const steps = Math.max(0, Math.floor((from - base) / step) + 1)
  return base + steps * step
}

function nextDaily(rule: ScheduleRule, anchor: WallTime, timeZone: string, from: number): number | null {
  for (let index = 0; index < SEARCH_DAYS; index += 1) {
    const date = addDays(anchor, index * rule.interval)
    const candidate = epochOfWall(atTime(date, rule.hour, rule.minute), timeZone)
    if (candidate > from) return candidate
  }
  return null
}

function nextWeekly(rule: ScheduleRule, anchor: WallTime, timeZone: string, from: number): number | null {
  const start = mondayOf(anchor)
  const weekdays = rule.weekdays?.length ? [...rule.weekdays].sort((left, right) => left - right) : [1]
  for (let week = 0; week < SEARCH_WEEKS; week += rule.interval) {
    for (let index = 0; index < weekdays.length; index += 1) {
      const weekday = weekdays[index] as number
      const date = addDays(start, week * 7 + (weekday - 1))
      const candidate = epochOfWall(atTime(date, rule.hour, rule.minute), timeZone)
      if (candidate > from) return candidate
    }
  }
  return null
}

function sortedMonthDays(rule: ScheduleRule): number[] {
  return rule.monthDays?.length ? [...rule.monthDays].sort((left, right) => left - right) : [1]
}

function nextMonthlyWeekday(
  rule: ScheduleRule,
  anchor: WallTime,
  timeZone: string,
  from: number,
  targetWeekday: number,
): number | null {
  for (let offset = 0; offset <= SEARCH_MONTHS; offset += rule.interval) {
    const { year, month } = monthFirst(anchor.year, anchor.month, offset)
    const day = firstWeekdayOfMonth(year, month, targetWeekday)
    const candidate = epochOfWall(wallAt(year, month, day, rule.hour, rule.minute), timeZone)
    if (candidate > from) return candidate
  }
  return null
}

function nextMonthlyDate(
  rule: ScheduleRule,
  anchor: WallTime,
  timeZone: string,
  from: number,
  monthDays: readonly number[],
): number | null {
  for (let offset = 0; offset <= SEARCH_MONTHS; offset += rule.interval) {
    const { year, month } = monthFirst(anchor.year, anchor.month, offset)
    const lastDay = daysInMonth(year, month)
    for (const day of monthDays) {
      if (day > lastDay) continue
      const candidate = epochOfWall(wallAt(year, month, day, rule.hour, rule.minute), timeZone)
      if (candidate > from) return candidate
    }
  }
  return null
}

function nextMonthly(rule: ScheduleRule, anchor: WallTime, timeZone: string, from: number): number | null {
  if (rule.monthlyMode === 'weekday') {
    return nextMonthlyWeekday(rule, anchor, timeZone, from, rule.weekdays?.[0] ?? 1)
  }
  return nextMonthlyDate(rule, anchor, timeZone, from, sortedMonthDays(rule))
}

function nextYearly(rule: ScheduleRule, anchor: WallTime, timeZone: string, from: number): number | null {
  const targetMonth = rule.months?.[0] ?? anchor.month
  const targetDay = rule.monthDays?.[0] ?? anchor.day
  for (let offset = 0; offset < SEARCH_YEARS; offset += rule.interval) {
    const year = anchor.year + offset
    if (targetDay > daysInMonth(year, targetMonth)) continue
    const candidate = epochOfWall(wallAt(year, targetMonth, targetDay, rule.hour, rule.minute), timeZone)
    if (candidate > from) return candidate
  }
  return null
}

export function computeRuleNext(rule: ScheduleRule, timeZone: string, from: number): number | null {
  const normalized = { ...rule, interval: Math.max(1, Math.floor(rule.interval)) }
  const anchor = wallOf(rule.anchorAt, timeZone)
  switch (normalized.unit) {
    case 'minute':
      return nextMinute(normalized, from)
    case 'hourly':
      return nextHourly(normalized, anchor, timeZone, from)
    case 'daily':
      return nextDaily(normalized, anchor, timeZone, from)
    case 'weekly':
      return nextWeekly(normalized, anchor, timeZone, from)
    case 'monthly':
      return nextMonthly(normalized, anchor, timeZone, from)
    case 'yearly':
      return nextYearly(normalized, anchor, timeZone, from)
  }
}

export function ruleFromInterval(
  unit: ScheduleRule['unit'],
  interval: number,
  fields: {
    readonly hour: number
    readonly minute: number
    readonly weekdays?: readonly number[] | undefined
    readonly monthDays?: readonly number[] | undefined
    readonly months?: readonly number[] | undefined
  },
  anchorAt: number,
): ScheduleRule {
  return {
    unit,
    interval,
    hour: fields.hour,
    minute: fields.minute,
    anchorAt,
    ...(fields.weekdays === undefined ? {} : { weekdays: [...fields.weekdays] }),
    ...(fields.monthDays === undefined ? {} : { monthDays: [...fields.monthDays] }),
    ...(fields.months === undefined ? {} : { months: [...fields.months] }),
    ...(unit === 'monthly' ? { monthlyMode: 'date' as const } : {}),
  }
}

export interface CompatFields {
  readonly hour: number
  readonly minute: number
  readonly weekdays?: readonly number[] | undefined
  readonly monthDays?: readonly number[] | undefined
  readonly months?: readonly number[] | undefined
}

export function defaultFields(anchorAt: number, timeZone: string): CompatFields {
  const wall = wallOf(anchorAt, timeZone)
  return {
    hour: wall.hour,
    minute: wall.minute,
    weekdays: [isoWeekday(wall)],
    monthDays: [wall.day],
    months: [wall.month],
  }
}

function pieceValues(piece: string, min: number, max: number): number[] | undefined {
  const range = /^(\d+)-(\d+)$/.exec(piece)
  if (range !== null) {
    const from = Number(range[1])
    const to = Number(range[2])
    if (!Number.isInteger(from) || !Number.isInteger(to) || from > to || from < min || to > max) return undefined
    return Array.from({ length: to - from + 1 }, (_, index) => from + index)
  }
  const value = Number(piece)
  return Number.isInteger(value) && value >= min && value <= max ? [value] : undefined
}

function numericList(token: string | undefined, min: number, max: number): number[] | undefined {
  if (token === undefined || token === '*' || token === '?') return undefined
  const values: number[] = []
  for (const piece of token.split(',')) {
    const parsed = pieceValues(piece, min, max)
    if (parsed === undefined) return undefined
    for (let index = 0; index < parsed.length; index += 1) values.push(parsed[index] as number)
  }
  return values.length > 0 ? values : undefined
}

function single(token: string | undefined, fallback: number, max: number): number {
  if (token === undefined) return fallback
  const value = Number(token)
  return Number.isInteger(value) && value >= 0 && value <= max ? value : fallback
}

function weekdaysOf(token: string | undefined): number[] | undefined {
  return numericList(token, 0, 7)?.map((day) => (day === 0 ? 7 : day))
}

export function parseCompatFields(cronExpr: string, anchorAt: number, timeZone: string): CompatFields {
  const fallback = defaultFields(anchorAt, timeZone)
  const [minuteToken, hourToken, domToken, monthToken, dowToken] = cronExpr.trim().split(/\s+/)
  if (minuteToken === undefined) return fallback
  return {
    minute: single(minuteToken, fallback.minute, 59),
    hour: single(hourToken, fallback.hour, 23),
    weekdays: weekdaysOf(dowToken),
    monthDays: numericList(domToken, 1, 31),
    months: numericList(monthToken, 1, 12),
  }
}

export function compatCronOf(rule: ScheduleRule): string {
  switch (rule.unit) {
    case 'minute':
      return rule.interval <= 59 ? `*/${rule.interval} * * * *` : '0 * * * *'
    case 'hourly':
      return rule.interval <= 23 ? `0 */${rule.interval} * * *` : '0 0 * * *'
    case 'daily':
      return rule.interval <= 31
        ? `${rule.minute} ${rule.hour} */${rule.interval} * *`
        : `${rule.minute} ${rule.hour} * * *`
    case 'weekly':
      return `${rule.minute} ${rule.hour} * * ${(rule.weekdays?.length ? rule.weekdays : [1])
        .map((day) => (day === 7 ? 0 : day))
        .join(',')}`
    case 'monthly':
      return `${rule.minute} ${rule.hour} ${(rule.monthDays?.length ? rule.monthDays : [1]).join(',')} * *`
    case 'yearly':
      return `${rule.minute} ${rule.hour} ${rule.monthDays?.[0] ?? 1} ${rule.months?.[0] ?? 1} *`
  }
}
