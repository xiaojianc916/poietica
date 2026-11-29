import { createId, type Disposable, type Logger } from '@poietica/foundation'
import type { RpcChannel, RpcPeer } from '@poietica/rpc'

export interface UiChannel extends RpcChannel {
  dispatch(method: string, params: unknown): void
}

export function createUiChannel(peer: RpcPeer, logger: Logger): UiChannel {
  const listeners = new Map<string, Set<(params: unknown) => void>>()
  /* 监听器抛错按通知名去重：一类通知坏了不该按条数刷日志（timeline 增量就是通知） */
  const failures = new Map<string, number>()
  return {
    request: (method, params, opts) =>
      peer.request(method, params, {
        timeoutMs: opts.timeoutMs,
        ...(opts.signal === undefined ? {} : { signal: opts.signal }),
        meta: { traceId: createId(), origin: 'ui' },
      }),
    subscribe(name, listener): Disposable {
      const set = listeners.get(name) ?? new Set()
      listeners.set(name, set)
      set.add(listener)
      return {
        dispose: () => {
          set.delete(listener)
        },
      }
    },
    dispatch(method, params) {
      for (const l of [...(listeners.get(method) ?? [])]) {
        try {
          l(params)
        } catch (e) {
          const count = (failures.get(method) ?? 0) + 1
          failures.set(method, count)
          if (count === 1 || count % 100 === 0) {
            logger.warn('通知监听器抛错', {
              event: 'ui.notification.listener_failed',
              method,
              count,
              error: e,
            })
          }
        }
      }
    },
  }
}
