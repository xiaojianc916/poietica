import { AppError, type Disposable, type Logger, SystemErrorCode, toAppError } from '@poietica/foundation'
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
  readonly name: string // 日志用，例如 'ui'、'host→core'、'core'
  readonly transport: Transport
  readonly logger: Logger
  readonly onRequest?: RequestHandler // 未提供：一律回 method_not_found
  readonly onNotification?: NotificationHandler
  readonly defaultTimeoutMs?: number // 默认 30_000
  /** 本地排障用：debug 记录里带上请求/通知的原始 params（默认只记方法、号与耗时） */
  readonly tracePayloads?: boolean
  /** 流式通知很密：默认不逐条记 debug，只有本地排障时打开 */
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
  /** 通知处理器的抛错按方法去重：一类通知坏了不该按条数刷日志 */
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
        this.sendCancel(id)
        this.settle(id, new AppError(SystemErrorCode.cancelled, '请求已取消'))
      }
      const p: Pending = {
        resolve,
        reject,
        timer:
          timeoutMs > 0
            ? setTimeout(() => {
                this.sendCancel(id)
                this.settle(id, new AppError(SystemErrorCode.timeout, `${method} 超时（${timeoutMs}ms）`))
              }, timeoutMs)
            : undefined,
        cleanup: () => opts.signal?.removeEventListener('abort', onAbort),
        method,
        startedAt: Date.now(),
      }
      this.pending.set(id, p)
      opts.signal?.addEventListener('abort', onAbort, { once: true })
      this.o.transport.send({
        jsonrpc: '2.0',
        id,
        method,
        params,
        ...(opts.meta === undefined ? {} : { meta: opts.meta }),
      })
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
    this.o.transport.send({ jsonrpc: '2.0', method, params })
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
    void this.handleRequest(m.id, m.method, m.params, m.meta)
  }

  private receiveNotification(m: NotificationMessage): void {
    if (m.method === CANCEL_METHOD) {
      /* Host 上来自 Core 的载荷是 RawJson（frame-bytes.ts），取值要经过 jsonValue */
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
      if (this.closed === null) this.o.transport.send({ jsonrpc: '2.0', id, result: result ?? null })
      this.o.logger.debug('rpc handled', {
        event: 'rpc.handled',
        method,
        rpcId: id,
        durationMs: Date.now() - startedAt,
        status: 'completed',
      })
    } catch (e) {
      const err = ac.signal.aborted ? new AppError(SystemErrorCode.cancelled, '请求已取消') : toAppError(e)
      /*
       * 非 AppError 一律折成 kernel.internal（铁律 5 的兜底）。折的过程会换掉 Error 实例，
       * 原始 stack 因此必须在这里留下来 —— 否则「handler 里到底哪一行写的裸 Error」就查不到了。
       * 单请求失败不影响连接，按可恢复异常记 warn；error 只留给进程级不可恢复错误。
       */
      if (err.code === SystemErrorCode.internal) {
        this.o.logger.warn('request failed', {
          event: 'rpc.request_failed',
          method,
          rpcId: id,
          durationMs: Date.now() - startedAt,
          error: e,
        })
      }
      if (this.closed === null) this.o.transport.send({ jsonrpc: '2.0', id, error: toErrorObject(err) })
    } finally {
      this.inbound.delete(id)
    }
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
