import { AppMenu, AppMenuItem, color, hairline, Icon, shadow } from '@poietica/design-system/nsh'
import { effect, Scroll, type ScrollRef, signal, Text, View } from 'nsh'
import { Input, Popover } from 'nsh/base'
import {
  DEFAULT_SCHEDULE,
  describeRule,
  describeSchedule,
  formatGmtOffset,
  pad2,
  type ScheduleInput,
  type ScheduleRuleView,
  type ScheduleView,
  scheduleDayOfMonthOf,
  scheduleFor,
  scheduleKindOf,
  scheduleMinuteOf,
  scheduleTimeOf,
  scheduleWeekdaysOf,
  WEEKDAY_LABELS,
  WEEKDAY_ORDER,
  type Weekday,
} from './automation-view'

/*
 * 调度栏：照 `ui/automation-schedule-field.tsx` 逐条搬。
 *
 *   行壳   最小 44 高、1px 分隔线边、12 圆角、popover 底、上 4 下 4 内边距、左 7 右 8、间距 4
 *   频率   胶囊 28 高、999 圆角、sidebar-accent 60% 底、左 12 右 8、12 号字 + 下拉箭头
 *   空态   「添加计划」整宽 44 高、16 左右内边距、14 号字、悬停 popup-highlight
 *   时刻   胶囊同频率；弹层两列（48 宽、上限 208 高、行 28 高、居中、选中 popup-highlight）
 *   移除   行尾 6 圆角、6 内边距
 *   反馈   12 号 destructive
 *
 * **所有会变的输入都传取值函数**（nsh 的 props 是首帧快照）：`schedule()` / `preview()` /
 * `error()`，子组件的 props 也一律 `() => …` —— 否则选了「每天」屏幕上还写着「添加计划」。
 *
 * 偏差 E-20：一次性时间原版是原生 `datetime-local`（带系统日历与时钟），nsh 没有这个控件；
 * 这里退成同高的文本胶囊，收 `YYYY-MM-DD HH:MM`，解析失败不写回。
 */

const PROBLEMS: Readonly<Record<string, string>> = {
  never_runs: '这段日程没有未来的运行时间。',
  too_frequent: '最小调度粒度是一分钟。',
  unreadable: '无法识别这段 crontab 表达式。',
  time_zone: '任务记着的时区无效。',
  in_past: '这个时间已经过去了。',
  conflict: '周期计划与一次性时间只能二选一。',
}

type FieldKind = 'once' | 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'interval' | 'custom'

/** 周期档（画「于 / 时刻 / 时区 / 人话」那一排）：间隔档走它自己的行。 */
type PeriodicKind = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly'

function isPeriodic(kind: FieldKind): kind is PeriodicKind {
  return kind === 'hourly' || kind === 'daily' || kind === 'weekdays' || kind === 'weekly' || kind === 'monthly'
}

const LABELS: Readonly<Record<FieldKind, string>> = {
  once: '一次',
  hourly: '每小时',
  daily: '每天',
  weekdays: '每工作日',
  weekly: '每周',
  monthly: '每月',
  interval: '自定义间隔',
  custom: '自定义',
}

const OPTIONS: readonly FieldKind[] = ['once', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'interval', 'custom']

const HOURS: readonly string[] = Array.from({ length: 24 }, (_, hour) => pad2(hour))
const MINUTES: readonly string[] = Array.from({ length: 60 }, (_, minute) => pad2(minute))
const MONTH_DAYS: readonly string[] = Array.from({ length: 31 }, (_, index) => String(index + 1))
const MONTHS: readonly string[] = Array.from({ length: 12 }, (_, index) => String(index + 1))

const ROW = 28
const COLUMN_MAX = 208

/** sidebar-accent 的 60% 档（原版 `bg-sidebar-accent/60`）。 */
function accentSoft(): string {
  return `color-mix(in srgb, ${color('sidebar-accent')} 60%, transparent)`
}

/* ── 小胶囊 + 弹层：单位、日期、月份、分钟共用一副脸。 ─────────────────────────────────────── */

interface ChipOption {
  readonly value: string
  readonly label: string
}

