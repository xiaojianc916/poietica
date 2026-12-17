import { AppError, isAppError, SystemErrorCode } from '@poietica/foundation'
import { EngineErrorCode } from '@poietica/runtime-protocol'

export function toEngineError(error: unknown): AppError {
  if (isAppError(error)) return error
  const candidate = error as {
    name?: string
    message?: string
    provider?: string
    status?: unknown
    statusCode?: unknown
  }
  const message = typeof candidate?.message === 'string' ? candidate.message : String(error)
  if (candidate?.name === 'AgentBusyError') return new AppError(EngineErrorCode.busy, message)
  if (/no api key|api key.*not (set|configured)|not configured|missing credentials|尚未配置/i.test(message)) {
    const provider = typeof candidate.provider === 'string' ? candidate.provider : undefined
    return new AppError(
      EngineErrorCode.providerNotConfigured,
      message,
      provider === undefined ? undefined : { provider },
    )
  }
  if (/model not found|unknown model|no such model|找不到.*模型/i.test(message)) {
    return new AppError(EngineErrorCode.modelNotFound, message)
  }
  const status = statusOf(candidate)
  if (
    status !== undefined ||
    /rate limit|timed? ?out|timeout|ECONNRESET|socket hang up|overloaded|429|5\d\d/i.test(message)
  ) {
    return new AppError(EngineErrorCode.upstream, message, status === undefined ? undefined : { status })
  }
  return new AppError(SystemErrorCode.internal, message)
}

function statusOf(candidate: { status?: unknown; statusCode?: unknown }): number | undefined {
  if (typeof candidate.statusCode === 'number') return candidate.statusCode
  return typeof candidate.status === 'number' ? candidate.status : undefined
}

export interface TurnOutcome {
  readonly outcome: 'completed' | 'cancelled' | 'failed'
  readonly message: string | null
}

export function outcomeOf(last: { stopReason?: string; errorMessage?: string } | undefined): TurnOutcome {
  const reason = last?.stopReason
  if (reason === 'aborted') return { outcome: 'cancelled', message: null }
  if (reason === 'error') return { outcome: 'failed', message: last?.errorMessage ?? '模型服务返回错误' }
  return { outcome: 'completed', message: null }
}
