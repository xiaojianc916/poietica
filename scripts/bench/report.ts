import type { ScenarioResult } from './harness'
import { type UiHeadlessReport, uiCounterConsistent } from './suites/nsh-headless'

export interface BenchEnvironment {
  readonly generatedAt: string
  readonly platform: string
  readonly arch: string
  readonly osRelease: string
  readonly cpu: string
  readonly cpuCores: number
  readonly memoryGiB: number
  readonly bunVersion: string
  readonly nshVersion: string | null
  readonly gitCommit: string | null
  readonly gitBranch: string | null
}

export interface BenchFile {
  readonly schemaVersion: 1
  readonly environment: BenchEnvironment
  readonly config: { readonly quick: boolean; readonly runs: number | null }
  readonly results: readonly ScenarioResult[]
  readonly ui: UiHeadlessReport | null
}

export function keyOf(result: Pick<ScenarioResult, 'suite' | 'id'>): string {
  return `${result.suite}/${result.id}`
}

function trimNumber(value: number, digits: number): string {
  return value.toFixed(digits).replace(/\.?0+$/, '')
}

function formatMs(ms: number): string {
  if (ms >= 1000) return `${trimNumber(ms / 1000, 2)} s`
  if (ms >= 100) return `${trimNumber(ms, 1)} ms`
  if (ms >= 1) return `${trimNumber(ms, 3)} ms`
  if (ms >= 0.01) return `${trimNumber(ms, 4)} ms`
  return `${trimNumber(ms, 5)} ms`
}

function formatRate(perMs: number): string {
  const perSecond = 1000 / perMs
  if (perSecond >= 1_000_000) return `${trimNumber(perSecond / 1_000_000, 2)}M`
  if (perSecond >= 1000) return `${trimNumber(perSecond / 1000, 2)}k`
  return trimNumber(perSecond, 1)
}

function deltaOf(result: ScenarioResult, baseline: ScenarioResult | undefined): string {
  if (baseline === undefined) return '—'
  const ratio = result.stats.medianMs / baseline.stats.medianMs
  const percent = (ratio - 1) * 100
  const sign = percent > 0 ? '+' : ''
  return `${ratio.toFixed(2)}× (${sign}${percent.toFixed(1)}%)`
}

interface Row {
  readonly suite: string
  readonly scenario: string
  readonly workload: string
  readonly median: string
  readonly min: string
  readonly p95: string
  readonly rate: string
  readonly delta: string
}

function widthOf(text: string): number {
  let width = 0
  for (const char of text) width += char.charCodeAt(0) > 0xff ? 2 : 1
  return width
}

function pad(text: string, width: number): string {
  return `${text}${' '.repeat(Math.max(0, width - widthOf(text)))}`
}

function tableOf(rows: readonly Row[]): string {
  const headers: Row = {
    suite: '套件',
    scenario: '场景',
    workload: '负载',
    median: '中位',
    min: '最小',
    p95: 'p95',
    rate: '速率/秒',
    delta: '对比基线',
  }
  const all = [headers, ...rows]
  const widths = {
    suite: Math.max(...all.map((row) => widthOf(row.suite))),
    scenario: Math.max(...all.map((row) => widthOf(row.scenario))),
    workload: Math.max(...all.map((row) => widthOf(row.workload))),
    median: Math.max(...all.map((row) => widthOf(row.median))),
    min: Math.max(...all.map((row) => widthOf(row.min))),
    p95: Math.max(...all.map((row) => widthOf(row.p95))),
    rate: Math.max(...all.map((row) => widthOf(row.rate))),
  }
  const line = (row: Row): string =>
    [
      pad(row.suite, widths.suite),
      pad(row.scenario, widths.scenario),
      pad(row.workload, widths.workload),
      pad(row.median, widths.median),
      pad(row.min, widths.min),
      pad(row.p95, widths.p95),
      pad(row.rate, widths.rate),
      row.delta,
    ].join('  ')
  const rule = `${'-'.repeat(widths.suite)}  ${'-'.repeat(widths.scenario)}  ${'-'.repeat(widths.workload)}  ${'-'.repeat(widths.median)}  ${'-'.repeat(widths.min)}  ${'-'.repeat(widths.p95)}  ${'-'.repeat(widths.rate)}`
  return [line(headers), rule, ...rows.map(line)].join('\n')
}

function rowOf(result: ScenarioResult, baseline: ScenarioResult | undefined): Row {
  return {
    suite: result.suite,
    scenario: result.id,
    workload: result.workload,
    median: `${formatMs(result.stats.medianMs)}/${result.unit}`,
    min: formatMs(result.stats.minMs),
    p95: formatMs(result.stats.p95Ms),
    rate: `${formatRate(result.stats.medianMs)} ${result.unit}`,
    delta: deltaOf(result, baseline),
  }
}

