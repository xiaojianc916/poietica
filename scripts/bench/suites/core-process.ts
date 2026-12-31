import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createJournalRepository } from '@poietica/feature-journal/core'
import { createThreadsRepository } from '@poietica/feature-threads/core'
import { noopLogger } from '@poietica/foundation'
import { jsonValue, RpcPeer, type Transport } from '@poietica/rpc'
import { createChildProcessTransport } from '@poietica/rpc/stdio'
import { ARP_VERSION } from '@poietica/runtime/contract'
import { buildCoreLaunch, type CoreLaunch, type DataLayout, dataLayout } from '@poietica/runtime/layout'
import type { CommittedAgentEvent } from '@poietica/runtime/model'
import { openDatabase } from '@poietica/storage/sqlite'
import type { BenchConfig, Scenario } from '../harness'

const ROOT = path.resolve(import.meta.dir, '../../..')
const CORE_EXE = process.env.POIETICA_BENCH_CORE_EXE ?? path.join(ROOT, 'apps/core/dist/poietica.exe')

const DEFAULT_PREFS = {
  theme: 'system',
  language: 'zh-CN',
  logLevel: 'info',
  general: { sendWithModifier: false, confirmBeforeDelete: true, notifyOnCompletion: true },
  appearance: { density: 'comfortable', reduceMotion: false, messageTimestamps: false },
  modelPicker: { hiddenModels: [], providerOrder: [] },
  updates: { autoCheck: true },
}

interface ProcessFixture {
  readonly home: string
  readonly dataRoot: string
  readonly layout: DataLayout
  readonly launch: CoreLaunch
  readonly workspaceDir: string
  dispose(): void
}

interface CoreProcess {
  whenReady(timeoutMs?: number): Promise<Record<string, unknown>>
  request<T>(method: string, params: unknown, timeoutMs?: number): Promise<T>
  stop(): Promise<void>
}

interface RuntimeProcess {
  hello(): Promise<Record<string, unknown>>
  request<T>(method: string, params: unknown, timeoutMs?: number): Promise<T>
  stop(): Promise<void>
}

function requireExecutable(file: string, what: string): void {
  if (!existsSync(file)) {
    throw new Error(`缺少 ${what}：${file}；先运行 bun run core:build`)
  }
}

function prepareFixture(): ProcessFixture {
  const home = mkdtempSync(path.join(tmpdir(), 'poietica-bench-process-'))
  const dataRoot = path.join(home, 'AppData', 'Roaming', 'Poietica')
  const layout = dataLayout(dataRoot)
  const launch = buildCoreLaunch({
    coreExe: CORE_EXE,
    dataRoot,
    homeDir: home,
    logLevel: 'error',
    strict: true,
    baseEnv: { ...process.env, USERPROFILE: home, HOME: home },
  })
  for (const dir of launch.mustExistDirs) mkdirSync(dir, { recursive: true })
  const workspaceDir = path.join(home, 'workspace')
  mkdirSync(workspaceDir, { recursive: true })
  return {
    home,
    dataRoot,
    layout,
    launch,
    workspaceDir,
    dispose() {
      rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    },
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function waitForExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit)
      resolve(false)
    }, ms)
    const onExit = (): void => {
      clearTimeout(timer)
      resolve(true)
    }
    child.once('exit', onExit)
  })
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function hostCallResult(method: string): unknown {
  switch (method) {
    case 'prefs.get':
    case 'prefs.update':
      return DEFAULT_PREFS
    case 'secrets.lease':
      return { entries: {} }
    case 'secrets.put':
    case 'secrets.delete':
    case 'shell.trashItem':
      return {}
    case 'uiState.get':
      return { value: null }
    case 'keymap.get':
      return { overrides: {} }
    default:
      throw new Error(`基准测试未模拟 Host 方法 ${method}`)
  }
}