function ChipMenu(props: {
  readonly label: string
  readonly options: readonly ChipOption[]
  readonly value: () => string
  readonly width: number
  readonly testID?: string
  readonly tabular?: boolean
  readonly onPick: (value: string) => void
}) {
  const open = signal(false)
  const current = () => props.options.find((option) => option.value === props.value())?.label ?? props.label
  return (
    <AppMenu
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="bottom"
      align="start"
      offset={4}
      popupStyle={{ width: props.width, maxHeight: 260 }}
      trigger={
        <View
          testID={props.testID}
          role="button"
          accessibilityLabel={props.label}
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{
            height: 28,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingLeft: 10,
            paddingRight: 6,
            borderRadius: 999,
            backgroundColor: open() ? color('sidebar-accent') : accentSoft(),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('foreground') }}>
            {current()}
          </Text>
          <Icon name="ChevronDown" color={color('muted-foreground')} size={14} />
        </View>
      }
    >
      <Each of={props.options} key={(option) => option.value}>
        {(option) => (
          <AppMenuItem
            testID={props.testID === undefined ? undefined : `${props.testID}-${option().value}`}
            checked={option().value === props.value()}
            onSelect={() => {
              open.set(false)
              props.onPick(option().value)
            }}
          >
            <Text
              style={{
                flex: 1,
                fontSize: 12,
                lineHeight: 16,
                color: color('foreground'),
                ...(props.tabular === true ? { fontVariant: ['tabular-nums'] } : {}),
              }}
            >
              {option().label}
            </Text>
          </AppMenuItem>
        )}
      </Each>
    </AppMenu>
  )
}

/* ── 时刻：两列（小时 / 分钟），选完不收起，方便继续微调。 ─────────────────────────────────── */

function TimeColumn(props: {
  readonly label: string
  readonly options: readonly string[]
  readonly selected: () => string
  readonly onPick: (value: string) => void
  readonly testIDPrefix?: string
}) {
  const scroller = signal<ScrollRef | null>(null)
  let revealed = false
  /* 打开那一下把选中项滚进视野（分钟那列有 60 项，不该从 00 数起）；之后选择变化不再抢滚动。 */
  effect(() => {
    const ref = scroller()
    if (ref === null || revealed) return
    revealed = true
    const index = props.options.indexOf(props.selected())
    if (index < 0) return
    const y = index * ROW - COLUMN_MAX / 2 + ROW / 2
    ref.scrollTo({ y: Math.max(0, y) })
  })

  return (
    <View style={{ width: 48, maxHeight: COLUMN_MAX }}>
      <Scroll ref={(ref) => scroller.set(ref)} style={{ maxHeight: COLUMN_MAX }}>
        <Each of={props.options} key="index">
          {(option) => (
            <AppMenuItem
              closeOnSelect={false}
              checked={option() === props.selected()}
              checkedStyle={{ backgroundColor: color('popup-highlight') }}
              testID={props.testIDPrefix === undefined ? undefined : `${props.testIDPrefix}-${option()}`}
              onSelect={() => props.onPick(option())}
              style={{ minHeight: ROW, justifyContent: 'center', paddingHorizontal: 0, borderRadius: 4 }}
            >
              <Text
                style={{
                  flex: 1,
                  textAlign: 'center',
                  fontSize: 12,
                  lineHeight: 16,
                  fontVariant: ['tabular-nums'],
                  fontWeight: option() === props.selected() ? '500' : '400',
                  color: color('foreground'),
                }}
              >
                {option()}
              </Text>
            </AppMenuItem>
          )}
        </Each>
      </Scroll>
    </View>
  )
}

