import {
  color,
  Hint,
  hairline,
  Segmented,
  SettingsContent,
  SettingsGroup,
  SettingsPage,
} from '@poietica/design-system/nsh'
import { Canvas, type CanvasRenderingContext2D, colorScheme, type MouseEvent, signal, Text, View } from 'nsh'
import {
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

/*
 * 用量页（照 Electron 的 usage-settings / activity-heatmap / model-trend 与 settings.css）：
 * 概览六格 + Token 热力图（最近 26 周）+ 每日 Token 趋势折线。
 * 趋势图自己画（nsh 没有 svg）：网格与折线进 Canvas，图例、日期轴、悬停辅助线/圆点/气泡走原生视图。
 */

export interface UsagePageProps {
  readonly session: UsageSession
  /** 对话列表的 updatedAt（毫秒或 ISO 串）：概览的对话数/活跃天数/连续天数从它算。 */
  readonly threadTimes: () => readonly (string | number)[]
  /** provider/id → 模型显示名（折线图例与「最常用模型」用）。 */
  readonly modelNames: () => ModelNames
}

const SPANS: readonly { readonly value: '7' | '30'; readonly label: string }[] = [
  { value: '7', label: '最近 7 天' },
  { value: '30', label: '最近 30 天' },
]

const HEATMAP_WEEKS = 26
const HEAT_SWATCH = 10
const SERIES_INKS = ['#4099ff', '#46bf72', '#7b5ce5', '#ff5c5c', '#ff8a30', '#42c8c8'] as const

/* 折线坐标系与 model-trend.tsx 同值：viewBox 1000×240、上下各留 16，真实图高 180（按比例缩放）。 */
const HEIGHT_VB = 240
const PAD_Y_VB = 16
const INSET_SHARE = 0.025
const PLOT_HEIGHT = 180
const AXIS_LABELS = 14
const NO_MODEL_DAYS: readonly never[] = []

export function UsagePage(props: UsagePageProps) {
  const session = props.session
  const span = () => session.days()
  const windowDays = () => Number(span())
  const ledger = () => session.ledger()
  const modelDays = () => session.modelDays() ?? NO_MODEL_DAYS
  const series = () => labelModels(modelSeries(modelDays(), new Date(), windowDays()), props.modelNames())
  const overview = () => summarize(props.threadTimes(), new Date(), windowDays())
  const tokens = () => {
    const held = ledger()
    return held === undefined
      ? undefined
      : spread(held, new Date(), windowDays()).reduce((sum, day) => sum + day.count, 0)
  }
  const heatmap = () => spreadWeeks(ledger() ?? new Map(), new Date(), HEATMAP_WEEKS)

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
              value={String(span()) === '30' ? '30' : '7'}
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
          <View style={{ padding: 14, gap: 12 }}>
            {series().length === 0 ? (
              <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
                这一段还没有按模型的账。
              </Text>
            ) : (
              <ModelTrend series={series} />
            )}
          </View>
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
        borderColor: color('destructive'),
        borderRadius: 10,
      }}
    >
      <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: '550', color: color('destructive') }}>{props.text}</Text>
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
  const missing = props.value === undefined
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
            backgroundColor: color('settings-divider'),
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
            backgroundColor: color('settings-divider'),
          }}
        />
      )}
      <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>{props.label}</Text>
      <Text
        style={{
          fontSize: props.long ? 14 : 22,
          lineHeight: props.long ? 19.6 : 28.6,
          fontWeight: missing ? '400' : '550',
          fontVariant: ['tabular-nums'],
          numberOfLines: props.long ? 2 : 1,
          color: missing ? color('placeholder') : color('foreground'),
        }}
      >
        {props.value ?? '—'}
      </Text>
    </View>
  )
}

