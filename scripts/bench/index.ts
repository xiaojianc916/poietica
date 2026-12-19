import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { cpus, release, totalmem } from 'node:os'
import path from 'node:path'
import { type BenchConfig, runScenario, type Scenario, type ScenarioResult } from './harness'
import { type BenchEnvironment, type BenchFile, keyOf, renderReport } from './report'
import { coreProcessScenarios } from './suites/core-process'
import { diffScenarios } from './suites/diff'
import { journalScenarios } from './suites/journal'
import { runNshHeadless, type UiHeadlessReport } from './suites/nsh-headless'
import { rpcWireScenarios } from './suites/rpc-wire'
import { streamTimelineScenarios } from './suites/stream-timeline'

const ROOT = path.resolve(import.meta.dir, '../..')
const SUITE_ORDER = ['rpc', 'stream', 'journal', 'diff', 'process', 'nsh'] as const
type SuiteId = (typeof SUITE_ORDER)[number]

const SUITES: Readonly<Record<Exclude<SuiteId, 'nsh'>, (config: BenchConfig) => Scenario[]>> = {
  rpc: rpcWireScenarios,
  stream: streamTimelineScenarios,
  journal: journalScenarios,
  diff: diffScenarios,
  process: coreProcessScenarios,
}

interface CliOptions {
  readonly quick: boolean
  readonly runs: number | undefined
  readonly suites: readonly SuiteId[]
  readonly json: string | undefined
  readonly compare: string | undefined
  readonly maxRegression: number | undefined
}

function parseSuites(value: string): SuiteId[] {
  const selected: SuiteId[] = []
  for (const raw of value.split(',')) {
    const name = raw.trim()
    if (name === '') continue
    if (!SUITE_ORDER.includes(name as SuiteId)) {
      throw new Error(`未知套件 ${name}；可选：${SUITE_ORDER.join(', ')}`)
    }
    if (!selected.includes(name as SuiteId)) selected.push(name as SuiteId)
  }
  return selected
}

function parsePositiveNumber(value: string | undefined, flag: string): number {
  if (value === undefined) throw new Error(`${flag} 需要一个数字`)
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`${flag} 需要正数，收到 ${value}`)
  return parsed
}

interface CliState {
  quick: boolean
  runs: number | undefined
  only: SuiteId[] | undefined
  json: string | undefined
  compare: string | undefined
  maxRegression: number | undefined
}

function requiredArgument(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1]
  if (value === undefined) throw new Error(`${flag} 需要参数`)
  return value
}

function nextIndexFor(state: CliState, argv: readonly string[], index: number): number {
  const arg = argv[index] ?? ''
  switch (arg) {
    case '--quick':
      state.quick = true
      return index
    case '--only':
      state.only = parseSuites(requiredArgument(argv, index, arg))
      return index + 1
    case '--runs':
      state.runs = Math.max(1, Math.round(parsePositiveNumber(requiredArgument(argv, index, arg), arg)))
      return index + 1
    case '--json':
      state.json = requiredArgument(argv, index, arg)
      return index + 1
    case '--compare':
      state.compare = requiredArgument(argv, index, arg)
      return index + 1
    case '--max-regression':
      state.maxRegression = parsePositiveNumber(requiredArgument(argv, index, arg), arg)
      return index + 1
    case '--help':
    case '-h':
      printHelp()
      process.exit(0)
      return index
    default:
      throw new Error(`未知参数 ${arg}`)
  }
}

function parseArgs(argv: readonly string[]): CliOptions {
  const state: CliState = {
    quick: false,
    runs: undefined,
    only: undefined,
    json: undefined,
    compare: undefined,
    maxRegression: undefined,
  }
  for (let index = 0; index < argv.length; index += 1) index = nextIndexFor(state, argv, index)
  if (state.maxRegression !== undefined && state.compare === undefined) {
    throw new Error('--max-regression 需要与 --compare 一起使用')
  }
  return {
    quick: state.quick,
    runs: state.runs,
    suites: state.only ?? [...SUITE_ORDER],
    json: state.json,
    compare: state.compare,
    maxRegression: state.maxRegression,
  }
}

function printHelp(): void {
  process.stdout.write(
    [
      '用法：bun run bench -- [选项]',
      '',
      '选项：',
      '  --quick                  缩小负载并减少采样次数',
      '  --only <套件,…>         只运行指定套件（rpc/stream/journal/diff/process/nsh）',
      '  --runs <n>               覆盖采样次数',
      '  --json <文件>            写出机器可读结果',
      '  --compare <基线文件>     与之前 --json 结果对比中位耗时',
      '  --max-regression <百分比> 配合 --compare，超过则退出码 1',
      '  -h, --help               打印帮助',
      '',
    ].join('\n'),
  )
}

