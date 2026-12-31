import type { RetryNotice, RetryNoticeState } from '@poietica/runtime/model'

const CANCELLED = 'Retry cancelled'

const OVER_WAIT = /^Provider requested (\d+)ms wait, exceeds retry\.maxDelayMs \((\d+)ms\)\. Original error: ([\s\S]*)$/

function durationOf(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  if (seconds >= 3600) return `${String(Math.round(seconds / 360) / 10)} 小时`
  if (seconds >= 60) return `${String(Math.round(seconds / 6) / 10)} 分钟`
  return `${String(seconds)} 秒`
}

export function retryErrorText(raw: string): string {
  const text = raw.trim()
  const over = OVER_WAIT.exec(text)
  if (over === null) return text
  const asked = durationOf(Number(over[1]))
  const limit = durationOf(Number(over[2]))
  return `服务商要求等待 ${asked}，超过重试间隔上限（${limit}），不再重试。原始报错：${over[3] ?? ''}`
}

export function retryEndState(success: boolean, finalError: string): RetryNoticeState {
  if (success) return 'recovered'
  return finalError.trim() === CANCELLED ? 'cancelled' : 'failed'
}

export function retryMessageOf(notice: RetryNotice): string {
  switch (notice.state) {
    case 'running':
      return `正在重试 ${String(notice.attempt)}/${String(notice.maxAttempts)}`
    case 'recovered':
      return '重试成功'
    case 'cancelled':
      return '已停止重试'
    case 'failed': {
      const last = notice.errors.at(-1)
      const head = notice.attempt > 0 ? `重试 ${String(notice.attempt)} 次仍失败` : '请求失败'
      return last === undefined ? head : `${head}：${last}`
    }
  }
}

export function retryStartOf(event: Record<string, unknown>): {
  readonly attempt: number
  readonly maxAttempts: number
  readonly error: string
} {
  return {
    attempt: countOf(event.attempt),
    maxAttempts: countOf(event.maxAttempts),
    error: typeof event.errorMessage === 'string' ? event.errorMessage : '',
  }
}

export function retryEndOf(event: Record<string, unknown>): {
  readonly success: boolean
  readonly attempt: number
  readonly finalError: string
} {
  return {
    success: event.success === true,
    attempt: countOf(event.attempt),
    finalError: typeof event.finalError === 'string' ? event.finalError : '',
  }
}

function countOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}