function Heatmap(props: { readonly days: () => readonly { readonly date: string; readonly count: number }[] }) {
  const busiest = () => busiestOf(props.days())
  return (
    <View testID="usage-heatmap" style={{ gap: 10 }}>
      <View
        style={{
          display: 'grid',
          gridAutoFlow: 'column',
          gridTemplateColumns: `repeat(${String(HEATMAP_WEEKS)}, minmax(0, 1fr))`,
          gridTemplateRows: 'repeat(7, auto)',
          gap: 3,
        }}
      >
        <Each of={props.days()} key={(day) => day.date}>
          {(day) => {
            const hint = () => tooltipOf(day())
            return (
              <View
                tooltip={hint() === undefined ? undefined : <Hint text={hint() ?? ''} />}
                style={heatCellStyle(levelOf(day().count, busiest()), undefined)}
              />
            )
          }}
        </Each>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 3 }}>
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>较少</Text>
        <Each of={HEAT_LEVELS} key="index">
          {(level) => <View style={heatCellStyle(level(), HEAT_SWATCH)} />}
        </Each>
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>较多</Text>
      </View>
    </View>
  )
}

function heatCellStyle(level: number, size: number | undefined) {
  const base = heatBase()
  const background =
    level === 0
      ? base
      : level === 1
        ? `color-mix(in oklch, ${color('info')} 30%, ${base})`
        : level === 2
          ? `color-mix(in oklch, ${color('info')} 55%, ${base})`
          : level === 3
            ? `color-mix(in oklch, ${color('info')} 78%, ${base})`
            : color('info')
  const style = { aspectRatio: 1, borderRadius: 2, backgroundColor: background }
  return size === undefined ? style : { ...style, width: size, height: size }
}

function heatBase(): string {
  return colorScheme() === 'dark' ? color('divider') : '#f5f5f5'
}

function tooltipOf(day: { readonly date: string; readonly count: number }): string | undefined {
  if (day.count <= 0) return undefined
  const date = dateOf(day.date)
  return `${String(date.getMonth() + 1)}月${String(date.getDate())}日：${formatTokens(day.count)} token`
}

interface TrendProps {
  /** 取值函数：折线/图例/日期轴都从这会一变就重算（nsh 组件只跑一次，值必须按需读）。 */
  readonly series: () => readonly ModelSeries[]
}