function TimePicker(props: {
  readonly time: () => string
  readonly onChange: (time: string) => void
  readonly testID?: string
  readonly accessibilityLabel?: string
}) {
  const open = signal(false)
  const testID = props.testID ?? 'automation-schedule-time-trigger'
  const hours = () => props.time().split(':')[0] ?? '00'
  const minutes = () => props.time().split(':')[1] ?? '00'
  return (
    <AppMenu
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="bottom"
      align="start"
      offset={4}
      popupStyle={{ width: 'auto', minWidth: 0, padding: 4 }}
      trigger={
        <View
          testID={testID}
          role="button"
          accessibilityLabel={props.accessibilityLabel ?? '运行时间'}
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{
            height: 28,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingLeft: 10,
            paddingRight: 6,
            borderRadius: 999,
            backgroundColor: open() ? color('sidebar-accent') : accentSoft(),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'], color: color('foreground') }}>
            {props.time()}
          </Text>
          <Icon name="ChevronDown" color={color('muted-foreground')} size={14} />
        </View>
      }
    >
      <View style={{ flexDirection: 'row', gap: 4 }}>
        <TimeColumn
          label="小时"
          options={HOURS}
          selected={hours}
          testIDPrefix={`${testID}-hour`}
          onPick={(hour) => props.onChange(`${hour}:${minutes()}`)}
        />
        <View style={{ width: 1, flexShrink: 0, backgroundColor: color('divider') }} />
        <TimeColumn
          label="分钟"
          options={MINUTES}
          selected={minutes}
          testIDPrefix={`${testID}-minute`}
          onPick={(minute) => props.onChange(`${hours()}:${minute}`)}
        />
      </View>
    </AppMenu>
  )
}

/* ── 星期多选：至少保留一天。 ─────────────────────────────────────────────────────────────── */

function WeekdayPicker(props: {
  readonly weekdays: () => readonly Weekday[]
  readonly onChange: (weekdays: readonly Weekday[]) => void
}) {
  const open = signal(false)
  const ordered = () => WEEKDAY_ORDER.filter((day) => props.weekdays().includes(day))
  const label = () =>
    ordered().length === 0
      ? '周一'
      : ordered()
          .map((day) => WEEKDAY_LABELS[day])
          .join('、')
  return (
    <AppMenu
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="bottom"
      align="start"
      offset={4}
      popupStyle={{ width: 144 }}
      trigger={
        <View
          role="button"
          accessibilityLabel="星期"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{
            height: 28,
            maxWidth: 176,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingLeft: 10,
            paddingRight: 6,
            borderRadius: 999,
            backgroundColor: open() ? color('sidebar-accent') : accentSoft(),
          }}
        >
          <Text style={{ flexShrink: 1, fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('foreground') }}>
            {label()}
          </Text>
          <Icon name="ChevronDown" color={color('muted-foreground')} size={14} />
        </View>
      }
    >
      <Each of={WEEKDAY_ORDER} key={(day) => day}>
        {(day) => {
          const active = () => props.weekdays().includes(day())
          return (
            <AppMenuItem
              checked={active()}
              onSelect={() => {
                const held = props.weekdays()
                if (active() && held.length === 1) return
                const next = active() ? held.filter((value) => value !== day()) : [...held, day()]
                props.onChange(WEEKDAY_ORDER.filter((value) => next.includes(value)))
              }}
            >
              <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: color('foreground') }}>
                {WEEKDAY_LABELS[day()]}
              </Text>
            </AppMenuItem>
          )
        }}
      </Each>
    </AppMenu>
  )
}

/* ── 频率菜单与行壳 ──────────────────────────────────────────────────────────────────────── */

function ScheduleMenu(props: {
  readonly empty: boolean
  readonly selected: () => FieldKind | null
  readonly onPick: (kind: FieldKind) => void
}) {
  const open = signal(false)
  return (
    <AppMenu
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="bottom"
      align="start"
      offset={4}
      popupStyle={{ width: 192 }}
      trigger={
        props.empty ? (
          <View
            testID="automation-schedule-add"
            role="button"
            accessibilityLabel="添加计划"
            accessibilityState={{ expanded: open() }}
            hoverStyle={{ backgroundColor: color('popup-highlight') }}
            style={{
              height: 44,
              width: '100%',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 16,
              borderWidth: 1,
              borderColor: color('divider'),
              borderRadius: 12,
              backgroundColor: color('popover'),
            }}
          >
            <Icon name="Plus" color={color('muted-foreground')} />
            <Text style={{ fontSize: 14, lineHeight: 20, color: color('muted-foreground') }}>添加计划</Text>
          </View>
        ) : (
          <View
            testID="automation-schedule-kind-trigger"
            role="button"
            accessibilityLabel="计划频率"
            accessibilityState={{ expanded: open() }}
            hoverStyle={{ backgroundColor: color('sidebar-accent') }}
            style={{
              height: 28,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingLeft: 12,
              paddingRight: 8,
              borderRadius: 999,
              backgroundColor: open() ? color('sidebar-accent') : accentSoft(),
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 16, color: color('foreground') }}>
              {LABELS[props.selected() ?? 'daily']}
            </Text>
            <Icon name="ChevronDown" color={color('muted-foreground')} size={14} />
          </View>
        )
      }
    >
      <Each of={OPTIONS} key={(kind) => kind}>
        {(kind) => (
          <AppMenuItem
            testID={`automation-schedule-kind-${kind()}`}
            onSelect={() => {
              open.set(false)
              props.onPick(kind())
            }}
          >
            <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: color('foreground') }}>{LABELS[kind()]}</Text>
          </AppMenuItem>
        )}
      </Each>
    </AppMenu>
  )
}

