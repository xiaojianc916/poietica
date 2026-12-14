/*
 * 自动化页读的轻形状与纯换算：一份，页面与编辑器共用。
 *
 * 为什么不在 ui-nsh 里 import `../contract` 或 `../ui/automation`：契约的 entities 引
 * `@poietica/runtime-protocol`，那条链经 agent-model / omp-types 把 `@types/node` 拖进类型图，
 * nsh 自带的 process / setTimeout 环境声明会被顶掉（与 composer 的 controls.ts 同一条实测）。
 * 词表与 `ui/automation.ts` 一一对应，改文案时两处要一起改。
 */

export interface ScheduleRuleView {
  readonly unit: 'minute' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  readonly interval: number
  readonly hour: number
  readonly minute: number
  readonly anchorAt: number
  readonly weekdays?: readonly number[]
  readonly monthDays?: readonly number[]
  readonly months?: readonly number[]
  readonly monthlyMode?: 'date' | 'weekday'
}

export interface ScheduleView {
  readonly cron: string | null
  readonly at: number | null
  readonly timeZone: string
  readonly rule?: ScheduleRuleView | null | undefined
}

/**
 * 调度栏交出去的形状：不含时区（时区跟着任务走，编辑它的是另一件事）。
 * 调用点补回 `timeZone` 再存 —— 让每一档 pick 都重复写一遍时区是纯噪音。
 */
export type ScheduleInput = Omit<ScheduleView, 'timeZone'>

export type RunOutcomeView = 'running' | 'awaiting' | 'succeeded' | 'failed' | 'cancelled' | 'skipped'

export type RunTriggerView = 'schedule' | 'manual' | 'catch_up'

export interface AutomationRunView {
  readonly id: string
  readonly automationId: string
  readonly threadId: string | null
  readonly trigger: RunTriggerView
  readonly scheduledFor: number | null
  readonly startedAt: number
  readonly settledAt: number | null
  readonly outcome: RunOutcomeView
  readonly message: string | null
  readonly summary: string | null
  readonly attention: boolean
}

export type PostureView = 'ask' | 'auto-edit' | 'full-access'

export type NotifyView = 'always' | 'attention' | 'never'

export type ThreadModeView = 'new' | 'continue'

/** `automations.list` 应答里的任务：列表与编辑器读的都是这几格。 */
export interface AutomationView {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly schedule: ScheduleView
  readonly workspaceId: string
  readonly posture: PostureView
  readonly model: { readonly provider: string; readonly id: string } | null
  readonly thinking: string | null
  readonly threadMode: ThreadModeView
  readonly threadId: string | null
  readonly notify: NotifyView
  readonly catchUp: boolean
  readonly enabled: boolean
  readonly createdAt: number
  readonly updatedAt: number
  readonly nextRunAt: number | null
  readonly issue: string | null
  readonly runCount: number
  readonly dispatchStatus: 'idle' | 'claimed' | 'dispatched' | 'failed_to_dispatch'
  readonly retryAt: number | null
  readonly lastError: string | null
  readonly lastRun: AutomationRunView | null
}

export const pad2 = (n: number): string => String(n).padStart(2, '0')

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

export const WEEKDAY_LABELS: Readonly<Record<Weekday, string>> = {
  0: '周日',
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
}

/** 界面上的星期顺序：周一到周日（cron 的数字顺序从周日起）。 */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

interface CommonSchedule {
  readonly kind: 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly'
  readonly time: string | null
  readonly minute: number | null
  readonly weekdays: readonly Weekday[]
  readonly dayOfMonth: number | null
}

const HOURLY_CRON = /^([0-5]?\d) \* \* \* \*$/
const CLOCK_CRON = /^([0-5]?\d) ([01]?\d|2[0-3]) (\*|[1-9]|[12]\d|3[01]) \* (\*|1-5|[0-7](?:,[0-7])*)$/

function weekdayListOf(field: string): readonly Weekday[] {
  return [...new Set(field.split(',').map((day) => (Number(day) % 7) as Weekday))]
}

