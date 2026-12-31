import { defineServiceToken } from '@poietica/core-kernel/services'
import type { AgentEvent } from '@poietica/runtime/model'

export interface JournalSegment {
  readonly id: number
  readonly state: 'open' | 'sealed' | 'corrupt'
  readonly startSeq: number
  readonly endSeq: number | null
  readonly events: number
  readonly bytes: number
  readonly issue?: string
}

export interface JournalQueryOptions {
  readonly threadId?: string
  readonly agentId?: string
  readonly fields?: Readonly<Record<string, string | number | boolean>>
  readonly limit?: number
}

export interface JournaledEvent {
  readonly threadId: string
  readonly event: AgentEvent
}

export interface JournalIntegrity {
  readonly ok: boolean
  readonly gaps: readonly number[]
  readonly segments: readonly JournalSegment[]
  readonly corruptSegments: readonly number[]
}

export interface JournalService {
  append(threadId: string, agentId: string, events: readonly AgentEvent[]): number
  appendAndStamp(threadId: string, agentId: string, events: readonly AgentEvent[]): readonly AgentEvent[]
  read(threadId: string, agentId: string, afterSeq: number, limit?: number): readonly AgentEvent[]
  readTyped(
    threadId: string,
    agentId: string,
    types: readonly AgentEvent['type'][],
    limit?: number,
  ): readonly AgentEvent[]
  query(types: readonly AgentEvent['type'][], options?: JournalQueryOptions): readonly JournaledEvent[]
  latestSeq(threadId: string, agentId: string): number
  integrity(threadId: string, agentId: string): JournalIntegrity
  clear(threadId: string): number
}

export const JournalServiceToken = defineServiceToken<JournalService>('journal', 'JournalService')
