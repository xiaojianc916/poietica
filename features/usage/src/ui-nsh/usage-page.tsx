import { color, Segmented, SettingsContent, SettingsGroup, SettingsPage } from '@poietica/design-system/nsh'
import { colorScheme, Text, View } from 'nsh'
import type { UsageSession } from './usage-session'

/*
 * 用量页（照 Electron 的 usage-settings）：
 * 概览六格（Token/对话数/消息数量/活跃天数/连续天数/最常用模型）+ Token 热力图（最近 26 周）+ 每日 Token 趋势。
 * 热力图一格一天、一列一周（周一在上）；趋势图这里用按模型的堆叠柱，原版是折线（见 refactor-log 偏差）。
 */

export interface UsagePageProps {
  readonly session: UsageSession
  readonly threadTimes: readonly number[]
}

const SPANS = [
  { value: '7', label: '最近 7 天' },
  { value: '30', label: '最近 30 天' },
] as const

const HEATMAP_WEEKS = 26
const SERIES = ['#4099ff', '#46bf72', '#7b5ce5', '#ff5c5c', '#ff8a30', '#42c8c8'] as const

export function UsagePage(props: UsagePageProps) {
  const session = props.session
  const span = () => session.days()
  const tokenOf = () => new Map(session.tokens().map((day) => [day.day, day.tokens]))
  const ledgerOf = () => new Map(session.ledger().map((day) => [day.day, day.tokens]))
  const modelTotals = () => {
    const totals = new Map<string, number>()
    for (const row of session.models()) totals.set(row.model, (totals.get(row.model) ?? 0) + row.tokens)
    return [...totals.entries()].sort((left, right) => right[1] - left[1])
  }
  const totalTokens = () => session.tokens().reduce((sum, day) => sum + day.tokens, 0)
  const totalMessages = () => session.messages().reduce((sum, day) => sum + day.count, 0)
  const rangeDays = () => lastDays(span())
  const activeDays = () => rangeDays().filter((day) => (tokenOf().get(day) ?? 0) > 0).length
  const threadCount = () => {
    const days = new Set(rangeDays())
    const seen = new Set<string>()
    for (const at of props.threadTimes) {
      const day = dayKeyOf(new Date(at))
      if (days.has(day)) seen.add(String(at))
    }
    return seen.size
  }
  const streak = () => {
    let count = 0
    for (const day of [...rangeDays()].reverse()) {
      if ((tokenOf().get(day) ?? 0) <= 0) break
      count += 1
    }
    return count
  }
  const busiest = () => modelTotals()[0]?.[0]

  return (
    <SettingsContent testID="usage-page" title="用量">
      <SettingsPage>
        {session.error() === null ? null : (
          <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('destructive') }}>{session.error()}</Text>
        )}

        <SettingsGroup
          title="概览"
          headerAction={
            <Segmented
              testID="usage-window"
              value={String(span())}
              options={SPANS}
              onChange={(value) => void session.setDays(Number(value))}
            />
          }
        >
          <View style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            <Each
              of={metricsOf({
                tokens: totalTokens(),
                threads: threadCount(),
                messages: totalMessages(),
                activeDays: activeDays(),
                streak: streak(),
                busiest: busiest(),
              })}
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
          <View style={{ padding: 14, gap: 10 }}>
            <Heatmap ledger={ledgerOf()} today={new Date()} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 3 }}>
              <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>较少</Text>
              <Each of={[0, 1, 2, 3, 4]} key="index">
                {(level) => <View style={heatCellStyle(level(), 10)} />}
              </Each>
              <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>较多</Text>
            </View>
          </View>
        </SettingsGroup>

        <SettingsGroup title="每日 Token 趋势图">
          <View style={{ padding: 14, gap: 12 }}>
            {modelTotals().length === 0 ? (
              <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('muted-foreground') }}>
                这一段还没有按模型的账。
              </Text>
            ) : (
              <TrendChart
                days={lastDays(span())}
                models={modelTotals()}
                rows={session.models()}
                colorOf={(model) =>
                  SERIES[
                    Math.max(
                      0,
                      modelTotals().findIndex((entry) => entry[0] === model),
                    ) % SERIES.length
                  ] ?? '#4099ff'
                }
              />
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

function metricsOf(values: {
  tokens: number
  threads: number
  messages: number
  activeDays: number
  streak: number
  busiest: string | undefined
}): readonly Metric[] {
  return [
    { label: 'Token 用量', value: formatTokens(values.tokens) },
    { label: '对话数', value: String(values.threads) },
    { label: '消息数量', value: String(values.messages) },
    { label: '活跃天数', value: String(values.activeDays) },
    { label: '连续天数', value: String(values.streak) },
    { label: '最常用模型', value: values.busiest, long: true },
  ]
}

function MetricCell(props: { label: string; value: string | undefined; long: boolean; column: number; row: number }) {
  return (
    <View style={{ position: 'relative', gap: 4, paddingVertical: 12, paddingHorizontal: 14 }}>
      {props.column === 0 ? null : (
        <View
          style={{
            position: 'absolute',
            top: 14,
            bottom: 14,
            left: 0,
            width: 1,
            backgroundColor: color('card-divider'),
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
            height: 1,
            backgroundColor: color('card-divider'),
          }}
        />
      )}
      <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>{props.label}</Text>
      <Text
        style={{
          fontSize: props.long ? 14 : 22,
          lineHeight: props.long ? 19.6 : 28.6,
          fontWeight: props.long ? '400' : '550',
          numberOfLines: props.long ? 2 : 1,
          color: props.value === undefined ? color('placeholder') : color('foreground'),
        }}
      >
        {props.value ?? '—'}
      </Text>
    </View>
  )
}

function Heatmap(props: { ledger: ReadonlyMap<string, number>; today: Date }) {
  const cells = spreadWeeks(props.ledger, props.today, HEATMAP_WEEKS)
  let busiest = 0
  for (const cell of cells) busiest = Math.max(busiest, cell.tokens)
  return (
    <View
      testID="usage-heatmap"
      style={{
        display: 'grid',
        gridAutoFlow: 'column',
        gridTemplateColumns: `repeat(${String(HEATMAP_WEEKS)}, minmax(0, 1fr))`,
        gridTemplateRows: 'repeat(7, auto)',
        gap: 3,
      }}
    >
      <Each of={cells} key={(cell) => cell.day}>
        {(cell) => <View style={heatCellStyle(levelOf(cell().tokens, busiest), undefined)} />}
      </Each>
    </View>
  )
}

function TrendChart(props: {
  days: readonly string[]
  models: readonly (readonly [string, number])[]
  rows: readonly { readonly day: string; readonly model: string; readonly tokens: number }[]
  colorOf: (model: string) => string
}) {
  const top = props.models.slice(0, 6)
  const byDay = new Map<string, number>()
  for (const row of props.rows) byDay.set(row.day, (byDay.get(row.day) ?? 0) + row.tokens)
  let max = 0
  for (const day of props.days) max = Math.max(max, byDay.get(day) ?? 0)
  return (
    <>
      <View style={{ height: 180, flexDirection: 'row', alignItems: 'flex-end', gap: 2 }}>
        <Each of={props.days} key="index">
          {(day) => {
            const total = byDay.get(day()) ?? 0
            const height = max <= 0 || total <= 0 ? 1 : Math.max(1, Math.round((total / max) * 180))
            return (
              <View style={{ flex: 1, height, flexDirection: 'column', justifyContent: 'flex-end' }}>
                <Each of={[...top].reverse()} key={(entry) => entry[0]}>
                  {(entry) => {
                    const tokens = props.rows.find((row) => row.day === day() && row.model === entry()[0])?.tokens ?? 0
                    if (tokens <= 0 || total <= 0) return null
                    return (
                      <View
                        style={{
                          height: Math.max(1, Math.round((tokens / total) * height)),
                          backgroundColor: props.colorOf(entry()[0]),
                        }}
                      />
                    )
                  }}
                </Each>
              </View>
            )
          }}
        </Each>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Each of={top} key={(entry) => entry[0]}>
          {(entry) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: props.colorOf(entry()[0]) }} />
              <Text style={{ fontSize: 12, lineHeight: 17.4, color: color('foreground') }}>{entry()[0]}</Text>
            </View>
          )}
        </Each>
      </View>
    </>
  )
}

