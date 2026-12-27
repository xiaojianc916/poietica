import { hairline, Segmented, SettingsContent, SettingsGroup, SettingsPage } from '@poietica/design-system'
import { computed, signal, Text, token, View } from 'nsh'
import { Cell, Grid, Line, Plot, PlotAxis } from 'nsh/base/plot'
import {
  type ActivityDay,
  busiestOf,
  dateOf,
  formatTokens,
  HEAT_LEVELS,
  labelModels,
  levelOf,
  type ModelNames,
  type ModelSeries,
  modelSeries,
  spread,
  spreadWeeks,
  summarize,
} from './usage-activity'
import type { UsageSession } from './usage-session'

export interface UsagePageProps {
  readonly session: UsageSession
  readonly threadTimes: () => readonly (string | number)[]
  readonly modelNames: () => ModelNames
}

const SPANS: readonly { readonly value: '7' | '30'; readonly label: string }[] = [
  { value: '7', label: '最近 7 天' },
  { value: '30', label: '最近 30 天' },
]

const HEATMAP_WEEKS = 26
const HEAT_SWATCH = 10
const PLOT_HEIGHT = 180
const AXIS_LABELS = 14
const HEAT_MIX_SHARES = [30, 55, 78] as const
const EMPTY_LEDGER: ReadonlyMap<string, number> = new Map()
const HEAT_WEEK_DOMAIN = Array.from({ length: HEATMAP_WEEKS }, (_, week) => String(week))
const HEAT_WEEKDAY_DOMAIN = ['0', '1', '2', '3', '4', '5', '6']
const SERIES_INK_KEYS = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6'] as const
const SERIES_STROKES = [
  'stroke-chart-1 stroke-2',
  'stroke-chart-2 stroke-2',
  'stroke-chart-3 stroke-2',
  'stroke-chart-4 stroke-2',
  'stroke-chart-5 stroke-2',
  'stroke-chart-6 stroke-2',
] as const
const SERIES_HOVER_DOTS = [
  'size-2.5 rounded-full border-2 border-background bg-chart-1 corner-round',
  'size-2.5 rounded-full border-2 border-background bg-chart-2 corner-round',
  'size-2.5 rounded-full border-2 border-background bg-chart-3 corner-round',
  'size-2.5 rounded-full border-2 border-background bg-chart-4 corner-round',
  'size-2.5 rounded-full border-2 border-background bg-chart-5 corner-round',
  'size-2.5 rounded-full border-2 border-background bg-chart-6 corner-round',
] as const

function seriesInk(index: number): string {
  return token(SERIES_INK_KEYS[index % SERIES_INK_KEYS.length] ?? 'chart-1')
}

function seriesStroke(index: number): string {
  return SERIES_STROKES[index % SERIES_STROKES.length] ?? SERIES_STROKES[0]
}

function seriesHoverDot(index: number): string {
  return SERIES_HOVER_DOTS[index % SERIES_HOVER_DOTS.length] ?? SERIES_HOVER_DOTS[0]
}

export function UsagePage(props: UsagePageProps) {
  const session = props.session
  const windowDays = computed(() => Number(session.days()))
  const selectedSpan = computed(() => (String(session.days()) === '30' ? '30' : '7'))
  const series = computed(() =>
    labelModels(modelSeries(session.modelDays() ?? [], new Date(), windowDays()), props.modelNames()),
  )
  const overview = computed(() => summarize(props.threadTimes(), new Date(), windowDays()))
  const tokens = computed(() => {
    const held = session.ledger()
    return held === undefined
      ? undefined
      : spread(held, new Date(), windowDays()).reduce((sum, day) => sum + day.count, 0)
  })
  const heatmap = computed(() => spreadWeeks(session.ledger() ?? EMPTY_LEDGER, new Date(), HEATMAP_WEEKS))

  return (
    <SettingsContent testID="usage-page" title="用量">
      <SettingsPage>
        {session.error() === null ? null : <SettingsError text={session.error() ?? ''} />}

        <SettingsGroup
          title="概览"
          headerAction={
            <Segmented
              testID="usage-window"
              accessibilityLabel="概览的时间范围"
              value={selectedSpan()}
              options={SPANS}
              onChange={(value) => void session.setDays(Number(value))}
            />
          }
        >
          <View style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            <Each
              of={metricsOf(overview(), tokens(), session.messages(), series()[0]?.label)}
              key={(metric) => metric.label}
            >
              {(metric, index) => (
                <MetricCell
                  label={metric().label}
                  value={metric().value}
                  long={metric().long === true}
                  column={index() % 3}
                  row={Math.floor(index() / 3)}
                />
              )}
            </Each>
          </View>
        </SettingsGroup>

        <SettingsGroup title={`Token 热力图 · 最近 ${String(HEATMAP_WEEKS)} 周`}>
          <View style={{ padding: 14, gap: 12 }}>
            <Heatmap days={heatmap} />
          </View>
        </SettingsGroup>

        <SettingsGroup title="每日 Token 趋势图">
          {series().length === 0 ? (
            <View
              style={{
                minHeight: 96,
                alignItems: 'center',
                justifyContent: 'center',
                paddingVertical: 16,
                paddingHorizontal: 14,
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: token('muted-foreground') }}>
                这一段还没有按模型的账。
              </Text>
            </View>
          ) : (
            <View style={{ padding: 14, gap: 12 }}>
              <ModelTrend series={series} />
            </View>
          )}
        </SettingsGroup>
      </SettingsPage>
    </SettingsContent>
  )
}

