import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process'
import { AppError, type Logger, SystemErrorCode, withTimeout } from '@poietica/foundation'
import { killTree, looksLikeCrashOutput } from '@poietica/process-kit'
import { type InboundContext, jsonValue, RpcPeer } from '@poietica/rpc'
import { createChildProcessTransport } from '@poietica/rpc/stdio'
import { ARP_VERSION, arpMethods } from '@poietica/runtime-protocol'
import { isSandboxedChild, type SandboxedChild, type SandboxOptions, spawnSandboxed } from '@poietica/sandbox-win'

/**
 * 单个 Runtime Worker 的生命周期（架构设计 §10）。只管「起进程、握手、停进程」，
 * 工作树路由、崩溃退避与 Run 对账由上层 Manager 组合。传输与控制面共用 rpc 的分帧。
 */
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
  /** 意外退出后自动重启；默认关闭，由上层（RuntimePool/工作树路由）决定。 */
  readonly autoRestart?: boolean
  /** Windows 沙箱（Job Object）；缺省 off（测试与开发），生产由 Core 显式打开。 */
  readonly sandbox?: SandboxOptions
  readonly backoffMs?: readonly number[]
  readonly restartWindowMs?: number
  /** 心跳间隔；0/缺省 = 关闭。心跳失败会杀掉 Worker，并按 autoRestart 决定是否重启。 */
  readonly heartbeatMs?: number
  readonly heartbeatTimeoutMs?: number
  /** Worker 反向请求（产品工具执行、策略裁决等）。 */
  readonly onRequest?: (method: string, params: unknown, ctx: InboundContext) => Promise<unknown>
  /** 状态变化（starting/ready/failed/restarting/stopped），用于上层做会话恢复。 */
  readonly onState?: (status: { state: RuntimeProcessState; error: string | null; attempt: number }) => void
}

export type RuntimeProcessState = 'idle' | 'starting' | 'ready' | 'restarting' | 'failed' | 'stopped'

export class RuntimeProcess {
  private child: ChildProcess | undefined
  private sandboxedChild: SandboxedChild | undefined
  private peer: RpcPeer | undefined
  private state: RuntimeProcessState = 'idle'
  private lastError: string | null = null
  private attempts = 0
  private stopping = false
  private restartTimer: ReturnType<typeof setTimeout> | undefined
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined
  private pinging = false
  private readyAt = 0
  private helloInfo: {
    protocolVersion: number
    runtimeVersion: string
    engineVersion: string
    capabilities: string[]
  } | null = null
  private readonly notificationListeners = new Set<(method: string, params: unknown) => void>()

  constructor(private readonly o: RuntimeProcessOptions) {}

  get status(): { state: RuntimeProcessState; error: string | null; attempt: number } {
    return { state: this.state, error: this.lastError, attempt: this.attempts }
  }

  private setState(state: RuntimeProcessState): void {
    this.state = state
    this.o.onState?.(this.status)
  }

