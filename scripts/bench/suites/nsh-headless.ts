import { existsSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { BenchConfig } from '../harness'

const ROOT = path.resolve(import.meta.dir, '../../..')
const SHIM_PREFIX = '__poietica_bench_'
const TEST_SHIM = 'apps/desktop/__poietica_bench_client.test.tsx'
const OPEN_ORDER = ['home', 'sidebar', 'thread'] as const

interface MeasurementMeta {
  readonly title: string
  readonly workload: string
}

const MEASUREMENT_META: Readonly<Record<string, MeasurementMeta>> = {
  'home.mount': { title: '首页挂载', workload: 'Home 组件，1280×800' },
  'sidebar.mount': { title: '侧栏大列表挂载', workload: '8 工作区 × 1200 线程' },
  'sidebar.scroll': { title: '侧栏列表滚动', workload: '向下滚动 800 pt' },
  'sidebar.search': { title: '侧栏搜索过滤', workload: '粘贴“会话 1199”' },
  'thread.mount': { title: '长对话挂载', workload: '30 轮，每轮思考/工具/回复' },
  'thread.mountLong': { title: '超长对话挂载', workload: '120 轮，每轮思考/工具/回复' },
  'thread.scroll': { title: '长对话回滚', workload: '向上滚动 1600 pt' },
  'thread.stream': { title: '流式增量更新', workload: '4 次注入 × 40 条文本增量' },
}

const EXPECTED_MEASUREMENTS = [
  'home.mount',
  'sidebar.mount',
  'sidebar.scroll',
  'sidebar.search',
  'thread.mount',
  'thread.mountLong',
  'thread.scroll',
  'thread.stream',
] as const

const NOISY_COUNTERS = new Set(['commits', 'mountItems'])

export function uiCounterConsistent(key: string, previous: number, current: number): boolean {
  if (previous === current) return true
  if (!NOISY_COUNTERS.has(key)) return false
  const tolerance = Math.max(2, Math.ceil(Math.max(previous, current) * 0.05))
  return Math.abs(previous - current) <= tolerance
}

function counterViolations(previous: Record<string, number>, current: Record<string, number>): string[] {
  const keys = new Set([...Object.keys(previous), ...Object.keys(current)])
  return [...keys].filter((key) => !uiCounterConsistent(key, previous[key] ?? 0, current[key] ?? 0))
}

export interface UiHeadlessMeasurement {
  readonly id: string
  readonly title: string
  readonly workload: string
  readonly counters: Readonly<Record<string, number>>
}

export interface UiHeadlessFirstFrame {
  readonly evalMs: number
  readonly totalMs: number
}

export interface UiHeadlessReport {
  readonly runs: number
  readonly firstFrameMs: Readonly<Record<(typeof OPEN_ORDER)[number], UiHeadlessFirstFrame>>
  readonly traceCommits: {
    readonly count: number
    readonly medianMs: number
    readonly p95Ms: number
  }
  readonly measurements: readonly UiHeadlessMeasurement[]
}

interface SingleRun {
  readonly firstFrames: readonly { readonly evalMs: number; readonly totalMs: number }[]
  readonly measurements: ReadonlyMap<string, Readonly<Record<string, number>>>
  readonly commitTimesMs: readonly number[]
}

function nshPath(): string {
  const fromEnv = process.env.NSH_BIN
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  const local = process.env.LOCALAPPDATA
  if (local === undefined) throw new Error('找不到 LOCALAPPDATA，无法定位 nsh CLI；可设置 NSH_BIN')
  return path.join(local, 'nsh', 'nsh', 'bin', 'nsh.exe')
}

function writeShims(): void {
  const shims: readonly (readonly [string, string])[] = [
    ['apps/desktop/__poietica_bench_home.tsx', "import '../../scripts/bench/nsh/home-app.tsx'\n"],
    ['apps/desktop/__poietica_bench_sidebar.tsx', "import '../../scripts/bench/nsh/sidebar-app.tsx'\n"],
    ['apps/desktop/__poietica_bench_thread.tsx', "import '../../scripts/bench/nsh/thread-app.tsx'\n"],
    ['apps/desktop/__poietica_bench_long_thread.tsx', "import '../../scripts/bench/nsh/long-thread-app.tsx'\n"],
    [TEST_SHIM, "import '../../scripts/bench/nsh/client.bench.tsx'\n"],
  ]
  for (const [relative, content] of shims) writeFileSync(path.join(ROOT, relative), content, 'utf8')
}

function removeShims(): void {
  for (const name of ['home.tsx', 'sidebar.tsx', 'thread.tsx', 'long_thread.tsx', 'client.test.tsx']) {
    rmSync(path.join(ROOT, 'apps/desktop', `${SHIM_PREFIX}${name}`), {
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    })
  }
}

const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE, '')
}

function countersOfRecord(value: unknown): Record<string, number> {
  const counters: Record<string, number> = {}
  if (typeof value !== 'object' || value === null) return counters
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'number' && Number.isFinite(entry)) counters[key] = entry
  }
  return counters
}

