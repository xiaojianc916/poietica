import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process'
import { AppError, type Logger, SystemErrorCode, withTimeout } from '@poietica/foundation'
import { killTree, looksLikeCrashOutput } from '@poietica/process-kit'
import { type InboundContext, jsonValue, RpcPeer, type Transport } from '@poietica/rpc'
import { createChildProcessTransport } from '@poietica/rpc/stdio'
import { ARP_VERSION, arpMethods } from '@poietica/runtime-protocol'
import { isSandboxedChild, type SandboxedChild, type SandboxOptions, spawnSandboxed } from '@poietica/sandbox-win'

export interface RuntimeLaunch {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string | undefined>>
}

export interface RuntimeProcessOptions {
  readonly launch: RuntimeLaunch
  readonly logger: Logger
  readonly readyTimeoutMs?: number
  readonly protocolVersion?: number
  readonly spawn?: typeof nodeSpawn
  readonly autoRestart?: boolean
  readonly sandbox?: SandboxOptions
  readonly backoffMs?: readonly number[]
  readonly restartWindowMs?: number
  readonly onRequest?: (method: string, params: unknown, ctx: InboundContext) => Promise<unknown>
  readonly onState?: (status: { state: RuntimeProcessState; error: string | null; attempt: number }) => void
}

export type RuntimeProcessState = 'idle' | 'starting' | 'ready' | 'restarting' | 'failed' | 'stopped'

interface HelloInfo {
  readonly protocolVersion: number
  readonly runtimeVersion: string
  readonly engineVersion: string
  readonly capabilities: readonly string[]
}

const GRACEFUL_EXIT_MS = 1_500
const FORCE_EXIT_MS = 500
const DEFAULT_BACKOFF_MS = [500, 1_000, 2_000, 4_000, 8_000] as const

function waitForExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true)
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

export class RuntimeProcess {
  private child: ChildProcess | undefined
  private sandboxedChild: SandboxedChild | undefined
  private peer: RpcPeer | undefined
  private transport: Transport | undefined
  private state: RuntimeProcessState = 'idle'
  private lastError: string | null = null
  private attempts = 0
  private stopping = false
  private restartTimer: ReturnType<typeof setTimeout> | undefined
  private readyAt = 0
  private sandbox: SandboxOptions | undefined
  private helloInfo: HelloInfo | null = null
  private generation = 0
  private startTask: Promise<void> | null = null
  private stopTask: Promise<void> | null = null
  private readonly notificationListeners = new Set<(method: string, params: unknown) => void>()

  constructor(private readonly o: RuntimeProcessOptions) {
    this.sandbox = o.sandbox
  }

  get status(): { state: RuntimeProcessState; error: string | null; attempt: number } {
    return { state: this.state, error: this.lastError, attempt: this.attempts }
  }

  private setState(state: RuntimeProcessState): void {
    this.state = state
    this.o.onState?.(this.status)
  }

  get hello(): HelloInfo | null {
    return this.helloInfo
  }

  onNotification(listener: (method: string, params: unknown) => void): { dispose(): void } {
    this.notificationListeners.add(listener)
    return { dispose: () => this.notificationListeners.delete(listener) }
  }

  private spawnWorker(): ChildProcess {
    const spawnOptions = {
      cwd: this.o.launch.cwd,
      env: { ...process.env, ...this.o.launch.env },
      stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    }
    try {
      if (this.o.spawn !== undefined) {
        return this.o.spawn(this.o.launch.command, [...this.o.launch.args], spawnOptions)
      }
      if (this.sandbox !== undefined) {
        try {
          return spawnSandboxed(this.o.launch.command, this.o.launch.args, spawnOptions, this.sandbox)
        } catch (error) {
          this.o.logger.warn('sandbox unavailable; spawning runtime without job', {
            event: 'sandbox.unavailable',
            level: this.sandbox.level,
            reason: error instanceof Error ? error.message : String(error),
          })
          this.sandbox = { level: 'off' }
        }
      }
      return nodeSpawn(this.o.launch.command, [...this.o.launch.args], spawnOptions)
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.setState('failed')
      throw error
    }
  }

  async start(): Promise<void> {
    if (this.stopTask !== null) await this.stopTask
    if (this.startTask !== null) return await this.startTask
    if (this.state === 'ready' && this.child !== undefined && this.child.exitCode === null) return
    const task = this.launch()
    this.startTask = task
    try {
      await task
    } finally {
      if (this.startTask === task) this.startTask = null
    }
  }