  get hello(): {
    protocolVersion: number
    runtimeVersion: string
    engineVersion: string
    capabilities: string[]
  } | null {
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
      if (this.o.sandbox !== undefined) {
        return spawnSandboxed(this.o.launch.command, this.o.launch.args, spawnOptions, this.o.sandbox)
      }
      return nodeSpawn(this.o.launch.command, [...this.o.launch.args], spawnOptions)
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.setState('failed')
      throw error
    }
  }

  async start(): Promise<void> {
    if (this.state === 'ready' || this.state === 'starting') return
    this.stopping = false
    this.setState('starting')
    this.lastError = null
    const startedAt = Date.now()
    const child = this.spawnWorker()
    this.child = child
    this.sandboxedChild = isSandboxedChild(child) ? child : undefined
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
    const notificationCounts = new Map<string, number>()
    const peer = new RpcPeer({
      name: 'runtime-manager',
      transport,
      logger: this.o.logger,
      defaultTimeoutMs: 30_000,
      onNotification: (method, params) => {
        for (const listener of [...this.notificationListeners]) listener(method, params)
        if (this.notificationListeners.size !== 0) return
        /* 流式阶段通知很密：debug 也只在首条与每 100 条记一次，别让诊断日志自己成为瓶颈 */
        const count = (notificationCounts.get(method) ?? 0) + 1
        notificationCounts.set(method, count)
        if (count === 1 || count % 100 === 0) {
          this.o.logger.debug('runtime notification', { event: 'runtime.notification', method, count })
        }
      },
      ...(this.o.onRequest === undefined ? {} : { onRequest: this.o.onRequest }),
    })
    this.peer = peer
    child.once('exit', (code, signal) => {
      this.peer?.dispose()
      this.peer = undefined
      this.child = undefined
      this.sandboxedChild = undefined
      if (this.stopping || this.state === 'stopped') return
      this.lastError = `Worker 退出：${code ?? signal ?? 'unknown'}`
      this.o.logger.info('runtime exited', { event: 'runtime.exited', code, signal, state: this.state })
      if (this.o.autoRestart === true) {
        this.scheduleRestart()
      } else {
        this.setState('failed')
      }
    })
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
      const info = hello as NonNullable<typeof this.helloInfo>
      this.helloInfo = info
      this.setState('ready')
      this.readyAt = Date.now()
      this.startHeartbeat()
      this.o.logger.info('runtime ready', {
        event: 'runtime.ready',
        pid: child.pid,
        durationMs: Date.now() - startedAt,
        runtimeVersion: info.runtimeVersion,
        engineVersion: info.engineVersion,
        status: 'ready',
      })
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.o.logger.error('runtime handshake failed', {
        event: 'runtime.handshake_failed',
        error,
        pid: child.pid,
      })
      this.setState('failed')
      await this.stop()
      throw error
    }
  }

  /** 经 ARP 调 Worker；返回值已从 RawJson 解开。 */
  async request(method: string, params: unknown, timeoutMs = 30_000): Promise<unknown> {
    if (this.peer === undefined) throw new AppError(SystemErrorCode.coreUnavailable, 'Runtime Worker 未就绪')
    return jsonValue(await this.peer.request(method, params, { timeoutMs }))
  }

  async stop(): Promise<void> {
    this.stopping = true
    this.stopHeartbeat()
    if (this.restartTimer !== undefined) {
      clearTimeout(this.restartTimer)
      this.restartTimer = undefined
    }
    const peer = this.peer
    const child = this.child
    const sandboxed = this.sandboxedChild
    const pid = child?.pid
    if (peer !== undefined) {
      await peer.request(arpMethods.shutdown, {}, { timeoutMs: 2_000 }).catch(() => undefined)
      peer.dispose()
    }
    sandboxed?.terminateSandbox()
    if (child?.pid !== undefined) await killTree(child.pid).catch(() => undefined)
    this.peer = undefined
    this.child = undefined
    this.sandboxedChild = undefined
    this.setState('stopped')
    if (pid !== undefined) this.o.logger.info('runtime stopped', { event: 'runtime.stopped', pid })
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    const interval = this.o.heartbeatMs ?? 0
    if (interval <= 0) return
    this.heartbeatTimer = setInterval(() => {
      if (this.pinging || this.peer === undefined || this.state !== 'ready') return
      this.pinging = true
      void this.peer
        .request(arpMethods.ping, {}, { timeoutMs: this.o.heartbeatTimeoutMs ?? 2_000 })
        .then(
          () => undefined,
          async () => {
            this.lastError = 'Runtime Worker 心跳失败'
            this.o.logger.warn('runtime heartbeat failed', { event: 'runtime.heartbeat_failed' })
            await this.kill()
            if (this.o.autoRestart !== true) this.setState('failed')
          },
        )
        .finally(() => {
          this.pinging = false
        })
    }, interval)
    this.heartbeatTimer.unref?.()
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== undefined) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = undefined
    }
  }

  private scheduleRestart(): void {
    const windowMs = this.o.restartWindowMs ?? 60_000
    if (Date.now() - this.readyAt > windowMs) this.attempts = 0
    this.attempts += 1
    const backoff = this.o.backoffMs ?? [500, 1_000, 2_000, 4_000, 8_000]
    const delay = backoff[Math.min(this.attempts - 1, backoff.length - 1)] ?? 8_000
    this.o.logger.warn('runtime restarting after backoff', {
      event: 'runtime.restarting',
      attempt: this.attempts,
      delayMs: delay,
    })
    this.setState('restarting')
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined
      void this.start().catch((error: unknown) => {
        this.lastError = error instanceof Error ? error.message : String(error)
        this.setState('failed')
      })
    }, delay)
  }

  /** 模拟崩溃/强杀：只杀进程树，不写 stopped；退出回调会把状态标成 failed。 */
  async kill(): Promise<void> {
    const pid = this.child?.pid
    if (pid !== undefined) await killTree(pid).catch(() => undefined)
  }

  async restart(): Promise<void> {
    await this.stop()
    this.setState('idle')
    await this.start()
  }
}
