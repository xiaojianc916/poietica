import { pathToFileURL } from 'node:url'
import { AppError, noopLogger, SystemErrorCode } from '@poietica/foundation'
import { jsonValue, RpcPeer } from '@poietica/rpc'
import { createStdioTransport, type TextReadable } from '@poietica/rpc/stdio'
import {
  HOST_WORKER_METHODS,
  HOST_WORKER_PROTOCOL_VERSION,
  HostWorkerEvent,
  HostWorkerInit,
  type HostWorkerInitValue,
  HostWorkerLog,
  HostWorkerShutdown,
  HostWorkerToolExecute,
  HostWorkerToolProgress,
  HostWorkerToolResult,
  type HostWorkerToolResultValue,
} from './protocol'

export interface HostToolCall {
  readonly callId: string
  readonly signal: AbortSignal
  progress(event: { readonly message: string; readonly percent?: number }): void
}

export type HostToolHandler = (input: unknown, call: HostToolCall) => Promise<unknown>

export interface HostPluginLogger {
  debug(message: string, detail?: unknown): void
  info(message: string, detail?: unknown): void
  warn(message: string, detail?: unknown): void
  error(message: string, detail?: unknown): void
}

export interface HostPluginContext {
  readonly pluginId: string
  readonly dataDir: string
  readonly logger: HostPluginLogger
  readonly settings: { get(key: string): unknown }
  readonly tools: { register(name: string, handler: HostToolHandler): void }
  readonly events: { subscribe(name: string, handler: (payload: unknown) => void): void }
}

export interface HostPluginDefinition {
  readonly activate?: (ctx: HostPluginContext) => void | Promise<void>
  readonly deactivate?: () => void | Promise<void>
}

export interface HostWorkerProcess {
  readonly pluginId: string
  readonly apiVersion: number
  readonly entryPath: string
  readonly input: TextReadable
  readonly writeFrame: (frame: string) => void
  readonly stderr: (text: string) => void
}

function normalizeToolResult(value: unknown): HostWorkerToolResultValue {
  if (typeof value === 'string') return { text: value }
  const parsed = HostWorkerToolResult.safeParse(value)
  if (!parsed.success) {
    throw new AppError(SystemErrorCode.invalidParams, '工具返回值必须是字符串或包含 text 的对象')
  }
  return parsed.data
}

function definitionOf(module: unknown): HostPluginDefinition {
  const candidate = (module as { default?: unknown }).default
  if (candidate === null || typeof candidate !== 'object') {
    throw new AppError(SystemErrorCode.invalidParams, '插件入口必须默认导出一个对象')
  }
  const definition = candidate as HostPluginDefinition
  if (definition.activate !== undefined && typeof definition.activate !== 'function') {
    throw new AppError(SystemErrorCode.invalidParams, 'activate 必须是函数')
  }
  if (definition.deactivate !== undefined && typeof definition.deactivate !== 'function') {
    throw new AppError(SystemErrorCode.invalidParams, 'deactivate 必须是函数')
  }
  return definition
}

export async function runHostPluginWorker(proc: HostWorkerProcess): Promise<number> {
  const tools = new Map<string, HostToolHandler>()
  const subscriptions = new Map<string, ((payload: unknown) => void)[]>()
  let definition: HostPluginDefinition | null = null
  let initialized = false
  let finish: (code: number) => void = () => undefined
  const done = new Promise<number>((resolve) => {
    finish = resolve
  })

  const transport = createStdioTransport({
    input: proc.input,
    writeFrame: proc.writeFrame,
    onStray: (text) => proc.stderr(text),
  })

  const peer = new RpcPeer({
    name: `host-plugin:${proc.pluginId}`,
    transport,
    logger: noopLogger,
    defaultTimeoutMs: 30_000,
    onNotification: (method, params) => {
      if (method !== HOST_WORKER_METHODS.event) return
      const parsed = HostWorkerEvent.safeParse(jsonValue(params))
      if (!parsed.success) return
      for (const handler of subscriptions.get(parsed.data.name) ?? []) {
        try {
          handler(parsed.data.payload)
        } catch (error) {
          log('warn', 'event handler failed', { name: parsed.data.name, error: String(error) })
        }
      }
    },
    onRequest: async (method, params, ctx) => {
      if (method === HOST_WORKER_METHODS.init) {
        if (initialized) throw new AppError(SystemErrorCode.invalidParams, '重复的 host.init')
        initialized = true
        const init = HostWorkerInit.parse(jsonValue(params))
        await activate(init)
        return {}
      }
      if (method === HOST_WORKER_METHODS.shutdown) {
        HostWorkerShutdown.parse(jsonValue(params))
        await definition?.deactivate?.()
        return {}
      }
      if (method === HOST_WORKER_METHODS.execute) {
        const input = HostWorkerToolExecute.parse(jsonValue(params))
        const handler = tools.get(input.toolName)
        if (handler === undefined) {
          throw new AppError(SystemErrorCode.methodNotFound, `没有这个工具：${input.toolName}`)
        }
        const result = await handler(input.input, {
          callId: input.callId,
          signal: ctx.signal,
          progress: (event) => {
            peer.notify(HOST_WORKER_METHODS.progress, HostWorkerToolProgress.parse({ callId: input.callId, ...event }))
          },
        })
        return normalizeToolResult(result)
      }
      throw new AppError(SystemErrorCode.methodNotFound, `未知方法：${method}`)
    },
  })

  transport.onClose(() => finish(0))

  const log = (level: 'debug' | 'info' | 'warn' | 'error', message: string, detail?: unknown): void => {
    const record = HostWorkerLog.parse({ level, message, ...(detail === undefined ? {} : { detail }) })
    peer.notify(HOST_WORKER_METHODS.log, record)
  }

  const context = (init: HostWorkerInitValue): HostPluginContext => ({
    pluginId: proc.pluginId,
    dataDir: init.dataDir,
    logger: {
      debug: (message, detail) => log('debug', message, detail),
      info: (message, detail) => log('info', message, detail),
      warn: (message, detail) => log('warn', message, detail),
      error: (message, detail) => log('error', message, detail),
    },
    settings: { get: (key) => init.settings[key] },
    tools: {
      register: (name, handler) => {
        if (tools.has(name)) throw new AppError(SystemErrorCode.conflict, `工具重名：${name}`)
        tools.set(name, handler)
      },
    },
    events: {
      subscribe: (name, handler) => {
        const list = subscriptions.get(name) ?? []
        subscriptions.set(name, [...list, handler])
      },
    },
  })

  async function activate(init: HostWorkerInitValue): Promise<void> {
    try {
      const module = await import(pathToFileURL(proc.entryPath).href)
      const loaded = definitionOf(module)
      await loaded.activate?.(context(init))
      definition = loaded
      peer.notify(HOST_WORKER_METHODS.ready, { tools: [...tools.keys()] })
    } catch (error) {
      peer.notify(HOST_WORKER_METHODS.failed, { message: Error.isError(error) ? error.message : String(error) })
      await new Promise((resolve) => setTimeout(resolve, 50))
      finish(1)
      throw error
    }
  }

  peer.notify(HOST_WORKER_METHODS.hello, {
    protocolVersion: HOST_WORKER_PROTOCOL_VERSION,
    pluginId: proc.pluginId,
    apiVersion: proc.apiVersion,
  })

  return done
}

export type HostWorkerSubscription = (payload: unknown) => void