function parseCaseLine(line: string): { readonly id: string; readonly counters: Record<string, number> } | undefined {
  const marker = line.indexOf('POIETICA_BENCH_CASE ')
  if (marker === -1) return undefined
  const parsed = JSON.parse(line.slice(marker + 'POIETICA_BENCH_CASE '.length)) as {
    id?: unknown
    counters?: unknown
  }
  if (typeof parsed.id !== 'string') return undefined
  return { id: parsed.id, counters: countersOfRecord(parsed.counters) }
}

function parseMeasurements(clean: string): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>()
  for (const line of clean.split(/\r?\n/)) {
    const entry = parseCaseLine(line)
    if (entry !== undefined) out.set(entry.id, entry.counters)
  }
  return out
}

function parseFirstFrames(clean: string): { evalMs: number; totalMs: number }[] {
  const frames: { evalMs: number; totalMs: number }[] = []
  const re = /perf first frame: eval ([\d.]+)µs, total ([\d.]+)µs/g
  for (let match = re.exec(clean); match !== null; match = re.exec(clean)) {
    frames.push({ evalMs: Number(match[1]) / 1000, totalMs: Number(match[2]) / 1000 })
  }
  return frames
}

function parseCommitTimes(clean: string): number[] {
  const times: number[] = []
  const re = /perf commit: \d+ ops, ([\d.]+)µs/g
  for (let match = re.exec(clean); match !== null; match = re.exec(clean)) {
    times.push(Number(match[1]) / 1000)
  }
  return times
}

function parseSingleRun(output: string): SingleRun {
  const clean = stripAnsi(output)
  if (/error \d+ test:|✗ /.test(clean)) {
    throw new Error(`nsh 无头基准测试失败：\n${clean.slice(-4000)}`)
  }
  const measurements = parseMeasurements(clean)
  for (const id of EXPECTED_MEASUREMENTS) {
    if (!measurements.has(id)) throw new Error(`nsh 无头基准测试缺少结果 ${id}：\n${clean.slice(-2000)}`)
  }
  const firstFrames = parseFirstFrames(clean)
  if (firstFrames.length < OPEN_ORDER.length) {
    throw new Error(`nsh 输出缺少首帧记录（期望 ${OPEN_ORDER.length} 条，实际 ${firstFrames.length} 条）`)
  }
  return { firstFrames, measurements, commitTimesMs: parseCommitTimes(clean) }
}

async function invokeNsh(): Promise<string> {
  const nsh = nshPath()
  if (!existsSync(nsh)) throw new Error(`找不到 nsh CLI：${nsh}`)
  const child = Bun.spawn([nsh, 'test', TEST_SHIM, '--trace'], {
    cwd: ROOT,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const timer = setTimeout(() => child.kill(), 180_000)
  try {
    const [stdout, stderr] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return `${stdout}\n${stderr}`
  } finally {
    clearTimeout(timer)
  }
}

function percentile(sorted: readonly number[], fraction: number): number {
  const position = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[position] ?? 0
}

function mergeRuns(runs: readonly SingleRun[]): UiHeadlessReport {
  const first = runs[0]
  if (first === undefined) throw new Error('没有 nsh 无头基准运行结果')
  const firstFrameMs = {} as Record<(typeof OPEN_ORDER)[number], UiHeadlessFirstFrame>
  OPEN_ORDER.forEach((name, index) => {
    const values = runs.map((run) => run.firstFrames[index]).filter((value) => value !== undefined)
    const evalMs = Math.min(...values.map((value) => value.evalMs))
    const totalMs = Math.min(...values.map((value) => value.totalMs))
    firstFrameMs[name] = { evalMs, totalMs }
  })
  const measurements: UiHeadlessMeasurement[] = []
  for (const id of EXPECTED_MEASUREMENTS) {
    const counters: Record<string, number> = {}
    for (const run of runs) {
      const current = run.measurements.get(id) ?? {}
      const previous = first.measurements.get(id) ?? {}
      const violations = counterViolations(previous, current)
      if (violations.length > 0) {
        throw new Error(
          `无头工作计数在多次运行间不一致：${id} ${JSON.stringify(previous)} vs ${JSON.stringify(current)}`,
        )
      }
      for (const [key, value] of Object.entries(current)) {
        counters[key] = Math.max(counters[key] ?? 0, value)
      }
    }
    const meta = MEASUREMENT_META[id]
    if (meta === undefined) throw new Error(`缺少测量项元数据 ${id}`)
    measurements.push({ id, title: meta.title, workload: meta.workload, counters })
  }
  const commitTimes = runs.flatMap((run) => [...run.commitTimesMs]).sort((a, b) => a - b)
  return {
    runs: runs.length,
    firstFrameMs,
    traceCommits: {
      count: commitTimes.length,
      medianMs: percentile(commitTimes, 0.5),
      p95Ms: percentile(commitTimes, 0.95),
    },
    measurements,
  }
}

export async function runNshHeadless(config: BenchConfig): Promise<UiHeadlessReport> {
  const samples = config.runs ?? (config.quick ? 1 : 2)
  writeShims()
  try {
    const runs: SingleRun[] = []
    for (let run = 0; run < Math.max(1, samples); run += 1) {
      runs.push(parseSingleRun(await invokeNsh()))
    }
    return mergeRuns(runs)
  } finally {
    removeShims()
  }
}