function ModelTrend(props: TrendProps) {
  const hovered = signal<number | null>(null)
  const boxWidth = signal(0)

  const days = () => props.series()[0]?.days ?? []
  const busiest = () => busiestOf(props.series().flatMap((line) => line.days))

  const track = (event: MouseEvent) => {
    const count = days().length
    const width = boxWidth()
    if (count === 0 || width <= 0) return
    const share = event.position.x / width
    const within = (share - INSET_SHARE) / (1 - INSET_SHARE * 2)
    const index = Math.round(within * (count - 1))
    hovered.set(Math.min(count - 1, Math.max(0, index)))
  }

  const spend = () => {
    const index = hovered()
    return index === null ? [] : spendOf(props.series(), index)
  }
  const anchor = () => {
    const index = hovered()
    const list = days()
    return index === null || list.length === 0 ? 0 : (xOf(index, list.length) / 1) * 100
  }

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
                  borderRadius: 3,
                  backgroundColor: SERIES_INKS[index() % SERIES_INKS.length] ?? SERIES_INKS[0],
                }}
              />
              <Text style={{ fontSize: 12, lineHeight: 18, color: color('foreground') }}>{line().label}</Text>
            </View>
          )}
        </Each>
      </View>

      <View
        testID="usage-trend-plot"
        style={{ position: 'relative', height: PLOT_HEIGHT }}
        onLayout={(event) => boxWidth.set(event.bounds.size.width)}
        onMouseMove={track}
        onMouseLeave={() => hovered.set(null)}
      >
        <Canvas
          accessibilityLabel="每日 Token 趋势图"
          role="image"
          style={{ width: '100%', height: PLOT_HEIGHT }}
          draw={(cx, size) => drawTrend(cx, size, props.series)}
        />

        <If when={hovered() !== null}>
          {() => (
            <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, pointerEvents: 'none' }}>
              <If when={spend().length > 0}>
                {() => (
                  <View
                    style={{
                      position: 'absolute',
                      top: 12,
                      bottom: 12,
                      left: `${String(anchor())}%` as `${number}%`,
                      width: hairline(),
                      borderWidth: 0,
                      borderLeftWidth: hairline(),
                      borderLeftColor: color('divider'),
                      borderStyle: 'dashed',
                      transform: 'translateX(-50%)',
                    }}
                  />
                )}
              </If>

              <Each of={props.series()} key={(line) => line.model}>
                {(line, index) => {
                  const point = yPointOf(line().days[hovered() ?? 0]?.count ?? 0, busiest())
                  return (
                    <View
                      style={{
                        position: 'absolute',
                        width: 9,
                        height: 9,
                        borderRadius: 999,
                        left: `${String(anchor())}%` as `${number}%`,
                        top: `${String((point / HEIGHT_VB) * 100)}%` as `${number}%`,
                        backgroundColor: SERIES_INKS[index() % SERIES_INKS.length] ?? SERIES_INKS[0],
                        transform: 'translate(-50%, -50%)',
                      }}
                    />
                  )
                }}
              </Each>

              <If when={spend().length > 0}>
                {() => {
                  const margin = Math.min(176, boxWidth() * 0.35)
                  const width = boxWidth()
                  const anchorPx = width * (anchor() / 100)
                  const clamped = Math.min(Math.max(anchorPx, margin), Math.max(margin, width - margin))
                  return (
                    <View
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: clamped,
                        transform: 'translateX(-50%)',
                        maxWidth: Math.min(352, width * 0.7),
                        gap: 4,
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        borderRadius: 6,
                        backgroundColor: color('tooltip-surface'),
                      }}
                    >
                      <Each of={spend()} key={(row) => row.label}>
                        {(row) => (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <View
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: 2,
                                backgroundColor: SERIES_INKS[row().ink % SERIES_INKS.length] ?? SERIES_INKS[0],
                              }}
                            />
                            <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('tooltip-ink') }}>
                              {row().label}
                            </Text>
                            <View style={{ flex: 1 }} />
                            <Text
                              style={{
                                fontSize: 12,
                                lineHeight: 17.4,
                                fontVariant: ['tabular-nums'],
                                numberOfLines: 1,
                                color: color('tooltip-ink'),
                              }}
                            >
                              {`${formatTokens(row().tokens)} token`}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  )
                }}
              </If>
            </View>
          )}
        </If>
      </View>

      <View style={{ position: 'relative', height: 16 }}>
        <Each of={days()} key={(day) => day.date}>
          {(day, index) => (
            <If when={labelledColumns(days().length).has(index())}>
              {() => (
                <Text
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: `${String(axisPercentOf(index(), days().length))}%` as `${number}%`,
                    width: 44,
                    marginLeft: -22,
                    textAlign: 'center',
                    fontSize: 11,
                    lineHeight: 16,
                    numberOfLines: 1,
                    color: color('muted-foreground'),
                  }}
                >
                  {axisLabelOf(day().date)}
                </Text>
              )}
            </If>
          )}
        </Each>
      </View>
    </View>
  )
}

/* 首点贴左界、末点贴右界，中间等分（与 model-trend.tsx 的 xOf 同一式子，这里返回 0..1 比例）。 */
function xRatioOf(index: number, count: number): number {
  const share = count <= 1 ? 0.5 : index / (count - 1)
  return INSET_SHARE + (1 - INSET_SHARE * 2) * share
}

function axisPercentOf(index: number, count: number): number {
  return xRatioOf(index, count) * 100
}

function xOf(index: number, count: number): number {
  return xRatioOf(index, count)
}

function ratioOf(count: number, busiest: number): number {
  return busiest <= 0 ? 0 : count / busiest
}

function yPointOf(count: number, busiest: number): number {
  return HEIGHT_VB - PAD_Y_VB - ratioOf(count, busiest) * (HEIGHT_VB - PAD_Y_VB * 2)
}

interface Spot {
  readonly x: number
  readonly y: number
}

function spotsOf(line: ModelSeries, busiest: number, width: number): readonly Spot[] {
  return line.days.map((day, index) => ({
    x: width * xRatioOf(index, line.days.length),
    y: (yPointOf(day.count, busiest) / HEIGHT_VB) * PLOT_HEIGHT,
  }))
}

/* 单调三次插值（Fritsch–Carlson）→ 三次贝塞尔路径，与 model-trend.tsx 同一段数学。 */
function segmentSlopes(spots: readonly Spot[]): readonly number[] {
  const deltas: number[] = []
  for (let index = 0; index < spots.length - 1; index += 1) {
    const left = spots[index] as Spot
    const right = spots[index + 1] as Spot
    deltas.push((right.y - left.y) / (right.x - left.x || 1))
  }
  return deltas
}

