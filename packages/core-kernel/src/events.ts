import { AppError, type Disposable, type Logger, SystemErrorCode } from '@poietica/foundation'
import type { CoreEvent } from './events-def'

export { type CoreEvent, defineCoreEvent } from './events-def'

export interface CoreEventBus {
  emit<T>(event: CoreEvent<T>, payload: T): void
  on<T>(event: CoreEvent<T>, handler: (payload: T) => void | Promise<void>): Disposable
}

export interface EventHub {
  scoped(moduleId: string, dependsOn: readonly string[], logger: Logger): CoreEventBus
}

interface Entry {
  readonly moduleId: string
  readonly fn: (p: unknown) => void | Promise<void>
  readonly logger: Logger
}

export function createEventHub(): EventHub {
  const handlers = new Map<CoreEvent<unknown>, Set<Entry>>()
  const failures = new Map<string, number>()
  return {
    scoped(moduleId, dependsOn, logger) {
      const allowed = new Set([moduleId, ...dependsOn])
      const report = (h: Entry, name: string, kind: 'rejected' | 'threw', error: unknown): void => {
        const count = (failures.get(name) ?? 0) + 1
        failures.set(name, count)
        if (count === 1 || count % 100 === 0) {
          h.logger.warn('event handler failed', {
            event: 'core.event_handler.failed',
            coreEvent: name,
            kind,
            count,
            error,
          })
        }
      }
      return {
        emit(event, payload) {
          if (event.ownerModule !== moduleId) {
            throw new AppError(
              SystemErrorCode.serviceAccessDenied,
              `${moduleId} 不能发出属于 ${event.ownerModule} 的事件 ${event.name}`,
            )
          }
          for (const h of [...(handlers.get(event as CoreEvent<unknown>) ?? [])]) {
            try {
              const r = h.fn(payload)
              if (r instanceof Promise) {
                r.catch((e: unknown) => report(h, event.name, 'rejected', e))
              }
            } catch (e) {
              report(h, event.name, 'threw', e)
            }
          }
        },
        on(event, fn) {
          if (!allowed.has(event.ownerModule)) {
            throw new AppError(
              SystemErrorCode.serviceAccessDenied,
              `${moduleId} 订阅 ${event.ownerModule}.${event.name} 前必须在 dependsOn 中声明 '${event.ownerModule}'`,
            )
          }
          const set = handlers.get(event as CoreEvent<unknown>) ?? new Set<Entry>()
          handlers.set(event as CoreEvent<unknown>, set)
          const entry: Entry = { moduleId, fn: fn as (p: unknown) => void | Promise<void>, logger }
          set.add(entry)
          return {
            dispose: () => {
              set.delete(entry)
            },
          }
        },
      }
    },
  }
}