interface Metric {
  readonly label: string
  readonly value: string | undefined
  readonly long?: boolean
}

function metricsOf(
  overview: { readonly threads: number; readonly activeDays: number; readonly streak: number },
  tokens: number | undefined,
  messages: number | undefined,
  busiest: string | undefined,
): readonly Metric[] {
  return [
    { label: 'Token 用量', value: tokens === undefined ? undefined : formatTokens(tokens) },
    { label: '对话数', value: String(overview.threads) },
    { label: '消息数量', value: messages === undefined ? undefined : String(messages) },
    { label: '活跃天数', value: String(overview.activeDays) },
    { label: '连续天数', value: String(overview.streak) },
    { label: '最常用模型', value: busiest, long: true },
  ]
}

function SettingsError(props: { readonly text: string }) {
  return (
    <View
      role="alert"
      style={{
        marginBottom: 18,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: hairline(),
        borderColor: token('destructive'),
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
      }}
    >
      <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: '550', color: token('destructive') }}>{props.text}</Text>
    </View>
  )
}

function MetricCell(props: {
  readonly label: string
  readonly value: string | undefined
  readonly long: boolean
  readonly column: number
  readonly row: number
}) {
  const missing = (): boolean => props.value === undefined
  return (
    <View style={{ position: 'relative', gap: 4, paddingVertical: 12, paddingHorizontal: 14 }}>
      {props.column === 0 ? null : (
        <View
          style={{
            position: 'absolute',
            top: 14,
            bottom: 14,
            left: 0,
            width: hairline(),
            backgroundColor: token('settings-divider'),
          }}
        />
      )}
      {props.row === 0 ? null : (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 14,
            right: 14,
            height: hairline(),
            backgroundColor: token('settings-divider'),
          }}
        />
      )}
      <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>{props.label}</Text>
      <Text
        style={{
          fontSize: props.long ? 14 : 22,
          lineHeight: props.long ? 19.6 : 28.6,
          fontWeight: missing() ? '400' : '550',
          fontVariant: ['tabular-nums'],
          numberOfLines: props.long ? 2 : 1,
          color: missing() ? token('placeholder') : token('foreground'),
        }}
      >
        {props.value ?? '—'}
      </Text>
    </View>
  )
}

interface HeatRow {
  readonly date: string
  readonly count: number
  readonly week: string
  readonly weekday: string
  readonly level: string
}

function heatRows(days: readonly ActivityDay[], busiest: number): HeatRow[] {
  return days.map((day, index) => ({
    date: day.date,
    count: day.count,
    week: String(Math.floor(index / 7)),
    weekday: String(index % 7),
    level: String(levelOf(day.count, busiest)),
  }))
}

function heatMix(percent: number, base: string): string {
  return `color-mix(in oklch, ${token('info')} ${String(percent)}%, ${base})`
}

function heatColors(): readonly [string, string, string, string, string] {
  const base = token('heatmap-empty')
  return [
    base,
    heatMix(HEAT_MIX_SHARES[0], base),
    heatMix(HEAT_MIX_SHARES[1], base),
    heatMix(HEAT_MIX_SHARES[2], base),
    token('info'),
  ]
}

function heatColorScale() {
  return {
    type: 'ordinal' as const,
    domain: HEAT_LEVELS.map(String),
    range: [...heatColors()],
  }
}

function heatHintOf(days: readonly ActivityDay[], index: number | null): string | undefined {
  if (index === null) return undefined
  const day = days[index]
  return day === undefined ? undefined : tooltipOf(day)
}

function tooltipOf(day: ActivityDay): string | undefined {
  if (day.count <= 0) return undefined
  const date = dateOf(day.date)
  return `${String(date.getMonth() + 1)}月${String(date.getDate())}日：${formatTokens(day.count)} token`
}