  private async launch(): Promise<void> {
    this.stopping = false
    this.clearRestartTimer()
    const generation = ++this.generation
    this.lastError = null
    this.helloInfo = null
    this.setState('starting')
    const startedAt = Date.now()
    const child = this.spawnWorker()
    this.child = child
    const sandboxed = isSandboxedChild(child) ? child : undefined
    this.sandboxedChild = sandboxed
    this.o.logger.info('runtime starting', { event: 'runtime.starting', pid: child.pid })
    let stderrSeen = false
    let stdoutSeen = false
    let crashLogged = false
    const output = (stream: 'stderr' | 'stdout', text: string): void => {
      const trimmed = text.trim()
      if (trimmed === '') return
      const bytes = Buffer.byteLength(trimmed)
      if (looksLikeCrashOutput(trimmed) && !crashLogged) {
        crashLogged = true
        this.o.logger.error('runtime crashed output', {
          event: 'runtime.crash_output',
          stream,
          text: trimmed.slice(0, 2_000),
        })
        return
      }
      const seen = stream === 'stderr' ? stderrSeen : stdoutSeen
      if (!seen) {
        if (stream === 'stderr') stderrSeen = true
        else stdoutSeen = true
        this.o.logger.warn('runtime wrote unexpected output', {
          event: 'runtime.output.detected',
          stream,
          bytes,
        })
      }
      this.o.logger.debug('runtime unexpected output', { event: 'runtime.output', stream, bytes })
    }
    child.stderr?.on('data', (chunk) => output('stderr', String(chunk)))
    const transport = createChildProcessTransport(child, {
      onStray: (text) => output('stdout', text),
    })
    this.transport = transport
    const notificationCounts = new Map<string, number>()
    const peer = new RpcPeer({
      name: 'runtime-manager',
      transport,
      logger: this.o.logger,
      defaultTimeoutMs: 30_000,
      onNotification: (method, params) => {
        if (generation !== this.generation) return
        for (const listener of [...this.notificationListeners]) listener(method, params)
        if (this.notificationListeners.size !== 0) return
        const count = (notificationCounts.get(method) ?? 0) + 1
        notificationCounts.set(method, count)
        if (count === 1 || count % 100 === 0) {
          this.o.logger.debug('runtime notification', { event: 'runtime.notification', method, count })
        }
      },
      ...(this.o.onRequest === undefined ? {} : { onRequest: this.o.onRequest }),
    })
    this.peer = peer
    child.once('exit', (code, signal) => this.onChildExit(child, generation, code, signal))
    try {
      const rawHello = await withTimeout(
        peer.request(arpMethods.hello, {
          protocolVersion: this.o.protocolVersion ?? ARP_VERSION,
          coreVersion: 'core',
        }),
        this.o.readyTimeoutMs ?? 10_000,
        () => new AppError(SystemErrorCode.timeout, 'Runtime Worker 握手超时'),
      )
      const hello = jsonValue(rawHello) as { protocolVersion?: number }
      if (hello.protocolVersion !== (this.o.protocolVersion ?? ARP_VERSION)) {
        throw new AppError('runtime.protocol_mismatch', 'Runtime Worker 协议版本不一致')
      }
      if (generation !== this.generation || this.stopping) {
        throw new AppError(SystemErrorCode.cancelled, 'Runtime Worker 启动已取消')
      }
      const info = hello as HelloInfo
      this.helloInfo = info
      this.setState('ready')
      this.readyAt = Date.now()
      this.o.logger.info('runtime ready', {
        event: 'runtime.ready',
        pid: child.pid,
        durationMs: Date.now() - startedAt,
        runtimeVersion: info.runtimeVersion,
        engineVersion: info.engineVersion,
        status: 'ready',
      })
    } catch (error) {
      if (generation !== this.generation || this.stopping) throw error
      this.lastError = error instanceof Error ? error.message : String(error)
      this.o.logger.error('runtime handshake failed', {
        event: 'runtime.handshake_failed',
        error,
        pid: child.pid,
      })
      this.clearRestartTimer()
      this.generation += 1
      this.child = undefined
      this.sandboxedChild = undefined
      this.peer = undefined
      this.transport = undefined
      this.helloInfo = null
      this.setState('failed')
      peer.dispose()
      transport.close('failed')
      await this.terminateChild(child, sandboxed)
      throw error
    }
  }