function RowShell(props: {
  readonly selected: () => FieldKind
  readonly onPick: (kind: FieldKind) => void
  readonly onClear: () => void
  readonly children?: unknown
}) {
  return (
    <View
      style={{
        minHeight: 44,
        flexDirection: 'row',
        flexWrap: 'nowrap',
        alignItems: 'center',
        gap: 4,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: color('divider'),
        borderRadius: 12,
        backgroundColor: color('popover'),
        paddingVertical: 4,
        paddingLeft: 7,
        paddingRight: 8,
      }}
    >
      <ScheduleMenu empty={false} selected={props.selected} onPick={props.onPick} />
      {props.children as never}
      <View style={{ flex: 1 }} />
      <View
        testID="automation-schedule-clear"
        role="button"
        accessibilityLabel="移除计划"
        hoverStyle={{ backgroundColor: color('sidebar-accent') }}
        onPress={props.onClear}
        style={{ padding: 6, borderRadius: 8 }}
      >
        <Icon name="X" color={color('muted-foreground')} size={16} />
      </View>
    </View>
  )
}

/* ── 间隔模式：数字 + 单位 + 周/月/年各自的附加格。 ─────────────────────────────────────────── */

const UNIT_OPTIONS: readonly ChipOption[] = [
  { value: 'minute', label: '分钟' },
  { value: 'hourly', label: '小时' },
  { value: 'daily', label: '天' },
  { value: 'weekly', label: '周' },
  { value: 'monthly', label: '个月' },
  { value: 'yearly', label: '年' },
]

function toWeekday(day: number): Weekday {
  if (day === 7) return 0
  return day >= 0 && day <= 6 ? (day as Weekday) : 1
}

function ruleWeekdaysOf(days: readonly number[] | undefined): readonly Weekday[] {
  return (days?.length ? days : [1]).map(toWeekday)
}

function isoWeekdaysOf(days: readonly Weekday[]): number[] {
  return days.map((day) => (day === 0 ? 7 : day))
}

function timeOfRule(rule: ScheduleRuleView): string {
  return `${pad2(rule.hour)}:${pad2(rule.minute)}`
}

function withTime(rule: ScheduleRuleView, time: string): ScheduleRuleView {
  const [hour = '00', minute = '00'] = time.split(':')
  return { ...rule, hour: Number(hour), minute: Number(minute) }
}

/** 从 cron 的时分或此刻起算：换到间隔模式时不让用户看到时间突然变了。 */
export function defaultIntervalRule(time?: string): ScheduleRuleView {
  const now = Date.now()
  const date = new Date(now)
  const [hour = '00', minute = '00'] = (time ?? `${pad2(date.getHours())}:${pad2(date.getMinutes())}`).split(':')
  return { unit: 'minute', interval: 30, hour: Number(hour), minute: Number(minute), anchorAt: now }
}

/** 换单位时补齐该单位需要的字段，并以此刻重新锚定。 */
function withUnit(rule: ScheduleRuleView, unit: ScheduleRuleView['unit']): ScheduleRuleView {
  const anchorAt = Date.now()
  const base = { ...rule, unit, anchorAt }
  if (unit === 'weekly') return { ...base, weekdays: rule.weekdays?.length ? rule.weekdays : [1] }
  if (unit === 'monthly') {
    return { ...base, monthDays: rule.monthDays?.length ? rule.monthDays : [1], monthlyMode: 'date' }
  }
  if (unit === 'yearly') {
    return {
      ...base,
      months: rule.months?.length ? rule.months : [new Date(anchorAt).getMonth() + 1],
      monthDays: rule.monthDays?.length ? rule.monthDays : [1],
    }
  }
  return base
}