function commandOutput(command: readonly string[], args: readonly string[]): string | null {
  const result = spawnSync(command[0] ?? '', args, { cwd: ROOT, encoding: 'utf8', timeout: 5_000 })
  if (result.status !== 0) return null
  const text = result.stdout.trim()
  return text === '' ? null : text
}

function nshVersionOf(): string | null {
  const nsh = process.env.NSH_BIN ?? path.join(process.env.LOCALAPPDATA ?? '', 'nsh', 'nsh', 'bin', 'nsh.exe')
  const raw = commandOutput([nsh], ['--version'])
  return raw === null ? null : (raw.split(/\r?\n/)[0] ?? null)
}

function environmentOf(): BenchEnvironment {
  const cpu = cpus()[0]?.model ?? '未知 CPU'
  const nsh = nshVersionOf()
  return {
    generatedAt: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    osRelease: release(),
    cpu,
    cpuCores: cpus().length,
    memoryGiB: totalmem() / 1024 ** 3,
    bunVersion: Bun.version,
    nshVersion: nsh,
    gitCommit: commandOutput(['git'], ['rev-parse', '--short', 'HEAD']),
    gitBranch: commandOutput(['git'], ['rev-parse', '--abbrev-ref', 'HEAD']),
  }
}

function readBaseline(file: string): BenchFile {
  const parsed: unknown = JSON.parse(readFileSync(path.resolve(ROOT, file), 'utf8'))
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`基线文件格式无效：${file}`)
  const record = parsed as Partial<BenchFile>
  if (record.schemaVersion !== 1 || !Array.isArray(record.results)) {
    throw new Error(`基线文件不是 schemaVersion=1 的基准结果：${file}`)
  }
  return record as BenchFile
}

interface ExecutionOutcome {
  readonly results: BenchFile['results']
  readonly ui: UiHeadlessReport | null
}

async function executeSuites(options: CliOptions): Promise<ExecutionOutcome> {
  const config: BenchConfig = { quick: options.quick, runs: options.runs }
  const results: ScenarioResult[] = []
  let ui: UiHeadlessReport | null = null
  for (const suite of options.suites) {
    process.stderr.write(`[bench] 运行 ${suite}…\n`)
    if (suite === 'nsh') {
      ui = await runNshHeadless(config)
      continue
    }
    const scenarios = SUITES[suite](config)
    for (const scenario of scenarios) results.push(await runScenario(scenario))
  }
  return { results, ui }
}

function regressionKeys(results: BenchFile['results'], baseline: BenchFile, maxRegression: number): string[] {
  const base = new Map(baseline.results.map((result) => [keyOf(result), result]))
  const threshold = 1 + maxRegression / 100
  const keys: string[] = []
  for (const result of results) {
    const previous = base.get(keyOf(result))
    if (previous === undefined) continue
    if (result.stats.medianMs > previous.stats.medianMs * threshold) {
      keys.push(`${keyOf(result)}：${previous.stats.medianMs.toFixed(3)} → ${result.stats.medianMs.toFixed(3)} ms`)
    }
  }
  return keys
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const baseline = options.compare === undefined ? undefined : readBaseline(options.compare)
  const environment = environmentOf()
  const outcome = await executeSuites(options)
  const file: BenchFile = {
    schemaVersion: 1,
    environment,
    config: { quick: options.quick, runs: options.runs ?? null },
    results: outcome.results,
    ui: outcome.ui,
  }
  process.stdout.write(
    renderReport(environment, file.config, file.results, baseline?.results, file.ui, baseline?.ui ?? null),
  )
  if (options.json !== undefined) {
    const target = path.resolve(ROOT, options.json)
    mkdirSync(path.dirname(target), { recursive: true })
    await Bun.write(target, `${JSON.stringify(file, null, 2)}\n`)
    process.stderr.write(`[bench] 结果已写入 ${target}\n`)
  }
  if (options.maxRegression !== undefined && baseline !== undefined) {
    const regressions = regressionKeys(file.results, baseline, options.maxRegression)
    if (regressions.length > 0) {
      process.stderr.write(
        `[bench] 超过 ${options.maxRegression}% 回归：\n${regressions.map((line) => `  ${line}`).join('\n')}\n`,
      )
      process.exit(1)
    }
  }
}

try {
  await main()
} catch (error) {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  process.exit(1)
}
