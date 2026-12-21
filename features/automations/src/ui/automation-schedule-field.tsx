import { AppMenu, AppMenuItem, hairline, Icon, Pressable, TextField } from '@poietica/design-system'
import { signal, Text, token, View } from 'nsh'
import { type CalendarEntry, DatePicker, TimeField } from 'nsh/base'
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

const PROBLEMS: Readonly<Record<string, string>> = {
  never_runs: '这段日程没有未来的运行时间。',
  too_frequent: '最小调度粒度是一分钟。',
  unreadable: '无法识别这段 crontab 表达式。',
  time_zone: '任务记着的时区无效。',
  in_past: '这个时间已经过去了。',
  conflict: '周期计划与一次性时间只能二选一。',
}

type FieldKind = 'once' | 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'interval' | 'custom'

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

const MINUTES: readonly string[] = Array.from({ length: 60 }, (_, minute) => pad2(minute))
const MONTH_DAYS: readonly string[] = Array.from({ length: 31 }, (_, index) => String(index + 1))
const MONTHS: readonly string[] = Array.from({ length: 12 }, (_, index) => String(index + 1))

function accentSoft(): string {
  return `color-mix(in srgb, ${token('sidebar-accent')} 60%, transparent)`
}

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
        <Pressable
          testID={props.testID}
          accessibilityLabel={props.label}
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: token('sidebar-accent') }}
          style={{
            height: 28,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingLeft: 10,
            paddingRight: 6,
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
            backgroundColor: open() ? token('sidebar-accent') : accentSoft(),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: token('foreground') }}>
            {current()}
          </Text>
          <Icon name="ChevronDown" color={token('muted-foreground')} size={14} />
        </Pressable>
      }
    >
      <Each of={props.options} key={(option) => option.value}>
        {(option) => (
          <AppMenuItem
            testID={props.testID === undefined ? undefined : `${props.testID}-${option().value}`}
            role="menuitemradio"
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
                color: token('foreground'),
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

function ScheduleTimeField(props: {
  readonly time: () => string
  readonly onChange: (time: string) => void
  readonly testID?: string
  readonly accessibilityLabel?: string
}) {
  return (
    <TimeField
      testID={props.testID ?? 'automation-schedule-time-trigger'}
      value={props.time()}
      precision="minute"
      hourCycle="h23"
      accessibilityLabel={props.accessibilityLabel ?? '运行时间'}
      onChange={(event) => {
        if (event.value !== props.time()) props.onChange(event.value)
      }}
      class="h-7 flex-row items-center rounded-full px-2 corner-round"
      style={{ backgroundColor: accentSoft() }}
      segmentClass="group rounded-sm px-0.5 text-xs tabular-nums text-foreground focus:bg-sidebar-accent corner-squircle"
      separatorClass="text-xs text-muted-foreground"
    />
  )
}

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
        <Pressable
          accessibilityLabel="星期"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: token('sidebar-accent') }}
          style={{
            height: 28,
            maxWidth: 176,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingLeft: 10,
            paddingRight: 6,
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
            backgroundColor: open() ? token('sidebar-accent') : accentSoft(),
          }}
        >
          <Text style={{ flexShrink: 1, fontSize: 12, lineHeight: 16, numberOfLines: 1, color: token('foreground') }}>
            {label()}
          </Text>
          <Icon name="ChevronDown" color={token('muted-foreground')} size={14} />
        </Pressable>
      }
    >
      <Each of={WEEKDAY_ORDER} key={(day) => day}>
        {(day) => {
          const active = () => props.weekdays().includes(day())
          return (
            <AppMenuItem
              role="menuitemcheckbox"
              checked={active()}
              onSelect={() => {
                const held = props.weekdays()
                if (active() && held.length === 1) return
                const next = active() ? held.filter((value) => value !== day()) : [...held, day()]
                props.onChange(WEEKDAY_ORDER.filter((value) => next.includes(value)))
              }}
            >
              <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>
                {WEEKDAY_LABELS[day()]}
              </Text>
            </AppMenuItem>
          )
        }}
      </Each>
    </AppMenu>
  )
}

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
          <Pressable
            testID="automation-schedule-add"
            accessibilityLabel="添加计划"
            accessibilityState={{ expanded: open() }}
            hoverStyle={{ backgroundColor: token('popup-highlight') }}
            style={{
              height: 44,
              width: '100%',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 16,
              borderWidth: 1,
              borderColor: token('divider'),
              borderRadius: token('radius-lg'),
              borderCurve: 'continuous',
              backgroundColor: token('popover'),
            }}
          >
            <Icon name="Plus" color={token('muted-foreground')} />
            <Text style={{ fontSize: 14, lineHeight: 20, color: token('muted-foreground') }}>添加计划</Text>
          </Pressable>
        ) : (
          <Pressable
            testID="automation-schedule-kind-trigger"
            accessibilityLabel="计划频率"
            accessibilityState={{ expanded: open() }}
            hoverStyle={{ backgroundColor: token('sidebar-accent') }}
            style={{
              height: 28,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingLeft: 12,
              paddingRight: 8,
              borderRadius: token('radius-full'),
              borderCurve: 'circular',
              backgroundColor: open() ? token('sidebar-accent') : accentSoft(),
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 16, color: token('foreground') }}>
              {LABELS[props.selected() ?? 'daily']}
            </Text>
            <Icon name="ChevronDown" color={token('muted-foreground')} size={14} />
          </Pressable>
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
            <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>{LABELS[kind()]}</Text>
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
        borderColor: token('divider'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('popover'),
        paddingVertical: 4,
        paddingLeft: 7,
        paddingRight: 8,
      }}
    >
      <ScheduleMenu empty={false} selected={props.selected} onPick={props.onPick} />
      {props.children as never}
      <View style={{ flex: 1 }} />
      <Pressable
        testID="automation-schedule-clear"
        accessibilityLabel="移除计划"
        hoverStyle={{ backgroundColor: token('sidebar-accent') }}
        onPress={props.onClear}
        style={{ padding: 6, borderRadius: token('radius-md'), borderCurve: 'continuous' }}
      >
        <Icon name="X" color={token('muted-foreground')} size={16} />
      </Pressable>
    </View>
  )
}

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

