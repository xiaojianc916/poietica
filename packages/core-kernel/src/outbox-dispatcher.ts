import { type Clock, Deferred, type Logger } from '@poietica/foundation'
import type { OutboxService } from './outbox'

export interface OutboxHandler {
  readonly topic: string
  handle(payload: unknown): void | Promise<void>
}

export interface OutboxDispatcherOptions {
  readonly outbox: OutboxService
  readonly handlers: readonly OutboxHandler[]
  readonly logger: Logger
  readonly clock: Clock
  readonly intervalMs?: number
  readonly batchSize?: number
  readonly leaseMs?: number
  readonly retryDelayMs?: number
}

export interface OutboxDispatcher {
  start(): void
  stop(): Promise<void>
  tick(): Promise<number>
}

export function createOutboxDispatcher(o: OutboxDispatcherOptions): OutboxDispatcher {
  const handlers = new Map<string, OutboxHandler[]>()
  for (const handler of o.handlers) {
    const held = handlers.get(handler.topic) ?? []
    held.push(handler)
    handlers.set(handler.topic, held)
  }
  let timer: { dispose(): void } | undefined
  let running = false
  let idle: Deferred<void> | undefined

  const deliver = async (record: { id: number; topic: string; payload: unknown }): Promise<void> => {
    const registered = handlers.get(record.topic)
    if (registered === undefined || registered.length === 0) {
      o.outbox.fail(record.id, `没有注册 outbox handler：${record.topic}`, o.retryDelayMs ?? 30_000)
      return
    }
    try {
      for (const handler of registered) await handler.handle(record.payload)
      o.outbox.complete(record.id)
    } catch (error) {
      o.outbox.fail(record.id, Error.isError(error) ? error.message : String(error), o.retryDelayMs ?? 30_000)
      o.logger.warn('outbox handler failed', {
        event: 'core.outbox.handler_failed',
        topic: record.topic,
        id: record.id,
        error,
      })
    }
  }

  const tick = async (): Promise<number> => {
    if (running) return 0
    running = true
    try {
      const batch = o.outbox.claim(o.batchSize ?? 20, o.leaseMs ?? 30_000)
      for (const record of batch) await deliver(record)
      return batch.length
    } finally {
      running = false
      idle?.resolve()
      idle = undefined
    }
  }

  return {
    start() {
      if (timer !== undefined) return
      timer = o.clock.setInterval(() => void tick(), o.intervalMs ?? 250)
    },
    async stop() {
      timer?.dispose()
      timer = undefined
      if (!running) return
      idle = new Deferred<void>()
      await idle.promise
    },
    tick,
  }
}