function IntervalRow(props: {
  readonly rule: () => ScheduleRuleView
  readonly invalid: () => boolean
  readonly onPick: (kind: FieldKind) => void
  readonly onClear: () => void
  readonly onChange: (rule: ScheduleRuleView) => void
}) {
  return (
    <RowShell selected={() => 'interval'} onPick={props.onPick} onClear={props.onClear}>
      <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>每</Text>
      <Input
        accessibilityLabel="间隔"
        value={String(props.rule().interval)}
        onChange={(event) => {
          const next = Number(event.value)
          if (Number.isInteger(next) && next >= 1 && next <= 200) {
            props.onChange({ ...props.rule(), interval: next, anchorAt: Date.now() })
          }
        }}
        style={{
          width: 48,
          height: 28,
          paddingHorizontal: 8,
          textAlign: 'center',
          fontSize: 12,
          lineHeight: 16,
          fontVariant: ['tabular-nums'],
          borderRadius: 999,
          backgroundColor: accentSoft(),
          color: color('foreground'),
        }}
      />
      <ChipMenu
        label="单位"
        width={120}
        options={UNIT_OPTIONS}
        value={() => props.rule().unit}
        onPick={(unit) => props.onChange(withUnit(props.rule(), unit as ScheduleRuleView['unit']))}
      />
      {props.rule().unit === 'weekly' ? (
        <WeekdayPicker
          weekdays={() => ruleWeekdaysOf(props.rule().weekdays)}
          onChange={(days) => props.onChange({ ...props.rule(), weekdays: isoWeekdaysOf(days) })}
        />
      ) : null}
      {props.rule().unit === 'yearly' ? (
        <ChipMenu
          label="月份"
          width={96}
          options={MONTHS.map((month) => ({ value: month, label: `${month} 月` }))}
          value={() => String(props.rule().months?.[0] ?? 1)}
          onPick={(month) => props.onChange({ ...props.rule(), months: [Number(month)] })}
        />
      ) : null}
      {props.rule().unit === 'monthly' || props.rule().unit === 'yearly' ? (
        <ChipMenu
          label="日期"
          width={96}
          options={MONTH_DAYS.map((day) => ({ value: day, label: `${day} 号` }))}
          value={() => String(props.rule().monthDays?.[0] ?? 1)}
          onPick={(day) => props.onChange({ ...props.rule(), monthDays: [Number(day)] })}
        />
      ) : null}
      {props.rule().unit === 'minute' ? null : (
        <>
          <Text style={{ paddingHorizontal: 2, fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>
            于
          </Text>
          {props.rule().unit === 'hourly' ? (
            <ChipMenu
              label="分钟"
              width={88}
              tabular
              options={MINUTES.map((minute) => ({ value: minute, label: `${minute} 分` }))}
              value={() => pad2(props.rule().minute)}
              onPick={(minute) => props.onChange({ ...props.rule(), minute: Number(minute) })}
            />
          ) : (
            <TimePicker
              time={() => timeOfRule(props.rule())}
              onChange={(time) => props.onChange(withTime(props.rule(), time))}
            />
          )}
          {props.rule().unit === 'hourly' ? null : (
            <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('muted-foreground') }}>
              {formatGmtOffset()}
            </Text>
          )}
        </>
      )}
      <Text
        style={{
          flexShrink: 1,
          paddingLeft: 4,
          fontSize: 12,
          lineHeight: 16,
          numberOfLines: 1,
          color: color('muted-foreground'),
        }}
      >
        {describeRule(props.rule())}
      </Text>
    </RowShell>
  )
}

/* ── 一次性时间：自绘日历 + 时刻弹层（nsh 没有原生 datetime-local）。 ─────────────────────── */

export function localInputOf(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function atOfLocalInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value.trim())
  if (match === null) return null
  const [, year, month, day, hour, minute] = match
  const at = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), 0, 0).getTime()
  return Number.isFinite(at) ? at : null
}

export function defaultOnceAt(now = Date.now()): number {
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return d.getTime()
}

const WEEK_HEADERS = ['一', '二', '三', '四', '五', '六', '日'] as const