function spawnTransport(
  command: string,
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>>,
): { child: ChildProcess; transport: Transport; stderr: () => string } {
  const child = spawn(command, [...args], {
    cwd,
    env: { ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let stderrText = ''
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => {
    stderrText = `${stderrText}${chunk}`.slice(-8000)
  })
  if (child.stdin === null || child.stdout === null) throw new Error(`${command} 没有管道`)
  const transport = createChildProcessTransport(child, { onStray: () => undefined })
  return { child, transport, stderr: () => stderrText }
}

async function stopCoreProcess(
  child: ChildProcess,
  peer: RpcPeer,
  transport: Transport,
  stderr: () => string,
): Promise<void> {
  let shutdownError: unknown
  if (child.exitCode === null) {
    try {
      await peer.request('core.shutdown', {}, { timeoutMs: 5_000 })
    } catch (error) {
      shutdownError = error
    }
  }
  const exited = await waitForExit(child, 6_000)
  if (!exited) {
    child.kill()
    await waitForExit(child, 2_000)
  }
  peer.dispose()
  transport.close('bench done')
  if (child.exitCode === null) {
    throw new Error(`Core 未能退出：${String(shutdownError ?? '未知原因')}：${stderr()}`)
  }
  if (shutdownError !== undefined && child.exitCode !== 0) {
    throw new Error(`Core 关停失败（${String(shutdownError)}）：${stderr()}`)
  }
}

function startCore(fixture: ProcessFixture): CoreProcess {
  requireExecutable(CORE_EXE, 'Core 可执行文件')
  const { child, transport, stderr } = spawnTransport(
    fixture.launch.command,
    fixture.launch.args,
    fixture.launch.cwd,
    fixture.launch.env,
  )
  let readyResolve: ((info: Record<string, unknown>) => void) | undefined
  let readyReject: ((error: Error) => void) | undefined
  const ready = new Promise<Record<string, unknown>>((resolve, reject) => {
    readyResolve = resolve
    readyReject = reject
  })
  const peer = new RpcPeer({
    name: 'bench-host',
    transport,
    logger: noopLogger,
    onRequest: async (method) => hostCallResult(method),
    onNotification: (method, params) => {
      if (method !== 'core.ready') return
      readyResolve?.(recordOf(jsonValue(params)) ?? {})
    },
  })
  child.once('exit', (code, signal) => {
    readyReject?.(new Error(`Core 在就绪前退出（code=${String(code)} signal=${String(signal)}）：${stderr()}`))
  })
  const handledReady = ready.then(
    (info) => info,
    (error: unknown) => {
      peer.dispose()
      throw error
    },
  )
  let stopped = false
  return {
    whenReady(timeoutMs = 20_000) {
      return withTimeout(handledReady, timeoutMs, `Core 在 ${timeoutMs}ms 内没有发出 core.ready：${stderr()}`)
    },
    async request<T>(method: string, params: unknown, timeoutMs = 30_000): Promise<T> {
      const result = await peer.request(method, params, { timeoutMs })
      return jsonValue(result) as T
    },
    async stop() {
      if (stopped) return
      stopped = true
      await stopCoreProcess(child, peer, transport, stderr)
    },
  }
}

function startRuntime(fixture: ProcessFixture): RuntimeProcess {
  requireExecutable(CORE_EXE, 'Core 可执行文件')
  const { child, transport, stderr } = spawnTransport(
    CORE_EXE,
    ['runtime', '--data-root', fixture.layout.root, '--log-level', 'error'],
    fixture.layout.root,
    fixture.launch.env,
  )
  const peer = new RpcPeer({
    name: 'bench-runtime',
    transport,
    logger: noopLogger,
    onRequest: async (method) => {
      throw new Error(`基准测试未模拟 Runtime 对 Core 的请求 ${method}`)
    },
  })
  let stopped = false
  return {
    async hello() {
      const result = await withTimeout(
        peer.request('runtime.hello', { protocolVersion: ARP_VERSION, coreVersion: 'bench' }, { timeoutMs: 20_000 }),
        22_000,
        `Runtime 在 20s 内没有应答 hello：${stderr()}`,
      )
      const info = recordOf(jsonValue(result))
      if (info === null) throw new Error('Runtime hello 返回无效')
      return info
    },
    async request<T>(method: string, params: unknown, timeoutMs = 30_000): Promise<T> {
      const result = await peer.request(method, params, { timeoutMs })
      return jsonValue(result) as T
    },
    async stop() {
      if (stopped) return
      stopped = true
      if (child.exitCode === null) {
        try {
          await peer.request('runtime.shutdown', {}, { timeoutMs: 2_000 })
        } catch {
          // 关闭通道会触发 Runtime 自行退出；未退出时在下方强制终止。
        }
      }
      transport.close('bench done')
      const exited = await waitForExit(child, 6_000)
      if (!exited) {
        child.kill()
        await waitForExit(child, 2_000)
      }
      peer.dispose()
    },
  }
}

function processSamples(config: BenchConfig, full: number): number {
  if (config.runs !== undefined) return Math.max(1, config.runs)
  return config.quick ? 1 : full
}

const BENCH_AT = '2026-12-19T00:00:00.000Z'
const LONG_THREAD_TURNS = 120
const LONG_THREAD_TOOLS = 4
const LONG_THREAD_OUTPUT_BYTES = 4096
const LONG_THREAD_SPILL_EVERY = 12

function longThreadTurn(ordinal: number): CommittedAgentEvent[] {
  const turnId = `t${String(ordinal)}`
  const events: CommittedAgentEvent[] = [
    {
      type: 'run.started',
      durability: 'committed',
      schema: 1,
      at: BENCH_AT,
      runId: turnId,
      run: {
        kind: 'turn',
        turnId,
        ordinal,
        state: 'running',
        origin: { kind: 'user' },
        prompt: `第 ${String(ordinal)} 轮问题：请检查并验证模块行为。`,
      },
    },
  ]
  for (let stepIndex = 0; stepIndex < LONG_THREAD_TOOLS + 1; stepIndex += 1) {
    const stepId = `${turnId}.${String(stepIndex)}`
    events.push({
      type: 'step.started',
      durability: 'committed',
      schema: 1,
      at: BENCH_AT,
      turnId,
      step: { kind: 'step', stepId, turnId, ordinal: stepIndex, state: 'running' },
    })
    if (stepIndex === LONG_THREAD_TOOLS) {
      events.push({
        type: 'item.completed',
        durability: 'committed',
        schema: 1,
        at: BENCH_AT,
        turnId,
        stepId,
        frame: {
          kind: 'text',
          role: 'assistant',
          frameId: `${stepId}.text`,
          text: `第 ${String(ordinal)} 轮回复内容。`,
        },
      })
      continue
    }
    events.push({
      type: 'item.completed',
      durability: 'committed',
      schema: 1,
      at: BENCH_AT,
      turnId,
      stepId,
      frame: { kind: 'thinking', frameId: `${stepId}.think`, text: `思考第 ${String(stepIndex)} 步怎么做。` },
    })
    const size = ordinal % LONG_THREAD_SPILL_EVERY === 0 ? 96 * 1024 : LONG_THREAD_OUTPUT_BYTES
    events.push({
      type: 'item.completed',
      durability: 'committed',
      schema: 1,
      at: BENCH_AT,
      turnId,
      stepId,
      frame: {
        kind: 'tool',
        frameId: `tool.${turnId}.${String(stepIndex)}`,
        toolCallId: `call-${turnId}-${String(stepIndex)}`,
        name: 'bash',
        state: 'done',
        input: { command: 'bun run all' },
        output: { content: 'x'.repeat(size), details: { exitCode: 0 } },
      } as never,
    })
  }
  events.push({
    type: 'run.completed',
    durability: 'committed',
    schema: 1,
    at: BENCH_AT,
    runId: turnId,
    outcome: 'completed',
  })
  return events
}

async function seedLongThread(fixture: ProcessFixture): Promise<string> {
  const bootstrap = startCore(fixture)
  await bootstrap.whenReady()
  const workspace = await bootstrap.request<Record<string, unknown>>('workspaces.add', { path: fixture.workspaceDir })
  const workspaceId = workspace.id
  if (typeof workspaceId !== 'string') throw new Error('workspaces.add 没有返回工作区 ID')
  const thread = await bootstrap.request<Record<string, unknown>>('threads.create', { workspaceId })
  const threadId = thread.id
  if (typeof threadId !== 'string') throw new Error('threads.create 没有返回线程 ID')
  await bootstrap.stop()
  const sessionFile = path.join(fixture.layout.ompAgentDir, 'sessions', 'bench', `${threadId}.jsonl`)
  mkdirSync(path.dirname(sessionFile), { recursive: true })
  writeFileSync(sessionFile, '', 'utf8')
  const db = openDatabase(fixture.layout.dbFile)
  try {
    createThreadsRepository(db.forModule('conversation')).update(threadId, {
      sessionId: `bench-${threadId}`,
      sessionFile,
    })
    const journal = createJournalRepository(db.forModule('journal'), { blobsDir: fixture.layout.journalBlobsDir })
    for (let ordinal = 1; ordinal <= LONG_THREAD_TURNS; ordinal += 1) {
      journal.appendAndStamp(threadId, 'main', longThreadTurn(ordinal))
    }
  } finally {
    db.close()
  }
  return threadId
}

async function openLongThreadFixture(): Promise<{
  readonly fixture: ProcessFixture
  readonly threadId: string
  readonly handle: CoreProcess
}> {
  const fixture = prepareFixture()
  const threadId = await seedLongThread(fixture)
  const handle = startCore(fixture)
  await handle.whenReady()
  return { fixture, threadId, handle }
}

export function coreProcessScenarios(config: BenchConfig): Scenario[] {
  const startupSamples = processSamples(config, 3)
  const rpcSamples = processSamples(config, 3)
  const rpcIterations = config.quick ? 30 : 150
  const listIterations = config.quick ? 5 : 20
  const seededThreads = config.quick ? 100 : 500

  return [
    {
      suite: 'process',
      id: 'core-startup-cold',
      title: 'Core 冷启动到 core.ready',
      workload: '全新数据根，含建库、迁移与 Runtime 握手',
      unit: '次启动',
      iterations: 1,
      warmup: 0,
      samples: startupSamples,
      create() {
        const fixture = prepareFixture()
        let handle: CoreProcess | undefined
        return {
          async run() {
            handle = startCore(fixture)
            await handle.whenReady()
            return 1
          },
          async dispose() {
            await handle?.stop()
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'process',
      id: 'core-startup-warm',
      title: 'Core 热启动到 core.ready',
      workload: '已迁移数据根，重复启动',
      unit: '次启动',
      iterations: 1,
      warmup: 0,
      samples: startupSamples,
      async create() {
        const fixture = prepareFixture()
        const prewarm = startCore(fixture)
        await prewarm.whenReady()
        await prewarm.stop()
        let handle: CoreProcess | undefined
        return {
          async run() {
            handle = startCore(fixture)
            await handle.whenReady()
            return 1
          },
          async dispose() {
            await handle?.stop()
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'process',
      id: 'core-shutdown',
      title: 'Core 优雅关停',
      workload: 'core.shutdown 到进程退出',
      unit: '次关闭',
      iterations: 1,
      warmup: 0,
      samples: startupSamples,
      async create() {
        const fixture = prepareFixture()
        const handle = startCore(fixture)
        await handle.whenReady()
        return {
          async run() {
            await handle.stop()
            return 1
          },
          dispose() {
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'process',
      id: 'core-rpc-workspaces-list',
      title: 'Core RPC 单请求往返',
      workload: '顺序调用 workspaces.list（1 个工作区）',
      unit: '请求',
      iterations: rpcIterations,
      warmup: 1,
      samples: rpcSamples,
      async create() {
        const fixture = prepareFixture()
        const handle = startCore(fixture)
        await handle.whenReady()
        const workspace = await handle.request<Record<string, unknown>>('workspaces.add', {
          path: fixture.workspaceDir,
        })
        if (typeof workspace.id !== 'string') throw new Error('workspaces.add 没有返回工作区 ID')
        return {
          async run() {
            const result = await handle.request<{ workspaces?: unknown }>('workspaces.list', {})
            if (!Array.isArray(result.workspaces)) throw new Error('workspaces.list 返回结构异常')
            return 1
          },
          async dispose() {
            await handle.stop()
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'process',
      id: `core-rpc-threads-list-${seededThreads}`,
      title: `Core RPC 线程列表（${seededThreads} 条）`,
      workload: `库内 ${seededThreads} 个线程，返回全部列表`,
      unit: '请求',
      iterations: listIterations,
      warmup: 1,
      samples: rpcSamples,
      async create() {
        const fixture = prepareFixture()
        const handle = startCore(fixture)
        await handle.whenReady()
        const workspace = await handle.request<Record<string, unknown>>('workspaces.add', {
          path: fixture.workspaceDir,
        })
        const workspaceId = workspace.id
        if (typeof workspaceId !== 'string') throw new Error('workspaces.add 没有返回工作区 ID')
        for (let index = 0; index < seededThreads; index += 1) {
          await handle.request('threads.create', { workspaceId })
        }
        return {
          async run() {
            const result = await handle.request<{ threads?: unknown }>('threads.list', { includeArchived: true })
            if (!Array.isArray(result.threads) || result.threads.length < seededThreads) {
              throw new Error('threads.list 返回数量不足')
            }
            return 1
          },
          async dispose() {
            await handle.stop()
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'process',
      id: 'runtime-startup-hello',
      title: 'Runtime 启动到 hello 应答',
      workload: '独立 poietica.exe runtime 模式，空数据根',
      unit: '次启动',
      iterations: 1,
      warmup: 0,
      samples: startupSamples,
      create() {
        const fixture = prepareFixture()
        let handle: RuntimeProcess | undefined
        return {
          async run() {
            handle = startRuntime(fixture)
            await handle.hello()
            return 1
          },
          async dispose() {
            await handle?.stop()
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'process',
      id: 'runtime-session-cycle',
      title: 'Runtime 会话打开与分页',
      workload: '空会话 open + page + close',
      unit: '次会话',
      iterations: config.quick ? 2 : 6,
      warmup: 1,
      samples: startupSamples,
      async create() {
        const fixture = prepareFixture()
        const handle = startRuntime(fixture)
        await handle.hello()
        await handle.request('engine.call', { path: ['freezeTools'], args: [] })
        return {
          async run(iteration) {
            const key = `bench-thread-${iteration}`
            await handle.request('session.open', {
              key,
              cwd: fixture.workspaceDir,
              sessionFile: null,
              posture: 'auto-edit',
              model: null,
              thinking: null,
            })
            const page = await handle.request<{ items?: unknown }>('session.page', {
              key,
              agentId: 'main',
              beforeTurnId: null,
            })
            if (!Array.isArray(page.items)) throw new Error('session.page 返回结构异常')
            await handle.request('session.close', { key })
            return 1
          },
          async dispose() {
            await handle.stop()
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'process',
      id: 'core-rpc-thread-open-first',
      title: 'Core RPC 首次打开长对话',
      workload: `${LONG_THREAD_TURNS} 轮历史，timeline.subscribe 冷读`,
      unit: '请求',
      iterations: 1,
      warmup: 0,
      samples: processSamples(config, 3),
      async create() {
        const { fixture, threadId, handle } = await openLongThreadFixture()
        return {
          async run() {
            const snapshot = await handle.request<{ page?: { items?: unknown } }>('timeline.subscribe', {
              threadId,
              agentId: 'main',
            })
            if (!Array.isArray(snapshot.page?.items) || snapshot.page.items.length === 0) {
              throw new Error('timeline.subscribe 返回空页')
            }
            return 1
          },
          async dispose() {
            await handle.stop()
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'process',
      id: 'core-rpc-thread-reopen',
      title: 'Core RPC 重新打开长对话',
      workload: `${LONG_THREAD_TURNS} 轮线程已打开一次，反复 timeline.subscribe`,
      unit: '请求',
      iterations: config.quick ? 3 : 8,
      warmup: 0,
      samples: processSamples(config, 3),
      async create() {
        const { fixture, threadId, handle } = await openLongThreadFixture()
        await handle.request('timeline.subscribe', { threadId, agentId: 'main' })
        await handle.request('timeline.unsubscribe', { threadId, agentId: 'main' })
        return {
          async run() {
            const snapshot = await handle.request<{ page?: { items?: unknown } }>('timeline.subscribe', {
              threadId,
              agentId: 'main',
            })
            if (!Array.isArray(snapshot.page?.items) || snapshot.page.items.length === 0) {
              throw new Error('timeline.subscribe 返回空页')
            }
            await handle.request('timeline.unsubscribe', { threadId, agentId: 'main' })
            return 1
          },
          async dispose() {
            await handle.stop()
            fixture.dispose()
          },
        }
      },
    },
    {
      suite: 'process',
      id: 'core-rpc-thread-page-older',
      title: 'Core RPC 翻看长对话历史',
      workload: `${LONG_THREAD_TURNS} 轮线程，timeline.page 逐页往前`,
      unit: '请求',
      iterations: config.quick ? 4 : 10,
      warmup: 0,
      samples: processSamples(config, 3),
      async create() {
        const { fixture, threadId, handle } = await openLongThreadFixture()
        await handle.request('timeline.subscribe', { threadId, agentId: 'main' })
        let cursor = LONG_THREAD_TURNS + 1
        return {
          async run() {
            const page = await handle.request<{ items?: unknown[] }>('timeline.page', {
              threadId,
              agentId: 'main',
              beforeTurnId: `t${String(cursor)}`,
            })
            const items = page.items
            if (!Array.isArray(items) || items.length === 0) throw new Error('timeline.page 返回空页')
            const firstTurn = items.find((item) => (item as { kind?: string }).kind === 'turn') as
              { ordinal?: number } | undefined
            cursor =
              firstTurn?.ordinal !== undefined && firstTurn.ordinal > 1 ? firstTurn.ordinal : LONG_THREAD_TURNS + 1
            return 1
          },
          async dispose() {
            await handle.stop()
            fixture.dispose()
          },
        }
      },
    },
  ]
}