export function defaultIntervalRule(time?: string): ScheduleRuleView {
  const now = Date.now()
  const date = new Date(now)
  const [hour = '00', minute = '00'] = (time ?? `${pad2(date.getHours())}:${pad2(date.getMinutes())}`).split(':')
  return { unit: 'minute', interval: 30, hour: Number(hour), minute: Number(minute), anchorAt: now }
}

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
      <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>每</Text>
      <TextField
        variant="bare"
        accessibilityLabel="间隔"
        value={String(props.rule().interval)}
        onChange={(value) => {
          const next = Number(value)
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
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: accentSoft(),
          color: token('foreground'),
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
          <Text style={{ paddingHorizontal: 2, fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>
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
            <ScheduleTimeField
              time={() => timeOfRule(props.rule())}
              onChange={(time) => props.onChange(withTime(props.rule(), time))}
            />
          )}
          {props.rule().unit === 'hourly' ? null : (
            <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: token('muted-foreground') }}>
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
          color: token('muted-foreground'),
        }}
      >
        {describeRule(props.rule())}
      </Text>
    </RowShell>
  )
}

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

function isoDateOf(at: number): string {
  const date = new Date(at)
  return `${String(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function isoDateTimeOf(at: number): string {
  const date = new Date(at)
  return `${isoDateOf(at)}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function atOfDateTime(value: string | null): number | null {
  if (value === null) return null
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})[T ]([0-9]{2}):([0-9]{2})/.exec(value.trim())
  if (match === null) return null
  const [, year, month, day, hour, minute] = match
  const at = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), 0, 0).getTime()
  return Number.isFinite(at) ? at : null
}

const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'] as const