function calendarCells(year: number, month: number): readonly number[] {
  const offset = (new Date(year, month, 1).getDay() + 6) % 7
  const total = new Date(year, month + 1, 0).getDate()
  return Array.from({ length: 42 }, (_, index) => {
    const day = index - offset + 1
    return day >= 1 && day <= total ? day : 0
  })
}

function OnceCalendar(props: {
  readonly at: () => number
  readonly view: () => { readonly year: number; readonly month: number }
  readonly setView: (view: { readonly year: number; readonly month: number }) => void
  readonly onPickDay: (day: number) => void
}) {
  const selectedDay = (): number => {
    const date = new Date(props.at())
    const view = props.view()
    return date.getFullYear() === view.year && date.getMonth() === view.month ? date.getDate() : 0
  }
  const isToday = (day: number): boolean => {
    const date = new Date()
    const view = props.view()
    return date.getFullYear() === view.year && date.getMonth() === view.month && date.getDate() === day
  }
  const shiftMonth = (delta: number): void => {
    const view = props.view()
    const next = new Date(view.year, view.month + delta, 1)
    props.setView({ year: next.getFullYear(), month: next.getMonth() })
  }
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 28 }}>
        <View
          testID="automation-schedule-prev-month"
          role="button"
          focusable
          accessibilityLabel="上个月"
          onPress={() => shiftMonth(-1)}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 6 }}
        >
          <Icon name="ChevronLeft" color={color('muted-foreground')} size={14} />
        </View>
        <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '550', color: color('foreground') }}>
          {`${String(props.view().year)}年${String(props.view().month + 1)}月`}
        </Text>
        <View
          testID="automation-schedule-next-month"
          role="button"
          focusable
          accessibilityLabel="下个月"
          onPress={() => shiftMonth(1)}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 6 }}
        >
          <Icon name="ChevronRight" color={color('muted-foreground')} size={14} />
        </View>
      </View>
      <View style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', justifyItems: 'center' }}>
        <Each of={WEEK_HEADERS} key="index">
          {(label) => (
            <Text style={{ height: 18, fontSize: 11, lineHeight: 18, color: color('muted-foreground') }}>
              {label()}
            </Text>
          )}
        </Each>
      </View>
      <View style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', rowGap: 2, justifyItems: 'center' }}>
        <Each of={calendarCells(props.view().year, props.view().month)} key="index">
          {(day) =>
            day() === 0 ? (
              <View style={{ width: 32, height: 28 }} />
            ) : (
              <View
                testID={`automation-schedule-day-${String(day())}`}
                role="button"
                focusable
                accessibilityLabel={`${String(props.view().year)}年${String(props.view().month + 1)}月${String(day())}日`}
                accessibilityState={{ selected: day() === selectedDay() }}
                onPress={() => props.onPickDay(day())}
                hoverStyle={{ backgroundColor: color('sidebar-accent') }}
                style={{
                  width: 32,
                  height: 28,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 6,
                  backgroundColor:
                    day() === selectedDay()
                      ? color('primary')
                      : isToday(day())
                        ? color('sidebar-accent')
                        : 'transparent',
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    fontVariant: ['tabular-nums'],
                    color: day() === selectedDay() ? color('primary-foreground') : color('foreground'),
                  }}
                >
                  {String(day())}
                </Text>
              </View>
            )
          }
        </Each>
      </View>
    </View>
  )
}

