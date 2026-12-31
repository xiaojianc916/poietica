import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process'
import { AppError, createId, errorMessageOf, type Logger, SystemErrorCode, withTimeout } from '@poietica/foundation'
import { jsonValue, RpcPeer } from '@poietica/rpc'
import { createChildProcessTransport } from '@poietica/rpc/stdio'
import { extensionsErrors } from '../../contract'
import {
  HOST_WORKER_METHODS,
  HOST_WORKER_PROTOCOL_VERSION,
  HostWorkerEvent,
  HostWorkerFailed,
  HostWorkerHello,
  HostWorkerInit,
  HostWorkerLog,
  type HostWorkerLogRecord,
  HostWorkerReady,
  HostWorkerToolExecute,
  HostWorkerToolProgress,
  HostWorkerToolResult,
  type HostWorkerToolResultValue,
} from '../../worker/protocol'

export type HostPluginWorkerState = 'idle' | 'starting' | 'active' | 'failed' | 'stopped'

export interface HostPluginWorkerStatus {
  readonly state: HostPluginWorkerState
  readonly error: string | null
  readonly generation: number
  readonly tools: readonly string[]
}

export interface HostPluginWorkerOptions {
  readonly pluginId: string
  readonly apiVersion: number
  readonly entryPath: string
  readonly dataDir: string
  readonly launch: readonly string[]
  readonly logger: Logger
  readonly events?: readonly string[]
  readonly settings?: Readonly<Record<string, unknown>>
  readonly readyTimeoutMs?: number
  readonly onLog?: (record: HostWorkerLogRecord) => void
  readonly onState?: (status: HostPluginWorkerStatus) => void
  readonly onToolProgress?: (record: {
    readonly callId: string
    readonly message: string
    readonly percent?: number | undefined
  }) => void
}

export interface HostPluginToolRequest {
  readonly toolName: string
  readonly input: unknown
  readonly sessionKey?: string
  readonly workspaceRoot?: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

const DEFAULT_READY_TIMEOUT_MS = 10_000
const SHUTDOWN_TIMEOUT_MS = 1_500
const FORCE_EXIT_WAIT_MS = 1_000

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

function delayOf(ms: number): Promise<false> {
  return new Promise<false>((resolve) => {
    const timer = setTimeout(() => resolve(false), ms)
    ;(timer as { unref?: () => void }).unref?.()
  })
}

function failureMessageOf(params: unknown): string {
  const parsed = HostWorkerFailed.safeParse(params)
  return parsed.success ? parsed.data.message : '插件报告加载失败'
}

export class HostPluginWorkerClient {
  #child: ChildProcess | null = null
  #peer: RpcPeer | null = null
  #state: HostPluginWorkerState = 'idle'
  #error: string | null = null
  #tools: readonly string[] = []
  #generation = 0
  #starting: Promise<void> | null = null
  #startupFailure: AppError | null = null
  #inflight = new Set<Promise<unknown>>()
  #drainAbort = new AbortController()

  constructor(private readonly o: HostPluginWorkerOptions) {}