function heatCellStyle(level: number, size: number | undefined) {
  const base = {
    aspectRatio: 1,
    borderRadius: 2,
    backgroundColor: colorScheme() === 'dark' ? color('border') : '#f5f5f5',
  }
  const style = size === undefined ? base : { ...base, width: size }
  if (level === 0) return style
  return {
    ...style,
    backgroundColor: color('info'),
    opacity: level === 1 ? 0.3 : level === 2 ? 0.55 : level === 3 ? 0.78 : 1,
  }
}

function levelOf(tokens: number, busiest: number): number {
  if (tokens <= 0 || busiest <= 0) return 0
  const ratio = tokens / busiest
  if (ratio <= 0.25) return 1
  if (ratio <= 0.5) return 2
  if (ratio <= 0.75) return 3
  return 4
}

function spreadWeeks(
  ledger: ReadonlyMap<string, number>,
  today: Date,
  weeks: number,
): readonly { day: string; tokens: number }[] {
  const monday = new Date(today)
  const weekday = (monday.getDay() + 6) % 7
  monday.setDate(monday.getDate() - weekday)
  const start = new Date(monday)
  start.setDate(start.getDate() - (weeks - 1) * 7)
  const cells: { day: string; tokens: number }[] = []
  for (let index = 0; index < weeks * 7; index += 1) {
    const date = new Date(start)
    date.setDate(date.getDate() + index)
    const day = dayKeyOf(date)
    cells.push({ day, tokens: ledger.get(day) ?? 0 })
  }
  return cells
}

function lastDays(count: number): readonly string[] {
  const days: string[] = []
  const today = new Date()
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(today)
    date.setDate(date.getDate() - index)
    days.push(dayKeyOf(date))
  }
  return days
}

function dayKeyOf(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${String(date.getFullYear())}-${month}-${day}`
}

function formatTokens(tokens: number): string {
  return tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens)
}