function OnceInput(props: { readonly at: () => number; readonly onChange: (at: number) => void }) {
  const open = signal(false)
  const view = signal({ year: new Date(props.at()).getFullYear(), month: new Date(props.at()).getMonth() })
  const date = (): Date => new Date(props.at())
  const time = (): string => `${pad2(date().getHours())}:${pad2(date().getMinutes())}`
  const syncView = (): void => {
    const current = date()
    view.set({ year: current.getFullYear(), month: current.getMonth() })
  }
  const pickDay = (day: number): void => {
    const current = date()
    const next = new Date(current)
    next.setFullYear(view().year, view().month, day)
    next.setHours(current.getHours(), current.getMinutes(), 0, 0)
    props.onChange(next.getTime())
  }
  const pickTime = (next: string): void => {
    const [hour = '00', minute = '00'] = next.split(':')
    const current = date()
    const updated = new Date(current)
    updated.setHours(Number(hour), Number(minute), 0, 0)
    props.onChange(updated.getTime())
  }
  return (
    <Popover
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open)
        if (event.open) syncView()
      }}
      placement="bottom"
      align="start"
      offset={4}
      margin={12}
      popupStyle={{
        width: 252,
        padding: 10,
        borderWidth: hairline(),
        borderColor: color('divider'),
        borderRadius: 12,
        backgroundColor: color('popover'),
        boxShadow: shadow('md'),
      }}
      trigger={
        <View
          testID="automation-schedule-once"
          role="button"
          focusable
          accessibilityLabel="运行时间"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{
            height: 28,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingLeft: 10,
            paddingRight: 8,
            borderRadius: 999,
            backgroundColor: open() ? color('sidebar-accent') : accentSoft(),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'], color: color('foreground') }}>
            {localInputOf(props.at())}
          </Text>
          <Icon name="CalendarDays" color={color('muted-foreground')} size={14} />
        </View>
      }
    >
      <View style={{ gap: 8 }}>
        <OnceCalendar at={props.at} view={view} setView={(next) => view.set(next)} onPickDay={pickDay} />
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            paddingTop: 8,
            borderTopWidth: hairline(),
            borderTopColor: color('divider'),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>时刻</Text>
          <TimePicker
            time={time}
            onChange={pickTime}
            testID="automation-schedule-once-time"
            accessibilityLabel="运行时刻"
          />
        </View>
      </View>
    </Popover>
  )
}

/* ── 周期行 ──────────────────────────────────────────────────────────────────────────────── */

export interface AutomationScheduleFieldProps {
  readonly schedule: () => ScheduleView
  readonly preview: () => { readonly times: readonly number[]; readonly problem: string | null } | null
  readonly error: () => string | null
  readonly onChange: (schedule: ScheduleInput) => void
}

export function AutomationScheduleField(props: AutomationScheduleFieldProps) {
  const forced = signal(false)
  const cron = () => props.schedule().cron
  const rule = () => props.schedule().rule ?? null
  const kind = (): FieldKind => {
    if (rule() !== null) return 'interval'
    if (props.schedule().at !== null) return 'once'
    if (forced()) return 'custom'
    return scheduleKindOf(cron()) ?? 'custom'
  }
  const time = () => scheduleTimeOf(cron()) ?? '09:00'
  const weekdays = () => scheduleWeekdaysOf(cron())
  const dayOfMonth = () => scheduleDayOfMonthOf(cron()) ?? 1
  const feedback = () => {
    const problem = props.preview()?.problem ?? null
    return props.error() ?? (problem === null ? null : (PROBLEMS[problem] ?? problem))
  }

  const pick = (next: FieldKind): void => {
    forced.set(next === 'custom')
    if (next === 'interval') {
      props.onChange({ cron: null, at: null, rule: defaultIntervalRule(time()) })
      return
    }
    if (next === 'once') {
      props.onChange({ cron: null, at: props.schedule().at ?? defaultOnceAt(), rule: null })
      return
    }
    if (next === 'custom') {
      props.onChange({ cron: cron() ?? DEFAULT_SCHEDULE, at: null, rule: null })
      return
    }
    if (next === 'weekly') {
      props.onChange({ cron: scheduleFor('weekly', time(), [1]), at: null, rule: null })
      return
    }
    props.onChange({ cron: scheduleFor(next, time()), at: null, rule: null })
  }

  const clear = (): void => {
    forced.set(false)
    props.onChange({ cron: null, at: null, rule: null })
  }

  return (
    <View style={{ gap: 12 }}>
      <If when={rule() !== null}>
        {() => (
          <IntervalRow
            rule={() => rule() as ScheduleRuleView}
            invalid={() => feedback() !== null}
            onPick={pick}
            onClear={clear}
            onChange={(next) => props.onChange({ cron: null, at: null, rule: next })}
          />
        )}
      </If>
      <If when={rule() === null && cron() === null && props.schedule().at === null}>
        {() => <ScheduleMenu empty selected={() => null} onPick={pick} />}
      </If>
      <If when={rule() === null && (cron() !== null || props.schedule().at !== null)}>
        {() => (
          <RowShell selected={kind} onPick={pick} onClear={clear}>
            <If when={props.schedule().at !== null}>
              {() => (
                <OnceInput
                  at={() => props.schedule().at ?? Date.now()}
                  onChange={(at) => props.onChange({ cron: null, at, rule: null })}
                />
              )}
            </If>
            <If when={props.schedule().at === null && kind() === 'custom'}>
              {() => (
                <Input
                  testID="automation-schedule-cron"
                  accessibilityLabel="crontab 表达式"
                  placeholder="0 9 * * *"
                  value={cron() ?? ''}
                  onChange={(event) => props.onChange({ cron: event.value, at: null, rule: null })}
                  style={{
                    height: 28,
                    minWidth: 176,
                    flexGrow: 1,
                    paddingHorizontal: 12,
                    fontSize: 12,
                    lineHeight: 16,
                    fontFamily: 'Consolas, "SFMono-Regular", Menlo, monospace',
                    borderRadius: 999,
                    backgroundColor: accentSoft(),
                    color: color('foreground'),
                  }}
                />
              )}
            </If>
            <If when={props.schedule().at === null && isPeriodic(kind())}>
              {() => (
                <PeriodicDetail
                  kind={() => kind() as PeriodicKind}
                  cron={cron}
                  time={time}
                  weekdays={weekdays}
                  dayOfMonth={dayOfMonth}
                  onChange={(next) => props.onChange({ cron: next, at: null, rule: null })}
                />
              )}
            </If>
          </RowShell>
        )}
      </If>

      <If when={feedback() !== null}>
        {() => (
          <Text
            testID="automation-schedule-feedback"
            style={{ fontSize: 12, lineHeight: 16, color: color('destructive') }}
          >
            {feedback() ?? ''}
          </Text>
        )}
      </If>
    </View>
  )
}