  private onChildExit(
    child: ChildProcess,
    generation: number,
    code: number | null,
    signal: NodeJS.Signals | null,
  ): void {
    if (this.child !== child) return
    this.peer?.dispose()
    this.peer = undefined
    this.transport = undefined
    this.child = undefined
    this.sandboxedChild = undefined
    this.helloInfo = null
    if (this.stopping || generation !== this.generation) return
    this.lastError = `Worker 退出：${code ?? signal ?? 'unknown'}`
    this.o.logger.info('runtime exited', { event: 'runtime.exited', code, signal, state: this.state })
    if (this.o.autoRestart === true) {
      this.scheduleRestart()
    } else {
      this.setState('failed')
    }
  }

  async request(method: string, params: unknown, timeoutMs = 30_000): Promise<unknown> {
    if (this.peer === undefined) throw new AppError(SystemErrorCode.coreUnavailable, 'Runtime Worker 未就绪')
    return jsonValue(await this.peer.request(method, params, { timeoutMs }))
  }

  async stop(): Promise<void> {
    if (this.stopTask !== null) return await this.stopTask
    const task = this.shutdown()
    this.stopTask = task
    try {
      await task
    } finally {
      if (this.stopTask === task) this.stopTask = null
    }
  }

  private async shutdown(): Promise<void> {
    const wasReady = this.state === 'ready'
    this.stopping = true
    this.clearRestartTimer()
    this.generation += 1
    this.helloInfo = null
    const child = this.child
    const sandboxed = this.sandboxedChild
    const peer = this.peer
    const transport = this.transport
    this.child = undefined
    this.sandboxedChild = undefined
    this.peer = undefined
    this.transport = undefined
    const pid = child?.pid
    if (peer !== undefined) {
      if (wasReady) await peer.request(arpMethods.shutdown, {}, { timeoutMs: 2_000 }).catch(() => undefined)
      peer.dispose()
    }
    if (transport !== undefined) transport.close('stopped')
    await this.terminateChild(child, sandboxed)
    const starting = this.startTask
    if (starting !== null) await starting.catch(() => undefined)
    this.setState('stopped')
    if (pid !== undefined) this.o.logger.info('runtime stopped', { event: 'runtime.stopped', pid })
  }

  private async terminateChild(
    child: ChildProcess | undefined,
    sandboxed: SandboxedChild | undefined,
  ): Promise<void> {
    if (child === undefined) return
    let exited = child.exitCode !== null || child.signalCode !== null
    if (!exited) exited = await waitForExit(child, GRACEFUL_EXIT_MS)
    if (!exited) {
      sandboxed?.terminateSandbox()
      exited = await waitForExit(child, FORCE_EXIT_MS)
      if (!exited && child.pid !== undefined) {
        await killTree(child.pid).catch(() => undefined)
        await waitForExit(child, FORCE_EXIT_MS)
      }
    }
  }

  private clearRestartTimer(): void {
    if (this.restartTimer === undefined) return
    clearTimeout(this.restartTimer)
    this.restartTimer = undefined
  }

  private scheduleRestart(): void {
    if (this.stopping) return
    this.clearRestartTimer()
    const windowMs = this.o.restartWindowMs ?? 60_000
    if (Date.now() - this.readyAt > windowMs) this.attempts = 0
    this.attempts += 1
    const backoff = this.o.backoffMs ?? DEFAULT_BACKOFF_MS
    const delay = backoff[Math.min(this.attempts - 1, backoff.length - 1)] ?? 8_000
    this.o.logger.warn('runtime restarting after backoff', {
      event: 'runtime.restarting',
      attempt: this.attempts,
      delayMs: delay,
    })
    this.setState('restarting')
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined
      if (this.stopping || this.state !== 'restarting') return
      void this.start().catch((error: unknown) => {
        if (this.stopping) return
        this.lastError = error instanceof Error ? error.message : String(error)
        this.setState('failed')
      })
    }, delay)
  }

  async kill(): Promise<void> {
    const pid = this.child?.pid
    if (pid !== undefined) await killTree(pid).catch(() => undefined)
  }
}