function commonScheduleOf(schedule: string | null): CommonSchedule | null {
  if (schedule === null) return null
  const hourly = HOURLY_CRON.exec(schedule)
  if (hourly?.[1] !== undefined) {
    return { kind: 'hourly', time: null, minute: Number(hourly[1]), weekdays: [], dayOfMonth: null }
  }
  const match = CLOCK_CRON.exec(schedule)
  if (match === null) return null
  const [, minute, hour, dayOfMonth, dayOfWeek] = match
  if (minute === undefined || hour === undefined || dayOfMonth === undefined || dayOfWeek === undefined) return null
  const time = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`
  if (dayOfMonth !== '*') {
    if (dayOfWeek !== '*') return null
    return { kind: 'monthly', time, minute: Number(minute), weekdays: [], dayOfMonth: Number(dayOfMonth) }
  }
  if (dayOfWeek === '*') {
    return { kind: 'daily', time, minute: Number(minute), weekdays: [], dayOfMonth: null }
  }
  if (dayOfWeek === '1-5') {
    return { kind: 'weekdays', time, minute: Number(minute), weekdays: [1, 2, 3, 4, 5], dayOfMonth: null }
  }
  return { kind: 'weekly', time, minute: Number(minute), weekdays: weekdayListOf(dayOfWeek), dayOfMonth: null }
}

export function scheduleKindOf(schedule: string | null): CommonSchedule['kind'] | null {
  return commonScheduleOf(schedule)?.kind ?? null
}

export function scheduleTimeOf(schedule: string | null): string | null {
  return commonScheduleOf(schedule)?.time ?? null
}

export function scheduleMinuteOf(schedule: string | null): number | null {
  return commonScheduleOf(schedule)?.minute ?? null
}

export function scheduleWeekdaysOf(schedule: string | null): readonly Weekday[] {
  return commonScheduleOf(schedule)?.weekdays ?? []
}

export function scheduleDayOfMonthOf(schedule: string | null): number | null {
  return commonScheduleOf(schedule)?.dayOfMonth ?? null
}

export function scheduleFor(
  kind: CommonSchedule['kind'],
  time = '09:00',
  weekdays: readonly Weekday[] = [1],
  dayOfMonth = 1,
): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time)
  const hour = match?.[1] ?? '09'
  const minute = match?.[2] ?? '00'
  if (kind === 'hourly') return [Number(minute), '*', '*', '*', '*'].join(' ')
  if (kind === 'daily') return [Number(minute), Number(hour), '*', '*', '*'].join(' ')
  if (kind === 'weekdays') return [Number(minute), Number(hour), '*', '*', '1-5'].join(' ')
  if (kind === 'weekly') {
    const days = weekdays.length === 0 ? '1' : [...new Set(weekdays)].sort((a, b) => a - b).join(',')
    return [Number(minute), Number(hour), '*', '*', days].join(' ')
  }
  return [Number(minute), Number(hour), dayOfMonth, '*', '*'].join(' ')
}

export const DEFAULT_SCHEDULE = scheduleFor('daily')

export function describeSchedule(schedule: string | null): string {
  if (schedule === null) return '手动'
  const common = commonScheduleOf(schedule)
  if (common === null) return schedule
  if (common.kind === 'hourly') return `每小时的第 ${pad2(common.minute ?? 0)} 分`
  const time = common.time ?? '09:00'
  if (common.kind === 'weekly') {
    const selected = new Set(common.weekdays)
    const days = WEEKDAY_ORDER.filter((day) => selected.has(day))
      .map((day) => WEEKDAY_LABELS[day])
      .join('、')
    return `每周${days} ${time}`
  }
  if (common.kind === 'monthly') return `每月 ${common.dayOfMonth ?? 1} 号 ${time}`
  if (common.kind === 'weekdays') return `每工作日 ${time}`
  return `每天 ${time}`
}

/** 本地时区偏移 → GMT 文案（半小时时区写成 GMT+5:30）。 */
export function formatGmtOffset(offsetMinutes = -new Date().getTimezoneOffset()): string {
  if (offsetMinutes === 0) return 'GMT'
  const sign = offsetMinutes > 0 ? '+' : '-'
  const absolute = Math.abs(offsetMinutes)
  const hours = Math.floor(absolute / 60)
  const minutes = absolute % 60
  return `GMT${sign}${hours}${minutes > 0 ? `:${pad2(minutes)}` : ''}`
}

const UNIT_LABELS: Readonly<Record<ScheduleRuleView['unit'], string>> = {
  minute: '分钟',
  hourly: '小时',
  daily: '天',
  weekly: '周',
  monthly: '个月',
  yearly: '年',
}

export function describeInterval(unit: ScheduleRuleView['unit'], interval: number): string | null {
  if (!Number.isInteger(interval) || interval < 1) return null
  const label = UNIT_LABELS[unit]
  if (label === undefined) return null
  return interval === 1 ? `每${label}` : `每 ${interval} ${label}`
}

function isoWeekdayLabel(day: number): string {
  const index = day === 7 ? 0 : day
  return index >= 0 && index <= 6 ? WEEKDAY_LABELS[index as Weekday] : ''
}

export function describeRule(rule: ScheduleRuleView): string {
  const every = describeInterval(rule.unit, rule.interval) ?? ''
  if (rule.unit === 'minute') return every
  if (rule.unit === 'hourly') return `${every}的第 ${pad2(rule.minute)} 分`
  const time = `${pad2(rule.hour)}:${pad2(rule.minute)}`
  if (rule.unit === 'daily') return `${every} ${time}`
  if (rule.unit === 'weekly') {
    const days = (rule.weekdays?.length ? rule.weekdays : [1]).map((day) => isoWeekdayLabel(day)).join('、')
    return `${every}${days} ${time}`
  }
  if (rule.unit === 'monthly') return `${every} ${rule.monthDays?.[0] ?? 1} 号 ${time}`
  return `${every} ${rule.months?.[0] ?? 1} 月 ${rule.monthDays?.[0] ?? 1} 日 ${time}`
}

export function clockOf(at: number): string {
  const d = new Date(at)
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/**
 * 本地日期时间（原版 `toLocaleString('zh-CN')` 的输出：`2026/12/15 04:53:30`）。
 * 不调 `toLocaleString`：nsh 的 `Intl` 跟应用语言走，英文环境下会变成 `12/15/2026, 4:53:30 AM`，
 * 和这一页的中文正文撞在一起。
 */
export function formatDateTime(at: number): string {
  const d = new Date(at)
  return `${String(d.getFullYear())}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

export function describePlan(schedule: ScheduleView): string {
  if (schedule.rule != null) return describeRule(schedule.rule)
  if (schedule.at !== null) return `一次 · ${clockOf(schedule.at)}`
  return describeSchedule(schedule.cron)
}

export function hasPlan(schedule: ScheduleView): boolean {
  return schedule.cron !== null || schedule.at !== null || schedule.rule != null
}

/*
 * 相对时间：原版是 `Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' })`（「19 小时后」「昨天」）。
 * nsh 里 `Intl.RelativeTimeFormat` 跟着应用语言走 —— 应用默认英文时它答 "in 19 hours"，与这一页的
 * 中文正文撞在一起。所以这里不用它，按原版 zh-CN 的同义词表自己写一份（输出与它一致）。
 */
const RELATIVE_UNITS = [
  { unit: 'day', span: 86_400_000 },
  { unit: 'hour', span: 3_600_000 },
  { unit: 'minute', span: 60_000 },
] as const

const DAY_WORDS: Readonly<Record<number, string>> = { '-2': '前天', '-1': '昨天', 0: '今天', 1: '明天', 2: '后天' }

/** 天档：近五天用同义词（今天/昨天/前天/明天/后天），其余「N 天后 / N 天前」。 */
function dayMoment(value: number): string {
  const word = DAY_WORDS[value]
  if (word !== undefined) return word
  return value > 0 ? `${String(value)}天后` : `${String(-value)}天前`
}

/** 小时 / 分钟档：0 是「现在」，其余「N 小时后 / N 分钟前」。 */
function spanMoment(label: '小时' | '分钟', value: number): string {
  if (value === 0) return '现在'
  return value > 0 ? `${String(value)}${label}后` : `${String(-value)}${label}前`
}

function relativeMoment(unit: 'day' | 'hour' | 'minute', value: number): string {
  if (unit === 'day') return dayMoment(value)
  return spanMoment(unit === 'hour' ? '小时' : '分钟', value)
}

export function describeMoment(at: number, now = Date.now()): string {
  const delta = at - now
  if (!Number.isFinite(delta)) return '时间不可用'
  for (const { unit, span } of RELATIVE_UNITS) {
    if (Math.abs(delta) >= span) return relativeMoment(unit, Math.trunc(delta / span))
  }
  return '现在'
}

export function isTerminal(outcome: RunOutcomeView): boolean {
  return outcome === 'succeeded' || outcome === 'failed' || outcome === 'cancelled' || outcome === 'skipped'
}

export const RUN_LABELS: Readonly<Record<RunOutcomeView, string>> = {
  running: '运行中',
  awaiting: '等待回答',
  succeeded: '成功',
  failed: '失败',
  cancelled: '已取消',
  skipped: '已跳过',
}

export const TRIGGER_LABELS: Readonly<Record<RunTriggerView, string | null>> = {
  schedule: null,
  manual: '手动',
  catch_up: '补跑',
}

export function activeRunOf(runs: readonly AutomationRunView[]): AutomationRunView | null {
  return runs.find((run) => !isTerminal(run.outcome)) ?? null
}

/** 卡片上的计划行：与原版 planLine 逐字一致。 */
export function planLineOf(automation: AutomationView): string {
  const schedule = describePlan(automation.schedule)
  if (automation.schedule.at !== null && !automation.enabled && automation.nextRunAt === null) {
    return `${schedule} · 已结束`
  }
  if (hasPlan(automation.schedule) && !automation.enabled) {
    return `${schedule} · 已暂停`
  }
  return automation.nextRunAt === null ? schedule : `${schedule} · 下次运行 ${describeMoment(automation.nextRunAt)}`
}

/** 派发失败那条说明（原版 dispatchNoteOf）。 */
export function dispatchNoteOf(automation: AutomationView): string | null {
  if (automation.dispatchStatus !== 'failed_to_dispatch') return null
  if (automation.retryAt !== null) return `上次派发未送达，将在 ${describeMoment(automation.retryAt)} 重试`
  return `派发失败${automation.lastError === null ? '' : `：${automation.lastError}`}`
}

export interface AutomationDraftView {
  readonly title: string
  readonly prompt: string
  readonly schedule: ScheduleView
  readonly workspaceId: string
  readonly posture: PostureView
  readonly model: { readonly provider: string; readonly id: string } | null
  readonly thinking: string | null
  readonly threadMode: ThreadModeView
  readonly threadId: string | null
  readonly notify: NotifyView
  readonly catchUp: boolean
}

export function draftOf(automation: AutomationView): AutomationDraftView {
  return {
    title: automation.title,
    prompt: automation.prompt,
    schedule: automation.schedule,
    workspaceId: automation.workspaceId,
    posture: automation.posture,
    model: automation.model,
    thinking: automation.thinking,
    threadMode: automation.threadMode,
    threadId: automation.threadId,
    notify: automation.notify,
    catchUp: automation.catchUp,
  }
}

/** 与 `ui/automation.ts` 的 sameDraft 同一份判据（规则按 JSON 比，不做深比较）。 */
export function sameDraft(left: AutomationDraftView, right: AutomationDraftView): boolean {
  return (
    left.title === right.title &&
    left.prompt === right.prompt &&
    left.schedule.cron === right.schedule.cron &&
    left.schedule.at === right.schedule.at &&
    left.schedule.timeZone === right.schedule.timeZone &&
    JSON.stringify(left.schedule.rule ?? null) === JSON.stringify(right.schedule.rule ?? null) &&
    left.workspaceId === right.workspaceId &&
    left.posture === right.posture &&
    (left.model?.provider ?? null) === (right.model?.provider ?? null) &&
    (left.model?.id ?? null) === (right.model?.id ?? null) &&
    left.thinking === right.thinking &&
    left.threadMode === right.threadMode &&
    left.threadId === right.threadId &&
    left.notify === right.notify &&
    left.catchUp === right.catchUp
  )
}

/** 本地时区名：`Intl` 拿得到就用它，拿不到退成固定时区名（Core 侧会按 IANA 名校验）。 */
export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return 'UTC'
  }
}
