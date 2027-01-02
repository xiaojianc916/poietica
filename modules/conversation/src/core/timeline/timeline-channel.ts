import type { Clock, Disposable } from '@poietica/foundation'
import { StreamChannel } from '@poietica/foundation'
import type { AgentEvent } from '@poietica/runtime/model'

export {
  DEFAULT_BATCH_WINDOW_MS as BATCH_WINDOW_MS,
  DEFAULT_RING_CAPACITY as RING_CAPACITY,
  DEFAULT_RING_MAX_CHARS as RING_MAX_CHARS,
} from '@poietica/foundation'

export const TOOL_UPDATE_INTERVAL_MS = 100

export const frameKey = (frameId: string): string => `f\u0000${frameId}`

type ToolEvent = Extract<AgentEvent, { type: 'item.started' }>

export interface ChannelSink {
  events(p: { epoch: number; seq: number; events: readonly AgentEvent[] }): void
  reset(p: { epoch: number }): void
}

export class TimelineChannel {
  private readonly stream: StreamChannel<AgentEvent>
  private readonly running = new Set<string>()
  private readonly held = new Map<string, ToolEvent>()
  private heldTimer: Disposable | undefined

  constructor(
    epoch: number,
    nextEpoch: () => number,
    private readonly clock: Clock,
    sink: ChannelSink,
  ) {
    this.stream = new StreamChannel(epoch, nextEpoch, clock, {
      sink: {
        batch: (p) => sink.events({ epoch: p.epoch, seq: p.seq, events: p.items }),
        reset: (p) => sink.reset({ epoch: p.epoch }),
      },
      coalesce: coalesceDeltas,
      sizeOf: charsOfEvents,
    })
  }

  currentEpoch(): number {
    return this.stream.currentEpoch()
  }

  advanced(): boolean {
    return this.stream.advanced() || this.held.size > 0
  }

  push(events: readonly AgentEvent[]): void {
    if (events.length === 0) return
    let accepted: AgentEvent[] | undefined
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index] as AgentEvent
      const kept = this.accept(event)
      if (accepted !== undefined) {
        if (kept !== undefined) accepted.push(kept)
        continue
      }
      if (kept !== event) {
        accepted = events.slice(0, index)
        if (kept !== undefined) accepted.push(kept)
      }
    }
    this.stream.push(accepted ?? events)
  }

  flush(): void {
    this.releaseHeld()
    this.stream.flush()
  }

  position(): { epoch: number; seq: number } {
    this.flush()
    return this.stream.position()
  }

  catchUp(
    epoch: number,
    sinceSeq: number,
  ): { batches: { seq: number; events: readonly AgentEvent[] }[]; latestSeq: number; complete: boolean } {
    const caught = this.stream.catchUp(epoch, sinceSeq)
    return {
      batches: caught.batches.map((batch) => ({ seq: batch.seq, events: batch.items })),
      latestSeq: caught.latestSeq,
      complete: caught.complete,
    }
  }

  reset(): void {
    this.discardHeld()
    this.stream.reset()
  }

  dropHistory(): void {
    this.flush()
    this.stream.dropHistory()
  }

  dispose(): void {
    this.discardHeld()
    this.stream.dispose()
  }

  private accept(event: AgentEvent): AgentEvent | undefined {
    if (event.type === 'item.removed') this.releaseHeld()
    if (event.type === 'item.started' && event.frame.kind === 'tool') {
      const key = frameKey(event.frame.frameId)
      if (event.frame.state === 'running' && this.running.has(key)) {
        this.held.set(key, event)
        this.heldTimer ??= this.clock.setTimeout(() => {
          this.releaseHeld()
          this.stream.flush()
        }, TOOL_UPDATE_INTERVAL_MS)
        return undefined
      }
      this.held.delete(key)
      if (event.frame.state === 'running') this.running.add(key)
      else this.running.delete(key)
    }
    if (event.type === 'item.completed' || event.type === 'item.failed') {
      const key = frameKey(event.frame.frameId)
      this.held.delete(key)
      this.running.delete(key)
    }
    return event
  }

  private releaseHeld(): void {
    this.heldTimer?.dispose()
    this.heldTimer = undefined
    if (this.held.size === 0) return
    this.stream.push([...this.held.values()])
    this.held.clear()
  }

  private discardHeld(): void {
    this.heldTimer?.dispose()
    this.heldTimer = undefined
    this.held.clear()
    this.running.clear()
  }
}

function coalesceDeltas(events: readonly AgentEvent[]): readonly AgentEvent[] {
  const out: AgentEvent[] = []
  let index = 0
  while (index < events.length) {
    const first = events[index] as AgentEvent
    if (!isAppendDelta(first)) {
      out.push(first)
      index += 1
      continue
    }
    let end = index
    let last = first
    let parts: string[] | undefined
    while (end + 1 < events.length) {
      const next = events[end + 1] as AgentEvent
      if (
        !isAppendDelta(next) ||
        next.frameId !== first.frameId ||
        next.channel !== first.channel ||
        next.offset !== last.offset + (last.text as string).length
      ) {
        break
      }
      if (parts === undefined) parts = [first.text as string]
      parts.push(next.text as string)
      last = next
      end += 1
    }
    out.push(parts === undefined ? first : { ...first, text: parts.join('') })
    index = end + 1
  }
  return out
}

function isAppendDelta(event: AgentEvent): event is Extract<AgentEvent, { type: 'item.delta' }> & {
  readonly offset: number
  readonly text: string
} {
  return event.type === 'item.delta' && event.offset !== undefined && event.text !== undefined
}

function charsOfEvents(events: readonly AgentEvent[]): number {
  let total = 0
  for (const event of events) total += jsonChars(event)
  return total
}

function jsonChars(value: unknown): number {
  if (typeof value === 'string') return value.length + 2
  if (value === null || typeof value !== 'object') return primitiveChars(value)
  return Array.isArray(value) ? arrayChars(value) : objectChars(value as Record<string, unknown>)
}

function primitiveChars(value: unknown): number {
  return typeof value === 'number' || typeof value === 'boolean' ? 8 : 0
}

function omitted(value: unknown): boolean {
  return value === undefined || typeof value === 'function' || typeof value === 'symbol'
}

function arrayChars(items: readonly unknown[]): number {
  let total = 2
  for (const item of items) {
    if (!omitted(item)) total += jsonChars(item) + 1
  }
  return total
}

function objectChars(record: Record<string, unknown>): number {
  let total = 2
  for (const key in record) {
    const item = record[key]
    if (omitted(item)) continue
    total += key.length + 4 + jsonChars(item)
  }
  return total
}
