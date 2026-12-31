export const RETRY_NOTICE_SOURCE = 'auto_retry'

export type RetryNoticeState = 'running' | 'recovered' | 'failed' | 'cancelled'

export interface RetryNotice {
  readonly state: RetryNoticeState
  readonly attempt: number
  readonly maxAttempts: number
  readonly errors: readonly string[]
}

const STATES: ReadonlySet<string> = new Set<RetryNoticeState>(['running', 'recovered', 'failed', 'cancelled'])

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

export function retryNoticeOf(frame: { readonly source?: string; readonly detail?: unknown }): RetryNotice | null {
  if (frame.source !== RETRY_NOTICE_SOURCE || typeof frame.detail !== 'object' || frame.detail === null) return null
  const retry = (frame.detail as { readonly retry?: unknown }).retry
  if (typeof retry !== 'object' || retry === null) return null
  const { attempt, errors, maxAttempts, state } = retry as Record<string, unknown>
  if (typeof state !== 'string' || !STATES.has(state) || !isCount(attempt) || !isCount(maxAttempts)) return null
  if (!Array.isArray(errors) || !errors.every((error) => typeof error === 'string')) return null
  return { state: state as RetryNoticeState, attempt, maxAttempts, errors }
}