function Heatmap(props: { readonly days: () => readonly ActivityDay[] }) {
  const hovered = signal<number | null>(null)
  const busiest = computed(() => busiestOf(props.days()))
  const rows = computed(() => heatRows(props.days(), busiest()))
  const hint = computed(() => heatHintOf(props.days(), hovered()))
  const colorScale = computed(() => heatColorScale())

  return (
    <View testID="usage-heatmap" style={{ gap: 10 }}>
      <Plot
        data={rows()}
        xScale={{ type: 'band', domain: HEAT_WEEK_DOMAIN, paddingInner: 0.12, paddingOuter: 0 }}
        yScale={{ type: 'band', domain: HEAT_WEEKDAY_DOMAIN, paddingInner: 0.12, paddingOuter: 0 }}
        colorScale={colorScale()}
        accessibilityLabel={`Token 热力图，最近 ${String(HEATMAP_WEEKS)} 周每日用量`}
        accessibilityValue={{ text: hint() }}
        tooltipOffset={8}
        tooltipContent={
          <If when={hint() !== undefined}>
            <View
              style={{
                borderRadius: token('radius-md'),
                borderCurve: 'continuous',
                paddingHorizontal: 12,
                paddingVertical: 6,
                backgroundColor: token('tooltip-surface'),
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, color: token('tooltip-ink') }}>{hint()}</Text>
            </View>
          </If>
        }
        onHoverChange={({ index }) => hovered.set(index)}
        style={{ width: '100%', aspectRatio: HEATMAP_WEEKS / 7 }}
      >
        <Cell
          x="week"
          y="weekday"
          color="level"
          cornerRadii={4}
          hoverCellClass="rounded-sm outline-2 outline-offset-1 outline-foreground corner-squircle"
        />
      </Plot>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 3 }}>
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>较少</Text>
        <Each of={HEAT_LEVELS} key="index">
          {(level) => <View style={heatCellStyle(level(), HEAT_SWATCH)} />}
        </Each>
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>较多</Text>
      </View>
    </View>
  )
}

function heatCellStyle(level: number, size: number | undefined) {
  const colors = heatColors()
  const style = {
    aspectRatio: 1,
    borderRadius: token('radius-sm'),
    borderCurve: 'continuous' as const,
    backgroundColor: colors[level] ?? colors[0],
  }
  return size === undefined ? style : { ...style, width: size, height: size }
}

interface TrendRow {
  readonly date: string
  readonly count: number
}

function trendRowsOf(days: readonly ActivityDay[]): TrendRow[] {
  return days.map((day) => ({ date: day.date, count: day.count }))
}

function trendGrid(domain: readonly [number, number]): number[] {
  return [0, 0.25, 0.5, 0.75, 1].map((share) => domain[0] + (domain[1] - domain[0]) * share)
}

function curveAt(from: number, first: number, second: number, to: number, t: number): number {
  const rest = 1 - t
  return rest * rest * rest * from + 3 * rest * rest * t * first + 3 * rest * t * t * second + t * t * t * to
}

function curveRoots(from: number, first: number, second: number, to: number): number[] {
  const start = first - from
  const middle = second - first
  const end = to - second
  const quadratic = start - 2 * middle + end
  const linear = 2 * (middle - start)
  if (Math.abs(quadratic) < 1e-12) return Math.abs(linear) < 1e-12 ? [] : [-start / linear]
  const discriminant = linear * linear - 4 * quadratic * start
  if (discriminant < 0) return []
  const root = Math.sqrt(discriminant)
  return [(-linear + root) / (2 * quadratic), (-linear - root) / (2 * quadratic)]
}

// nsh 的 natural 曲线是 Catmull-Rom 样条：相邻两点之间为三次贝塞尔，控制点由前后邻点给出，会在峰值后的 0 值处摆到 0 以下。
function naturalExtentOf(values: readonly number[]): [number, number] {
  if (values.length === 0) return [0, 0]
  let low = Infinity
  let high = -Infinity
  const take = (value: number) => {
    low = Math.min(low, value)
    high = Math.max(high, value)
  }
  for (let index = 0; index + 1 < values.length; index += 1) {
    const before = values[Math.max(index - 1, 0)] ?? 0
    const from = values[index] ?? 0
    const to = values[index + 1] ?? 0
    const after = values[Math.min(index + 2, values.length - 1)] ?? 0
    const first = from + (to - before) / 6
    const second = to - (after - from) / 6
    take(from)
    take(to)
    for (const t of curveRoots(from, first, second, to)) {
      if (t > 0 && t < 1) take(curveAt(from, first, second, to, t))
    }
  }
  if (values.length === 1) take(values[0] ?? 0)
  return [low, high]
}

