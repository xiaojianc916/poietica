import {
  AppError,
  type Disposable,
  errorMessageOf,
  type Logger,
  SystemErrorCode,
  toAppError,
} from '@poietica/foundation'
import { jsonValue } from './frame'
import {
  CANCEL_METHOD,
  type ErrorObject,
  isNotification,
  isRequest,
  type NotificationMessage,
  type RequestMessage,
  type RpcId,
  type RpcMessage,
  type RpcMeta,
} from './messages'
import type { Transport } from './transport'

export interface InboundContext {
  readonly id: RpcId
  readonly signal: AbortSignal
  readonly meta: RpcMeta | undefined
}
export type RequestHandler = (method: string, params: unknown, ctx: InboundContext) => Promise<unknown>
export type NotificationHandler = (method: string, params: unknown) => void
export interface RequestOptions {
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly meta?: RpcMeta
}

export interface RpcPeerOptions {
  readonly name: string
  readonly transport: Transport
  readonly logger: Logger
  readonly onRequest?: RequestHandler
  readonly onNotification?: NotificationHandler
  readonly defaultTimeoutMs?: number
  readonly tracePayloads?: boolean
  readonly traceNotifications?: boolean
}

interface Pending {
  resolve(v: unknown): void
  reject(e: AppError): void
  timer: ReturnType<typeof setTimeout> | undefined
  cleanup(): void
  readonly method: string
  readonly startedAt: number
}

export class RpcPeer implements Disposable {
  private nextId = 1
  private closed: string | null = null
  private readonly pending = new Map<RpcId, Pending>()
  private readonly inbound = new Map<RpcId, AbortController>()
  private readonly subs: Disposable[]
  private readonly tracePayloads: boolean
  private readonly traceNotifications: boolean
  private readonly notificationFailures = new Map<string, number>()

  constructor(private readonly o: RpcPeerOptions) {
    this.tracePayloads = o.tracePayloads === true
    this.traceNotifications = o.traceNotifications === true
    this.subs = [
      o.transport.onMessage((m) => this.receive(m)),
      o.transport.onClose((reason) => this.handleClose(reason)),
    ]
  }

  request(method: string, params: unknown, opts: RequestOptions = {}): Promise<unknown> {
    if (this.closed !== null)
      return Promise.reject(new AppError(SystemErrorCode.coreUnavailable, `连接已关闭：${this.closed}`))
    if (opts.signal?.aborted === true) return Promise.reject(new AppError(SystemErrorCode.cancelled, '请求已取消'))
    const id = this.nextId++
    this.o.logger.debug('rpc request', {
      event: 'rpc.frame',
      dir: 'out',
      kind: 'request',
      method,
      rpcId: id,
      ...(this.tracePayloads ? { params } : {}),
    })
    return new Promise<unknown>((resolve, reject) => {
      const timeoutMs = opts.timeoutMs ?? this.o.defaultTimeoutMs ?? 30_000
      const onAbort = (): void => {
        this.settle(id, new AppError(SystemErrorCode.cancelled, '请求已取消'))
        this.sendCancel(id)
      }
      const p: Pending = {
        resolve,
        reject,
        timer:
          timeoutMs > 0
            ? setTimeout(() => {
                this.settle(id, new AppError(SystemErrorCode.timeout, `${method} 超时（${timeoutMs}ms）`))
                this.sendCancel(id)
              }, timeoutMs)
            : undefined,
        cleanup: () => opts.signal?.removeEventListener('abort', onAbort),
        method,
        startedAt: Date.now(),
      }
      this.pending.set(id, p)
      opts.signal?.addEventListener('abort', onAbort, { once: true })
      try {
        this.o.transport.send({
          jsonrpc: '2.0',
          id,
          method,
          params,
          ...(opts.meta === undefined ? {} : { meta: opts.meta }),
        })
      } catch (error) {
        this.settle(id, new AppError(SystemErrorCode.io, `请求发送失败：${errorMessageOf(error)}`))
        this.failTransport('request', error)
      }
    })
  }

  notify(method: string, params: unknown): void {
    if (this.closed !== null) return
    if (this.traceNotifications) {
      this.o.logger.debug('rpc notification', {
        event: 'rpc.frame',
        dir: 'out',
        kind: 'notification',
        method,
        ...(this.tracePayloads ? { params } : {}),
      })
    }
    this.trySend({ jsonrpc: '2.0', method, params }, 'notification')
  }

  dispose(): void {
    for (const s of this.subs) s.dispose()
    this.handleClose('disposed')
  }

  private sendCancel(id: RpcId): void {
    this.notify(CANCEL_METHOD, { id })
  }

  private settle(id: RpcId, outcome: AppError | { result: unknown }): void {
    const p = this.pending.get(id)
    if (p === undefined) return
    this.pending.delete(id)
    if (p.timer !== undefined) clearTimeout(p.timer)
    p.cleanup()
    this.o.logger.debug('rpc completed', {
      event: 'rpc.completed',
      method: p.method,
      rpcId: id,
      durationMs: Date.now() - p.startedAt,
      status: outcome instanceof AppError ? 'failed' : 'completed',
      ...(outcome instanceof AppError ? { code: outcome.code } : {}),
    })
    if (outcome instanceof AppError) p.reject(outcome)
    else p.resolve(outcome.result)
  }

