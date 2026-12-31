import type { CompactionMarkerPayload } from '@poietica/runtime/model'

/**
 * omp 知识 #20：显示经过里，被后一次压缩取代的那份摘要换成了这句占位（session-context.ts 的
 * SUPERSEDED_COMPACTION_SUMMARY，没有导出）。它不是摘要，不能当摘要摆给人看。
 */
export const SUPERSEDED_SUMMARY = '[Superseded compaction summary elided after a newer compaction]'

export interface CompactionMessage {
  readonly role?: string
  readonly summary?: string
  readonly shortSummary?: string
  readonly tokensBefore?: number
  readonly tokensAfter?: number
  readonly method?: string
  readonly warning?: string
}

export function compactionPayloadOf(message: CompactionMessage): CompactionMarkerPayload {
  const summary = message.summary
  const superseded = summary === SUPERSEDED_SUMMARY
  return {
    state: 'completed',
    ...(superseded
      ? { superseded: true as const }
      : {
          ...(typeof summary === 'string' && summary !== '' ? { summary } : {}),
          ...(typeof message.shortSummary === 'string' && message.shortSummary !== ''
            ? { shortSummary: message.shortSummary }
            : {}),
        }),
    ...(isCount(message.tokensBefore) ? { tokensBefore: message.tokensBefore } : {}),
    ...(isCount(message.tokensAfter) ? { tokensAfter: message.tokensAfter } : {}),
    ...(typeof message.method === 'string' && message.method !== '' ? { method: message.method } : {}),
    ...(typeof message.warning === 'string' && message.warning !== '' ? { warning: message.warning } : {}),
  }
}

export interface CompactionEndEvent {
  readonly aborted?: unknown
  readonly skipped?: unknown
  readonly errorMessage?: unknown
  readonly result?: unknown
}

/**
 * 关门那一份载荷；null = 这次其实没压（skipped），那一格该撤掉。
 *
 * `persisted` 是 omp 刚落盘的那条压缩摘要（omp 知识 #20）：有结果时 omp 先写条目、再发 end，所以此刻读得到，
 * 而 tokensAfter 只在条目上（事件里的 CompactionResult 不带它）。读不到就退回事件里的 result。
 */
export function compactionEndPayload(
  event: CompactionEndEvent,
  persisted: CompactionMessage | undefined,
): CompactionMarkerPayload | null {
  const error = typeof event.errorMessage === 'string' && event.errorMessage !== '' ? event.errorMessage : undefined
  if (event.aborted === true) return { state: 'cancelled', ...(error === undefined ? {} : { error }) }
  const result =
    typeof event.result === 'object' && event.result !== null ? (event.result as CompactionMessage) : undefined
  if (result !== undefined) return compactionPayloadOf(persisted ?? result)
  if (error !== undefined) return { state: 'failed', error }
  if (event.skipped === true) return null
  return { state: 'completed' }
}

export function latestCompactionOf<M extends CompactionMessage>(messages: readonly M[]): M | undefined {
  return messages.findLast((message) => message.role === 'compactionSummary')
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}