/** 周期档的附加格：星期 / 日期 + 「于」 + 时刻 / 分钟 + 时区 + 人话。 */
function PeriodicDetail(props: {
  readonly kind: () => PeriodicKind
  readonly cron: () => string | null
  readonly time: () => string
  readonly weekdays: () => readonly Weekday[]
  readonly dayOfMonth: () => number
  readonly onChange: (cron: string) => void
}) {
  const current = () => props.kind()
  const cronOf = (next: string): void => props.onChange(next)
  return (
    <>
      {current() === 'weekly' ? (
        <WeekdayPicker
          weekdays={props.weekdays}
          onChange={(next) => cronOf(scheduleFor('weekly', props.time(), next))}
        />
      ) : null}
      {current() === 'monthly' ? (
        <ChipMenu
          label="日期"
          width={96}
          options={MONTH_DAYS.map((day) => ({ value: day, label: `${day} 号` }))}
          value={() => String(props.dayOfMonth())}
          onPick={(day) => cronOf(scheduleFor('monthly', props.time(), props.weekdays(), Number(day)))}
        />
      ) : null}
      <Text style={{ paddingHorizontal: 2, fontSize: 12, lineHeight: 16, color: color('muted-foreground') }}>于</Text>
      {current() === 'hourly' ? (
        <ChipMenu
          label="分钟"
          width={88}
          tabular
          options={MINUTES.map((minute) => ({ value: minute, label: `${minute} 分` }))}
          value={() => pad2(scheduleMinuteOf(props.cron()) ?? 0)}
          onPick={(minute) => cronOf(scheduleFor('hourly', `00:${minute}`))}
        />
      ) : (
        <TimePicker
          time={props.time}
          onChange={(next) => {
            const kind = current()
            cronOf(
              kind === 'weekly'
                ? scheduleFor('weekly', next, props.weekdays())
                : kind === 'monthly'
                  ? scheduleFor('monthly', next, props.weekdays(), props.dayOfMonth())
                  : scheduleFor(kind, next),
            )
          }}
        />
      )}
      {current() === 'hourly' ? null : (
        <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('muted-foreground') }}>
          {formatGmtOffset()}
        </Text>
      )}
      <Text
        style={{
          flexShrink: 1,
          paddingLeft: 4,
          fontSize: 12,
          lineHeight: 16,
          numberOfLines: 1,
          color: color('muted-foreground'),
        }}
      >
        {describeSchedule(props.cron())}
      </Text>
    </>
  )
}