  private receive(m: RpcMessage): void {
    if (isRequest(m)) {
      this.receiveRequest(m)
      return
    }
    if (isNotification(m)) {
      this.receiveNotification(m)
      return
    }
    if ('result' in m) this.settle(m.id, { result: m.result })
    else if (m.id !== null) this.settle(m.id, fromErrorObject(m.error))
  }

  private receiveRequest(m: RequestMessage): void {
    this.o.logger.debug('rpc request received', {
      event: 'rpc.frame',
      dir: 'in',
      kind: 'request',
      method: m.method,
      rpcId: m.id,
      ...(this.tracePayloads ? { params: m.params } : {}),
    })
    void this.handleRequest(m.id, m.method, m.params, m.meta).catch((error: unknown) => {
      this.o.logger.warn('rpc inbound failed', {
        event: 'rpc.inbound_failed',
        method: m.method,
        rpcId: m.id,
        error: String(error),
      })
    })
  }

  private receiveNotification(m: NotificationMessage): void {
    if (m.method === CANCEL_METHOD) {
      this.inbound.get((jsonValue(m.params) as { id: RpcId } | undefined)?.id ?? -1)?.abort()
      return
    }
    if (this.traceNotifications) {
      this.o.logger.debug('rpc notification received', {
        event: 'rpc.frame',
        dir: 'in',
        kind: 'notification',
        method: m.method,
        ...(this.tracePayloads ? { params: m.params } : {}),
      })
    }
    try {
      this.o.onNotification?.(m.method, m.params)
    } catch (e) {
      const count = (this.notificationFailures.get(m.method) ?? 0) + 1
      this.notificationFailures.set(m.method, count)
      if (count === 1 || count % 100 === 0) {
        this.o.logger.warn('notification handler threw', {
          event: 'rpc.notification.failed',
          method: m.method,
          count,
          error: e,
        })
      }
    }
  }

  private async handleRequest(id: RpcId, method: string, params: unknown, meta: RpcMeta | undefined): Promise<void> {
    const startedAt = Date.now()
    const ac = new AbortController()
    this.inbound.set(id, ac)
    try {
      if (this.o.onRequest === undefined) throw new AppError(SystemErrorCode.methodNotFound, `未知方法 ${method}`)
      const result = await this.o.onRequest(method, params, { id, signal: ac.signal, meta })
      const sent = this.closed === null && this.trySend({ jsonrpc: '2.0', id, result: result ?? null }, 'response')
      this.o.logger.debug('rpc handled', {
        event: 'rpc.handled',
        method,
        rpcId: id,
        durationMs: Date.now() - startedAt,
        status: sent ? 'completed' : 'failed',
      })
    } catch (e) {
      const err = ac.signal.aborted ? new AppError(SystemErrorCode.cancelled, '请求已取消') : toAppError(e)
      if (err.code === SystemErrorCode.internal) {
        this.o.logger.warn('request failed', {
          event: 'rpc.request_failed',
          method,
          rpcId: id,
          durationMs: Date.now() - startedAt,
          error: e,
        })
      }
      this.trySend({ jsonrpc: '2.0', id, error: toErrorObject(err) }, 'error response')
    } finally {
      this.inbound.delete(id)
    }
  }

  private trySend(message: RpcMessage, context: string): boolean {
    if (this.closed !== null) return false
    try {
      this.o.transport.send(message)
      return true
    } catch (error) {
      this.failTransport(context, error)
      return false
    }
  }

  private failTransport(context: string, error: unknown): void {
    const reason = `send failed: ${errorMessageOf(error)}`
    this.o.logger.warn('rpc send failed', { event: 'rpc.send_failed', context, error: String(error) })
    try {
      this.o.transport.close(reason)
    } catch (closeError) {
      this.o.logger.warn('rpc transport close failed', { event: 'rpc.close_failed', error: String(closeError) })
    }
    this.handleClose(reason)
  }

  private handleClose(reason: string): void {
    if (this.closed !== null) return
    this.closed = reason
    for (const ac of this.inbound.values()) ac.abort()
    for (const id of [...this.pending.keys()])
      this.settle(id, new AppError(SystemErrorCode.coreUnavailable, `连接已关闭：${reason}`))
  }
}

export function toErrorObject(e: AppError): ErrorObject {
  const code =
    e.code === SystemErrorCode.methodNotFound ? -32601 : e.code === SystemErrorCode.invalidParams ? -32602 : -32000
  return { code, message: e.message, data: e.toJSON() }
}
export function fromErrorObject(o: ErrorObject): AppError {
  return new AppError(o.data?.code ?? SystemErrorCode.internal, o.message, o.data?.data)
}