function monotoneSlopes(deltas: readonly number[]): readonly number[] {
  const slopes: number[] = [deltas[0] ?? 0]
  for (let index = 1; index < deltas.length; index += 1) {
    const previous = deltas[index - 1] ?? 0
    const next = deltas[index] ?? 0
    slopes.push(previous * next <= 0 ? 0 : (previous + next) / 2)
  }
  slopes.push(deltas.at(-1) ?? 0)
  for (let index = 0; index < deltas.length; index += 1) {
    const delta = deltas[index] ?? 0
    if (delta === 0) {
      slopes[index] = 0
      slopes[index + 1] = 0
      continue
    }
    const alpha = (slopes[index] ?? 0) / delta
    const beta = (slopes[index + 1] ?? 0) / delta
    const square = alpha * alpha + beta * beta
    if (square > 9) {
      const scale = 3 / Math.sqrt(square)
      slopes[index] = scale * alpha * delta
      slopes[index + 1] = scale * beta * delta
    }
  }
  return slopes
}

function strokeMonotonePath(cx: CanvasRenderingContext2D, spots: readonly Spot[]): void {
  const first = spots[0]
  if (first === undefined) return
  cx.moveTo(first.x, first.y)
  if (spots.length === 1) return
  const slopes = monotoneSlopes(segmentSlopes(spots))
  for (let index = 0; index < spots.length - 1; index += 1) {
    const left = spots[index] as Spot
    const right = spots[index + 1] as Spot
    const run = (right.x - left.x) / 3
    const out = (slopes[index] ?? 0) * run
    const into = (slopes[index + 1] ?? 0) * run
    cx.bezierCurveTo(left.x + run, left.y + out, right.x - run, right.y - into, right.x, right.y)
  }
}

function drawTrend(
  cx: CanvasRenderingContext2D,
  size: { readonly width: number; readonly height: number },
  series: () => readonly ModelSeries[],
): void {
  const lines = series()
  const busiest = busiestOf(lines.flatMap((line) => line.days))
  const grid = color('divider')
  cx.clearRect(0, 0, size.width, size.height)
  cx.strokeStyle = grid
  cx.lineWidth = 1
  cx.setLineDash([3, 3])
  for (let rung = 0; rung <= 4; rung += 1) {
    const y = (size.height * (HEIGHT_VB - PAD_Y_VB - (rung / 4) * (HEIGHT_VB - PAD_Y_VB * 2))) / HEIGHT_VB
    cx.beginPath()
    cx.moveTo(0, y)
    cx.lineTo(size.width, y)
    cx.stroke()
  }
  cx.setLineDash([])
  cx.lineWidth = 2
  cx.lineCap = 'round'
  cx.lineJoin = 'round'
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as ModelSeries
    const spots = spotsOf(line, busiest, size.width)
    if (spots.length === 0) continue
    cx.strokeStyle = SERIES_INKS[index % SERIES_INKS.length] ?? SERIES_INKS[0]
    cx.beginPath()
    strokeMonotonePath(cx, spots)
    cx.stroke()
  }
}

function labelledColumns(count: number): ReadonlySet<number> {
  if (count <= AXIS_LABELS) {
    return new Set(Array.from({ length: count }, (_, index) => index))
  }
  const every = count > 45 ? 7 : 5
  const kept = new Set<number>()
  for (let index = 0; index < count; index += 1) {
    if (index === 0 || index === count - 1 || index % every === 0) kept.add(index)
  }
  return kept
}

function axisLabelOf(key: string): string {
  const date = dateOf(key)
  return `${String(date.getMonth() + 1)}/${String(date.getDate())}`
}

function spendOf(
  series: readonly ModelSeries[],
  index: number,
): readonly { readonly ink: number; readonly label: string; readonly tokens: number }[] {
  return series
    .map((line, at) => ({ ink: at % SERIES_INKS.length, label: line.label, tokens: line.days[index]?.count ?? 0 }))
    .filter((row) => row.tokens > 0)
}

/* 供测试/外部判据复用：某一天是否真花过 token（空数组就是没有）。 */
export function trendSpendOf(series: readonly ModelSeries[], index: number) {
  return spendOf(series, index)
}