function renderOnceItem(item: CalendarEntry) {
  if (item.kind === 'previous') {
    return (
      <View testID="automation-schedule-prev-month">
        <Icon name="ChevronLeft" color={token('muted-foreground')} size={14} />
      </View>
    )
  }
  if (item.kind === 'next') {
    return (
      <View testID="automation-schedule-next-month">
        <Icon name="ChevronRight" color={token('muted-foreground')} size={14} />
      </View>
    )
  }
  if (item.kind === 'weekday') {
    return (
      <Text style={{ fontSize: 11, lineHeight: 18, color: token('muted-foreground') }}>
        {WEEKDAY_NAMES[item.value] ?? ''}
      </Text>
    )
  }
  if (item.kind === 'monthToggle' || item.kind === 'month') {
    return <Text>{String(item.value)}月</Text>
  }
  if (item.kind === 'yearToggle' || item.kind === 'year') {
    return <Text>{String(item.value)}</Text>
  }
  return <Text testID={`automation-schedule-day-${String(item.value)}`}>{String(item.value)}</Text>
}

function OnceInput(props: { readonly at: () => number; readonly onChange: (at: number) => void }) {
  return (
    <DatePicker
      value={isoDateTimeOf(props.at())}
      onChange={(event) => {
        const value = typeof event.value === 'string' ? event.value : null
        const next = atOfDateTime(value)
        if (next !== null && next !== props.at()) props.onChange(next)
      }}
      timePrecision="minute"
      hourCycle="h23"
      placement="bottom"
      align="start"
      offset={4}
      margin={12}
      accessibilityLabel="运行时间"
      timeAccessibilityLabel="运行时刻"
      previousAccessibilityLabel="上个月"
      nextAccessibilityLabel="下个月"
      popupClass="shadow-md dark:shadow-md-dark"
      popupStyle={{
        width: 252,
        padding: 10,
        borderWidth: hairline(),
        borderColor: token('divider'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
        backgroundColor: token('popover'),
      }}
      headerClass="flex-row items-center justify-between"
      bodyClass="gap-1"
      rowClass="flex-row justify-between"
      itemClass="h-7 min-w-7 items-center justify-center rounded-md text-xs tabular-nums focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring selected:bg-primary selected:text-primary-foreground data-today:bg-sidebar-accent corner-squircle"
      timeClass="mt-2 gap-8 border-t border-divider pt-2"
      timeLabel={<Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>时刻</Text>}
      timeFieldClass="h-7 flex-row items-center rounded-md px-2 corner-squircle"
      segmentClass="group rounded-sm px-0.5 text-xs tabular-nums text-foreground focus:bg-sidebar-accent corner-squircle"
      separatorClass="text-xs text-muted-foreground"
      renderItem={renderOnceItem}
      trigger={
        <View
          testID="automation-schedule-once"
          hoverStyle={{ backgroundColor: token('sidebar-accent') }}
          style={{
            height: 28,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingLeft: 10,
            paddingRight: 8,
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
            backgroundColor: accentSoft(),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'], color: token('foreground') }}>
            {localInputOf(props.at())}
          </Text>
          <Icon name="CalendarDays" color={token('muted-foreground')} size={14} />
        </View>
      }
    />
  )
}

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
                <TextField
                  variant="bare"
                  testID="automation-schedule-cron"
                  accessibilityLabel="crontab 表达式"
                  placeholder="0 9 * * *"
                  value={cron() ?? ''}
                  onChange={(value) => props.onChange({ cron: value, at: null, rule: null })}
                  style={{
                    height: 28,
                    minWidth: 176,
                    flexGrow: 1,
                    paddingHorizontal: 12,
                    fontSize: 12,
                    lineHeight: 16,
                    fontFamily: token('font-mono'),
                    borderRadius: token('radius-full'),
                    borderCurve: 'circular',
                    backgroundColor: accentSoft(),
                    color: token('foreground'),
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
            style={{ fontSize: 12, lineHeight: 16, color: token('destructive') }}
          >
            {feedback() ?? ''}
          </Text>
        )}
      </If>
    </View>
  )
}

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
      <Text style={{ paddingHorizontal: 2, fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>于</Text>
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
        <ScheduleTimeField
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
        <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: token('muted-foreground') }}>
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
          color: token('muted-foreground'),
        }}
      >
        {describeSchedule(props.cron())}
      </Text>
    </>
  )
}