function uiBaselineLine(ui: UiHeadlessReport, baseline: UiHeadlessReport): string {
  const differences: string[] = []
  for (const measurement of ui.measurements) {
    const previous = baseline.measurements.find((entry) => entry.id === measurement.id)
    if (previous === undefined) {
      differences.push(`${measurement.id} 新增`)
      continue
    }
    const changed = Object.keys(measurement.counters).filter(
      (key) => !uiCounterConsistent(key, previous.counters[key] ?? 0, measurement.counters[key] ?? 0),
    )
    if (changed.length > 0) {
      differences.push(
        `${measurement.id}: ${changed
          .map((key) => `${key} ${String(previous.counters[key] ?? 0)}→${String(measurement.counters[key] ?? 0)}`)
          .join(', ')}`,
      )
    }
  }
  return differences.length === 0
    ? '对比基线 UI 计数：在允许波动内一致'
    : `对比基线 UI 计数差异（${differences.length} 项）：${differences.join('；')}`
}

function uiRowsOf(ui: UiHeadlessReport, baselineUi: UiHeadlessReport | null): string[] {
  const headers = ['测量', '负载', 'ops', 'commits', 'mountItems', 'layouts', 'textMeasures']
  const rows = ui.measurements.map((measurement) => [
    measurement.title,
    measurement.workload,
    String(measurement.counters.ops ?? 0),
    String(measurement.counters.commits ?? 0),
    String(measurement.counters.mountItems ?? 0),
    String(measurement.counters.layouts ?? 0),
    String(measurement.counters.textMeasures ?? 0),
  ])
  const widths = headers.map((header, column) =>
    Math.max(widthOf(header), ...rows.map((row) => widthOf(row[column] ?? ''))),
  )
  const line = (row: readonly string[]): string => row.map((cell, column) => pad(cell, widths[column] ?? 0)).join('  ')
  const rule = widths.map((width) => '-'.repeat(width)).join('  ')
  const first = (name: keyof UiHeadlessReport['firstFrameMs']): string => {
    const frame = ui.firstFrameMs[name]
    return `${formatMs(frame.evalMs)} / ${formatMs(frame.totalMs)}`
  }
  return [
    `客户端无头基准（nsh test --trace，${ui.runs} 次运行，reducedMotion）`,
    `首帧（eval / total）：首页 ${first('home')} · 侧栏 ${first('sidebar')} · 对话 ${first('thread')}`,
    `trace commit（全量）：${ui.traceCommits.count} 次，中位 ${formatMs(ui.traceCommits.medianMs)}，p95 ${formatMs(ui.traceCommits.p95Ms)}`,
    '',
    line(headers),
    rule,
    ...rows.map(line),
    ...(baselineUi === null ? [] : ['', uiBaselineLine(ui, baselineUi)]),
  ]
}

export function renderReport(
  environment: BenchEnvironment,
  config: { readonly quick: boolean; readonly runs: number | null },
  results: readonly ScenarioResult[],
  baselines: readonly ScenarioResult[] | undefined,
  ui: UiHeadlessReport | null,
  baselineUi: UiHeadlessReport | null,
): string {
  const byKey = new Map((baselines ?? []).map((result) => [keyOf(result), result]))
  const rows = results.map((result) => rowOf(result, byKey.get(keyOf(result))))
  const lines = [
    `Poietica 基准测试  ${environment.generatedAt}`,
    `环境：${environment.platform}/${environment.arch} · ${environment.cpu}（${environment.cpuCores} 核）· ${trimNumber(environment.memoryGiB, 1)} GiB · Bun ${environment.bunVersion} · nsh ${environment.nshVersion ?? '未知'} · git ${environment.gitCommit ?? '未知'}${environment.gitBranch === null ? '' : `@${environment.gitBranch}`}`,
    `模式：${config.quick ? '快速' : '完整'}${config.runs === null ? '' : ` · 采样次数覆盖 ${config.runs}`}`,
  ]
  if (rows.length > 0) {
    lines.push('', tableOf(rows))
    const regressions = results.filter((result) => {
      const baseline = byKey.get(keyOf(result))
      if (baseline === undefined) return false
      return result.stats.medianMs > baseline.stats.medianMs * 1.05
    })
    if (baselines !== undefined) {
      lines.push('', `对比基线：${results.length} 项中 ${regressions.length} 项中位耗时上升超过 5%`)
    }
  }
  if (ui !== null) lines.push('', ...uiRowsOf(ui, baselineUi))
  return `${lines.join('\n')}\n`
}
