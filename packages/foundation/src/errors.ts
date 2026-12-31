import { z } from 'zod'

export class AppError extends Error {
  override readonly name = 'AppError'
  constructor(
    readonly code: string,
    message: string,
    readonly data?: Readonly<Record<string, unknown>>,
  ) {
    super(message)
  }
  toJSON(): SerializedAppError {
    return { code: this.code, message: this.message, ...(this.data === undefined ? {} : { data: this.data }) }
  }
}

export const SerializedAppError = z.object({
  code: z.string(),
  message: z.string(),
  data: z.record(z.string(), z.unknown()).optional(),
})
export type SerializedAppError = z.infer<typeof SerializedAppError>

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error
  if (error instanceof Error) return new AppError(SystemErrorCode.internal, error.message)
  return new AppError(SystemErrorCode.internal, String(error))
}

export function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const SystemErrorCode = {
  invalidParams: 'kernel.invalid_params',
  methodNotFound: 'kernel.method_not_found',
  notFound: 'kernel.not_found',
  conflict: 'kernel.conflict',
  cancelled: 'kernel.cancelled',
  timeout: 'kernel.timeout',
  coreUnavailable: 'kernel.core_unavailable',
  coreRestarted: 'kernel.core_restarted',
  dataRootInvalid: 'kernel.data_root_invalid',
  moduleGraphInvalid: 'kernel.module_graph_invalid',
  startupFailed: 'kernel.startup_failed',
  unhandledMethod: 'kernel.unhandled_method',
  serviceAccessDenied: 'kernel.service_access_denied',
  tableAccessDenied: 'kernel.table_access_denied',
  protocolMismatch: 'kernel.protocol_mismatch',
  contractInvalid: 'kernel.contract_invalid',
  io: 'kernel.io_error',
  dataReadOnly: 'kernel.data_read_only',
  internal: 'kernel.internal',
} as const
export type SystemErrorCode = (typeof SystemErrorCode)[keyof typeof SystemErrorCode]
