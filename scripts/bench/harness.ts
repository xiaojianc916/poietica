export interface BenchConfig {
  readonly quick: boolean
  readonly runs: number | undefined
}

export interface ScenarioTask {
  run(iteration: number): number | Promise<number>
  dispose?(): void | Promise<void>
}

export interface Scenario {
  readonly suite: string
  readonly id: string
  readonly title: string
  readonly workload: string
  readonly unit: string
  readonly iterations: number
  readonly warmup: number
  readonly samples: number
  create(): ScenarioTask | Promise<ScenarioTask>
}

export interface ScenarioStats {
  readonly minMs: number
  readonly medianMs: number
  readonly p95Ms: number
  readonly meanMs: number
}

export interface ScenarioResult {
  readonly suite: string
  readonly id: string
  readonly title: string
  readonly workload: string
  readonly unit: string
  readonly iterations: number
  readonly units: number
  readonly stats: ScenarioStats
  readonly samplesMs: readonly number[]
}

export function sampleCount(config: BenchConfig, base: number): number {
  if (config.runs !== undefined) return Math.max(1, config.runs)
  return config.quick ? Math.max(1, Math.min(2, base)) : base
}

function percentile(sorted: readonly number[], fraction: number): number {
  const position = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[position] ?? 0
}

function statsOf(samples: readonly number[]): ScenarioStats {
  const sorted = [...samples].sort((left, right) => left - right)
  const total = samples.reduce((sum, value) => sum + value, 0)
  return {
    minMs: sorted[0] ?? 0,
    medianMs: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    meanMs: samples.length === 0 ? 0 : total / samples.length,
  }
}

interface Execution {
  readonly msPerUnit: number
  readonly units: number
}

async function execute(scenario: Scenario, timed: boolean): Promise<Execution> {
  const task = await scenario.create()
  try {
    if (timed) Bun.gc(true)
    const started = performance.now()
    let units = 0
    for (let iteration = 0; iteration < scenario.iterations; iteration += 1) {
      const outcome = task.run(iteration)
      units += typeof outcome === 'number' ? outcome : await outcome
    }
    const elapsed = performance.now() - started
    if (!timed) return { msPerUnit: 0, units }
    if (units <= 0 || !Number.isFinite(elapsed)) {
      throw new Error(`场景 ${scenario.suite}/${scenario.id} 没有产生有效工作量：units=${units} elapsed=${elapsed}`)
    }
    return { msPerUnit: elapsed / units, units }
  } finally {
    await task.dispose?.()
  }
}

export async function runScenario(scenario: Scenario): Promise<ScenarioResult> {
  for (let warmup = 0; warmup < scenario.warmup; warmup += 1) await execute(scenario, false)
  const samplesMs: number[] = []
  let units = 0
  for (let sample = 0; sample < scenario.samples; sample += 1) {
    const outcome = await execute(scenario, true)
    samplesMs.push(outcome.msPerUnit)
    units = outcome.units
  }
  return {
    suite: scenario.suite,
    id: scenario.id,
    title: scenario.title,
    workload: scenario.workload,
    unit: scenario.unit,
    iterations: scenario.iterations,
    units,
    stats: statsOf(samplesMs),
    samplesMs,
  }
}