function trendDomain(series: readonly ModelSeries[]): [number, number] {
  let low = Infinity
  let high = -Infinity
  for (const line of series) {
    const [lineLow, lineHigh] = naturalExtentOf(line.days.map((day) => day.count))
    low = Math.min(low, lineLow)
    high = Math.max(high, lineHigh)
  }
  if (!(high > 0)) return [0, 1]
  return [Math.min(low, 0), (high * 15) / 14]
}

function labelledTicks(count: number): number[] {
  if (count <= AXIS_LABELS) return Array.from({ length: count }, (_, index) => index)
  const kept: number[] = []
  for (let index = 0; index < count; index += 1) {
    if (index === 0 || index === count - 1 || index % 5 === 0) kept.push(index)
  }
  return kept
}

function axisLabelOf(key: string): string {
  const date = dateOf(key)
  return `${String(date.getMonth() + 1)}/${String(date.getDate())}`
}

function trendValueOf(days: readonly ActivityDay[], index: number | null): string | undefined {
  if (index === null) return undefined
  const day = days[index]
  if (day === undefined) return undefined
  return `${axisLabelOf(day.date)}：${formatTokens(day.count)} token`
}

function TrendTooltip(props: { readonly series: () => readonly ModelSeries[]; readonly index: () => number | null }) {
  const spend = computed(() => {
    const index = props.index()
    return index === null ? [] : spendOf(props.series(), index)
  })
  return (
    <If when={spend().length > 0}>
      <View
        style={{
          gap: 4,
          paddingVertical: 6,
          paddingHorizontal: 10,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
          backgroundColor: token('tooltip-surface'),
        }}
      >
        <Each of={spend()} key={(row) => row.label}>
          {(row) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: token('radius-full'),
                  borderCurve: 'circular',
                  backgroundColor: seriesInk(row().ink),
                }}
              />
              <Text style={{ fontSize: 12, lineHeight: 17.4, color: token('tooltip-ink') }}>{row().label}</Text>
              <View style={{ flex: 1 }} />
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 17.4,
                  fontVariant: ['tabular-nums'],
                  numberOfLines: 1,
                  color: token('tooltip-ink'),
                }}
              >
                {`${formatTokens(row().tokens)} token`}
              </Text>
            </View>
          )}
        </Each>
      </View>
    </If>
  )
}

function ModelTrend(props: { readonly series: () => readonly ModelSeries[] }) {
  const hovered = signal<number | null>(null)
  const days = computed(() => props.series()[0]?.days ?? [])
  const domain = computed(() => trendDomain(props.series()))
  const grid = computed(() => trendGrid(domain()))
  const ticks = computed(() => labelledTicks(days().length))
  const value = computed(() => trendValueOf(days(), hovered()))

  return (
    <View testID="usage-trend" style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 4, columnGap: 12 }}>
        <Each of={props.series()} key={(line) => line.model}>
          {(line, index) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: token('radius-sm'),
                  borderCurve: 'continuous',
                  backgroundColor: seriesInk(index()),
                }}
              />
              <Text style={{ fontSize: 12, lineHeight: 18, color: token('foreground') }}>{line().label}</Text>
            </View>
          )}
        </Each>
      </View>

      <Plot
        testID="usage-trend-plot"
        data={trendRowsOf(days())}
        y="count"
        xScale={{ type: 'point' }}
        yScale={{ type: 'linear', domain: domain() }}
        accessibilityLabel="每日 Token 趋势图"
        accessibilityValue={{ text: value() }}
        crossLineClass="w-px h-full bg-divider"
        tooltipPlacement="pointer"
        tooltipOffset={10}
        tooltipContent={<TrendTooltip series={props.series} index={hovered} />}
        onHoverChange={({ index }) => hovered.set(index)}
        class="mb-6"
        style={{ height: PLOT_HEIGHT }}
      >
        <Grid y={grid()} class="stroke-divider" style={{ strokeDasharray: '3 3' }} />
        <Each of={props.series()} key={(line) => line.model}>
          {(line, index) => (
            <Line
              data={trendRowsOf(line().days)}
              y="count"
              curve="natural"
              class={seriesStroke(index())}
              hoverDotClass={seriesHoverDot(index())}
            />
          )}
        </Each>
        <PlotAxis
          tickValues={ticks()}
          format={(index) => axisLabelOf(days()[index]?.date ?? '')}
          labelClass="pt-2 text-xs text-muted-foreground"
        />
      </Plot>
    </View>
  )
}

interface SpendRow {
  readonly ink: number
  readonly label: string
  readonly tokens: number
}

function spendOf(series: readonly ModelSeries[], index: number): readonly SpendRow[] {
  return series
    .map((line, at) => ({ ink: at % SERIES_INK_KEYS.length, label: line.label, tokens: line.days[index]?.count ?? 0 }))
    .filter((row) => row.tokens > 0)
}
