import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process'
import { AppError, errorMessageOf, type Logger, SystemErrorCode, withTimeout } from '@poietica/foundation'
import { jsonValue, RpcPeer } from '@poietica/rpc'
import { createChildProcessTransport } from '@poietica/rpc/stdio'
import { extensionsErrors } from '../../contract'
import {
  HOST_WORKER_METHODS,
  HOST_WORKER_PROTOCOL_VERSION,
  HostWorkerFailed,
  HostWorkerHello,
  HostWorkerInit,
  HostWorkerLog,
  type HostWorkerLogRecord,
  HostWorkerReady,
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
  readonly launch: readonly string[]
  readonly logger: Logger
  readonly events?: readonly string[]
  readonly settings?: Readonly<Record<string, unknown>>
  readonly readyTimeoutMs?: number
  readonly onLog?: (record: HostWorkerLogRecord) => void
  readonly onState?: (status: HostPluginWorkerStatus) => void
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

  async stop(reason: string): Promise<void> {
    ++this.#generation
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
        if (generation !== this.#generation) return
        const payload = jsonValue(params)
        if (method === HOST_WORKER_METHODS.hello) resolveHello(payload)
        else if (method === HOST_WORKER_METHODS.ready) resolveReady(payload)
        else if (method === HOST_WORKER_METHODS.failed) {
          this.#startupFailure = new AppError(extensionsErrors.host_plugin_load_failed, failureMessageOf(payload))
          rejectFailed(this.#startupFailure)
        } else if (method === HOST_WORKER_METHODS.log) {
          const parsed = HostWorkerLog.safeParse(payload)
          if (parsed.success) this.o.onLog?.(parsed.data)
        }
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
      const helloInfo = HostWorkerHello.parse(jsonValue(helloRaw))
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
      const init = HostWorkerInit.parse({
        protocolVersion: HOST_WORKER_PROTOCOL_VERSION,
        pluginId: this.o.pluginId,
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
