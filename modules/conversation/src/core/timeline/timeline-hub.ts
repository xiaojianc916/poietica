import type { Clock } from '@poietica/foundation'
import { randomEpochBase } from '@poietica/foundation'
import type { AgentEvent } from '@poietica/runtime/model'
import type { TimelineEventsNotice, TimelineResetNotice, TimelineService, TimelineSink } from '../../services/timeline'
import { TimelineChannel } from './timeline-channel'

export interface TimelineHubDeps {
  readonly clock: Clock
  readonly epochBase?: number
  readonly emitEvents?: (p: TimelineEventsNotice) => void
  readonly emitReset?: (p: TimelineResetNotice) => void
}

export class TimelineHub implements TimelineService {
  private readonly channels = new Map<string, TimelineChannel>()
  private sink: TimelineSink | undefined
  private next: number

  constructor(private readonly d: TimelineHubDeps) {
    this.next = d.epochBase ?? randomEpochBase()
    if (d.emitEvents !== undefined && d.emitReset !== undefined) {
      this.sink = { events: d.emitEvents, reset: d.emitReset }
    }
  }

  configure(sink: TimelineSink): void {
    this.sink = sink
  }

  private key(threadId: string, agentId: string): string {
    return `${threadId}\u0000${agentId}`
  }

  private channel(threadId: string, agentId: string): TimelineChannel {
    const k = this.key(threadId, agentId)
    let c = this.channels.get(k)
    if (c === undefined) {
      c = new TimelineChannel(this.next++, () => this.next++, this.d.clock, {
        events: (p) => this.sink?.events({ threadId, agentId, ...p }),
        reset: (p) => this.sink?.reset({ threadId, agentId, ...p }),
      })
      this.channels.set(k, c)
    }
    return c
  }

  has(threadId: string, agentId: string): boolean {
    return this.channels.has(this.key(threadId, agentId))
  }

  push(threadId: string, agentId: string, events: readonly AgentEvent[]): void {
    this.channel(threadId, agentId).push(events)
  }

  reset(threadId: string, agentId: string): void {
    this.channel(threadId, agentId).reset()
  }

  position(threadId: string, agentId: string): { epoch: number; seq: number } {
    return this.channel(threadId, agentId).position()
  }

  catchUp(
    threadId: string,
    agentId: string,
    epoch: number,
    sinceSeq: number,
  ): { batches: { seq: number; events: readonly AgentEvent[] }[]; latestSeq: number; complete: boolean } {
    const c = this.channels.get(this.key(threadId, agentId))
    if (c === undefined) return { batches: [], latestSeq: 0, complete: false }
    return c.catchUp(epoch, sinceSeq)
  }

  resetAdvanced(threadId: string): void {
    for (const [k, c] of this.channels) {
      if (k.startsWith(`${threadId}\u0000`) && c.advanced()) c.reset()
    }
  }

  dropHistory(threadId: string): void {
    for (const [k, c] of this.channels) {
      if (k.startsWith(`${threadId}\u0000`)) c.dropHistory()
    }
  }

  disposeThread(threadId: string): void {
    for (const [k, c] of [...this.channels]) {
      if (k.startsWith(`${threadId}\u0000`)) {
        c.dispose()
        this.channels.delete(k)
      }
    }
  }

  dispose(): void {
    for (const c of this.channels.values()) c.dispose()
    this.channels.clear()
  }
}
