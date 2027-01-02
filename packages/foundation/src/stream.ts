import type { Clock } from './clock'
import type { Disposable } from './disposable'

export interface StreamBatch<T> {
  readonly seq: number
  readonly items: readonly T[]
}

export interface StreamSink<T> {
  batch(p: { readonly epoch: number; readonly seq: number; readonly items: readonly T[] }): void
  reset(p: { readonly epoch: number }): void
}

export interface StreamChannelOptions<T> {
  readonly sink: StreamSink<T>
  readonly batchWindowMs?: number
  readonly ringCapacity?: number
  readonly maxChars?: number
  readonly coalesce?: (pending: readonly T[]) => readonly T[]
  readonly sizeOf?: (items: readonly T[]) => number
}

interface RingEntry<T> {
  readonly seq: number
  readonly items: readonly T[]
  readonly chars: number
}

export const DEFAULT_BATCH_WINDOW_MS = 16
export const DEFAULT_RING_CAPACITY = 2_000
export const DEFAULT_RING_MAX_CHARS = 8_000_000

export class StreamChannel<T> implements Disposable {
  private seq = 0
  private pending: T[] = []
  private timer: Disposable | undefined
  private ring: (RingEntry<T> | undefined)[] = []
  private ringHead = 0
  private ringCount = 0
  private ringChars = 0
  private readonly batchWindowMs: number
  private readonly ringCapacity: number
  private readonly maxChars: number
  private readonly sizeOf: (items: readonly T[]) => number
  private readonly coalesce: (pending: readonly T[]) => readonly T[]
  private readonly sink: StreamSink<T>

  constructor(
    private epoch: number,
    private readonly nextEpoch: () => number,
    private readonly clock: Clock,
    options: StreamChannelOptions<T>,
  ) {
    this.sink = options.sink
    this.batchWindowMs = options.batchWindowMs ?? DEFAULT_BATCH_WINDOW_MS
    this.ringCapacity = options.ringCapacity ?? DEFAULT_RING_CAPACITY
    this.maxChars = options.maxChars ?? DEFAULT_RING_MAX_CHARS
    this.sizeOf = options.sizeOf ?? ((items) => JSON.stringify(items).length)
    this.coalesce = options.coalesce ?? ((items) => items)
  }

  currentEpoch(): number {
    return this.epoch
  }

  advanced(): boolean {
    return this.seq > 0 || this.pending.length > 0
  }

  push(items: readonly T[]): void {
    if (items.length === 0) return
    for (const item of items) this.pending.push(item)
    this.timer ??= this.clock.setTimeout(() => {
      this.emit()
    }, this.batchWindowMs)
  }

  flush(): void {
    this.emit()
  }

  position(): { readonly epoch: number; readonly seq: number } {
    this.flush()
    return { epoch: this.epoch, seq: this.seq }
  }

  catchUp(
    epoch: number,
    sinceSeq: number,
  ): {
    readonly batches: readonly StreamBatch<T>[]
    readonly latestSeq: number
    readonly complete: boolean
  } {
    this.flush()
    if (epoch !== this.epoch) return { batches: [], latestSeq: this.seq, complete: false }
    const first = this.ringCount === 0 ? undefined : this.ring[this.ringHead]
    if (sinceSeq < this.seq && (first === undefined || first.seq > sinceSeq + 1)) {
      return { batches: [], latestSeq: this.seq, complete: false }
    }
    const batches: StreamBatch<T>[] = []
    const ring = this.ring
    const capacity = ring.length
    for (let index = 0; index < this.ringCount; index += 1) {
      const position = this.ringHead + index
      const entry = ring[position < capacity ? position : position - capacity]
      if (entry !== undefined && entry.seq > sinceSeq) batches.push({ seq: entry.seq, items: entry.items })
    }
    return { batches, latestSeq: this.seq, complete: true }
  }

  reset(): void {
    this.discard()
    this.epoch = this.nextEpoch()
    this.seq = 0
    this.sink.reset({ epoch: this.epoch })
  }

  dropHistory(): void {
    this.flush()
    this.ring = []
    this.ringHead = 0
    this.ringCount = 0
    this.ringChars = 0
  }

  dispose(): void {
    this.discard()
  }

  private emit(): void {
    this.timer?.dispose()
    this.timer = undefined
    if (this.pending.length === 0) return
    const items = this.coalesce(this.pending)
    this.pending = []
    const entry: RingEntry<T> = { seq: ++this.seq, items, chars: this.sizeOf(items) }
    this.appendRing(entry)
    this.sink.batch({ epoch: this.epoch, seq: entry.seq, items: entry.items })
  }

  private appendRing(entry: RingEntry<T>): void {
    if (this.ringCount === this.ring.length) {
      if (this.ring.length < this.ringCapacity) this.growRing()
      else this.evictRing()
    }
    this.ring[(this.ringHead + this.ringCount) % this.ring.length] = entry
    this.ringCount += 1
    this.ringChars += entry.chars
    while (this.ringCount > this.ringCapacity || (this.ringChars > this.maxChars && this.ringCount > 1)) {
      this.evictRing()
    }
  }

  private growRing(): void {
    const previous = this.ring.length
    const target = Math.max(1, Math.min(this.ringCapacity, previous === 0 ? 64 : previous * 2))
    const next: (RingEntry<T> | undefined)[] = new Array(target)
    for (let index = 0; index < this.ringCount; index += 1) {
      next[index] = this.ring[(this.ringHead + index) % previous]
    }
    this.ring = next
    this.ringHead = 0
  }

  private evictRing(): void {
    if (this.ringCount === 0) return
    const removed = this.ring[this.ringHead]
    this.ring[this.ringHead] = undefined
    this.ringHead = (this.ringHead + 1) % this.ring.length
    this.ringCount -= 1
    this.ringChars -= removed?.chars ?? 0
  }

  private discard(): void {
    this.timer?.dispose()
    this.timer = undefined
    this.pending = []
    this.ring = []
    this.ringHead = 0
    this.ringCount = 0
    this.ringChars = 0
  }
}

export function randomEpochBase(): number {
  return 1 + Math.floor(Math.random() * 2 ** 40)
}