  get status(): HostPluginWorkerStatus {
    return { state: this.#state, error: this.#error, generation: this.#generation, tools: this.#tools }
  }

  async start(): Promise<void> {
    if (this.#starting !== null) return this.#starting
    const task = this.#launch()
    this.#starting = task
    try {
      await task
    } finally {
      if (this.#starting === task) this.#starting = null
    }
  }

  async executeTool(request: HostPluginToolRequest): Promise<HostWorkerToolResultValue> {
    const peer = this.#peer
    if (peer === null || this.#state !== 'active') {
      throw new AppError(extensionsErrors.host_plugin_unavailable, `插件未运行：${this.o.pluginId}`)
    }
    const callId = createId()
    const params = HostWorkerToolExecute.parse({
      callId,
      toolName: request.toolName,
      input: request.input,
      ...(request.sessionKey === undefined ? {} : { sessionKey: request.sessionKey }),
      ...(request.workspaceRoot === undefined ? {} : { workspaceRoot: request.workspaceRoot }),
    })
    const task = this.#call(peer, params, request)
    this.#inflight.add(task)
    try {
      return await task
    } finally {
      this.#inflight.delete(task)
    }
  }

  async drain(timeoutMs: number): Promise<boolean> {
    if (this.#inflight.size === 0) return true
    const inflight = [...this.#inflight]
    const settled = await Promise.race([Promise.allSettled(inflight).then(() => true), delayOf(timeoutMs)])
    if (settled === true) return true
    this.#drainAbort.abort()
    await Promise.allSettled(inflight)
    return false
  }

  async #call(
    peer: RpcPeer,
    params: unknown,
    request: HostPluginToolRequest,
  ): Promise<HostWorkerToolResultValue> {
    const signal =
      request.signal === undefined
        ? this.#drainAbort.signal
        : AbortSignal.any([this.#drainAbort.signal, request.signal])
    try {
      const raw = await withTimeout(
        peer.request(HOST_WORKER_METHODS.execute, params, { timeoutMs: request.timeoutMs, signal }),
        request.timeoutMs,
        () => new AppError(extensionsErrors.host_plugin_timeout, `${request.toolName} 超时（${request.timeoutMs}ms）`),
      )
      return HostWorkerToolResult.parse(jsonValue(raw))
    } catch (error) {
      if (error instanceof AppError && error.code === SystemErrorCode.cancelled && this.#drainAbort.signal.aborted) {
        throw new AppError(extensionsErrors.host_plugin_cancelled, `${request.toolName} 已随插件停止取消`)
      }
      if (error instanceof AppError && error.code === SystemErrorCode.coreUnavailable) {
        throw new AppError(extensionsErrors.host_plugin_crashed, this.#error ?? '插件进程已退出')
      }
      if (error instanceof AppError && error.code === SystemErrorCode.timeout) {
        throw new AppError(extensionsErrors.host_plugin_timeout, error.message)
      }
      throw error
    }
  }

  publish(event: { readonly name: string; readonly payload: unknown }): void {
    const peer = this.#peer
    if (peer === null || this.#state !== 'active') return
    peer.notify(HOST_WORKER_METHODS.event, HostWorkerEvent.parse({ name: event.name, payload: event.payload }))
  }

  async stop(reason: string): Promise<void> {
    ++this.#generation
    this.#drainAbort.abort()
    const peer = this.#peer
    const child = this.#child
    this.#peer = null
    this.#child = null
    if (peer !== null) {
      await withTimeout(
        peer.request(HOST_WORKER_METHODS.shutdown, { reason }, { timeoutMs: SHUTDOWN_TIMEOUT_MS }),
        SHUTDOWN_TIMEOUT_MS,
        () => new AppError(SystemErrorCode.timeout, '关闭超时'),
      ).catch(() => undefined)
      peer.dispose()
    }
    if (child !== null && child.exitCode === null && child.signalCode === null) {
      child.kill()
      const exited = await waitForExit(child, FORCE_EXIT_WAIT_MS)
      if (!exited) child.kill('SIGKILL')
    }
    this.#setState('stopped', null)
  }

  async #launch(): Promise<void> {
    const generation = ++this.#generation
    this.#tools = []
    this.#startupFailure = null
    this.#drainAbort = new AbortController()
    this.#setState('starting', null)
    const [command, ...args] = this.o.launch
    if (command === undefined) throw new AppError(extensionsErrors.host_plugin_load_failed, '缺少 Worker 启动命令')
    const child = nodeSpawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: process.env,
    })
    this.#child = child
    child.stderr?.on('data', (chunk: unknown) => {
      this.o.logger.debug('host plugin worker stderr', {
        pluginId: this.o.pluginId,
        text: String(chunk).slice(0, 2_000),
      })
    })
    const transport = createChildProcessTransport(child, {
      onStray: (text) => {
        this.o.logger.warn('host plugin worker stray output', { pluginId: this.o.pluginId, text: text.slice(0, 2_000) })
      },
    })

    let resolveHello: (params: unknown) => void = () => undefined
    let resolveReady: (params: unknown) => void = () => undefined
    let rejectFailed: (error: unknown) => void = () => undefined
    const hello = new Promise<unknown>((resolve) => {
      resolveHello = resolve
    })
    const ready = new Promise<unknown>((resolve) => {
      resolveReady = resolve
    })
    const failed = new Promise<never>((_, reject) => {
      rejectFailed = reject
    })
    void failed.catch(() => undefined)

    const peer = new RpcPeer({
      name: `host-plugin:${this.o.pluginId}`,
      transport,
      logger: this.o.logger,
      defaultTimeoutMs: this.o.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS,
      onNotification: (method, params) => {
        const payload = jsonValue(params)
        this.#onNotification(generation, method, payload, {
          hello: resolveHello,
          ready: resolveReady,
          fail: rejectFailed,
        })
      },
    })
    this.#peer = peer
    child.once('exit', (code, signal) => this.#onExit(generation, code ?? signal, rejectFailed))

    const timeoutMs = this.o.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS
    try {
      const helloRaw = await withTimeout(
        Promise.race([hello, failed]),
        timeoutMs,
        () => new AppError(extensionsErrors.host_plugin_timeout, '插件握手超时'),
      )
      this.#assertHello(helloRaw)
      const init = HostWorkerInit.parse({
        protocolVersion: HOST_WORKER_PROTOCOL_VERSION,
        pluginId: this.o.pluginId,
        dataDir: this.o.dataDir,
        events: this.o.events ?? [],
        settings: this.o.settings ?? {},
      })
      await withTimeout(
        peer.request(HOST_WORKER_METHODS.init, init, { timeoutMs }),
        timeoutMs,
        () => new AppError(extensionsErrors.host_plugin_timeout, '插件初始化超时'),
      )
      const readyRaw = await withTimeout(
        Promise.race([ready, failed]),
        timeoutMs,
        () => new AppError(extensionsErrors.host_plugin_timeout, '插件就绪超时'),
      )
      const readyInfo = HostWorkerReady.parse(jsonValue(readyRaw))
      if (generation !== this.#generation) throw new AppError(SystemErrorCode.cancelled, '插件启动已取消')
      this.#tools = readyInfo.tools
      this.#setState('active', null)
    } catch (error) {
      const appError = this.#startupError(error)
      await this.stop('启动失败')
      this.#setState('failed', appError.message)
      throw appError
    }
  }

  #onNotification(
    generation: number,
    method: string,
    payload: unknown,
    gates: {
      readonly hello: (value: unknown) => void
      readonly ready: (value: unknown) => void
      readonly fail: (error: AppError) => void
    },
  ): void {
    if (generation !== this.#generation) return
    if (method === HOST_WORKER_METHODS.hello) {
      gates.hello(payload)
      return
    }
    if (method === HOST_WORKER_METHODS.ready) {
      gates.ready(payload)
      return
    }
    if (method === HOST_WORKER_METHODS.failed) {
      this.#startupFailure = new AppError(extensionsErrors.host_plugin_load_failed, failureMessageOf(payload))
      gates.fail(this.#startupFailure)
      return
    }
    if (method === HOST_WORKER_METHODS.log) {
      const parsed = HostWorkerLog.safeParse(payload)
      if (parsed.success) this.o.onLog?.(parsed.data)
      return
    }
    if (method === HOST_WORKER_METHODS.progress) {
      const parsed = HostWorkerToolProgress.safeParse(payload)
      if (parsed.success) this.o.onToolProgress?.(parsed.data)
    }
  }

  #assertHello(raw: unknown): void {
    const helloInfo = HostWorkerHello.parse(jsonValue(raw))
    if (helloInfo.protocolVersion !== HOST_WORKER_PROTOCOL_VERSION) {
      throw new AppError(
        extensionsErrors.host_plugin_load_failed,
        `插件协议版本 ${helloInfo.protocolVersion}，需要 ${HOST_WORKER_PROTOCOL_VERSION}`,
      )
    }
    if (helloInfo.pluginId !== this.o.pluginId) {
      throw new AppError(extensionsErrors.host_plugin_load_failed, `插件进程报告的 id 是 ${helloInfo.pluginId}`)
    }
    if (helloInfo.apiVersion !== this.o.apiVersion) {
      throw new AppError(
        extensionsErrors.host_plugin_incompatible_api,
        `插件进程报告的 API 版本是 ${helloInfo.apiVersion}`,
      )
    }
  }

  #startupError(error: unknown): AppError {
    if (this.#startupFailure !== null) return this.#startupFailure
    if (!(error instanceof AppError)) {
      return new AppError(extensionsErrors.host_plugin_load_failed, errorMessageOf(error))
    }
    if (error.code === SystemErrorCode.coreUnavailable) {
      return new AppError(extensionsErrors.host_plugin_crashed, this.#error ?? '插件进程提前退出')
    }
    if (error.code === SystemErrorCode.timeout) {
      return new AppError(extensionsErrors.host_plugin_timeout, error.message)
    }
    return error
  }

  #onExit(generation: number, reason: number | string | null, rejectFailed: (error: unknown) => void): void {
    rejectFailed(new AppError(extensionsErrors.host_plugin_crashed, `插件进程退出（${reason ?? 'unknown'}）`))
    if (generation !== this.#generation) return
    this.#peer?.dispose()
    this.#peer = null
    this.#child = null
    this.#setState('failed', `插件进程退出（${reason ?? 'unknown'}）`)
  }

  #setState(state: HostPluginWorkerState, error: string | null): void {
    this.#state = state
    this.#error = error
    this.o.onState?.(this.status)
  }
}
