import { isAppError, SystemErrorCode } from '@poietica/foundation'
import { CORE_EXIT_CODES } from '@poietica/runtime/layout'
import { DataTooNewError, MigrationError } from '@poietica/storage/sqlite'

export function coreStartFailureExitCode(error: unknown): number {
  if (error instanceof DataTooNewError) return CORE_EXIT_CODES.dataTooNew
  if (error instanceof MigrationError) return CORE_EXIT_CODES.startFailed

  if (isAppError(error)) {
    const code: string = error.code
    if (
      code === SystemErrorCode.moduleGraphInvalid ||
      code === SystemErrorCode.startupFailed ||
      code === SystemErrorCode.unhandledMethod ||
      code === SystemErrorCode.contractInvalid ||
      code === SystemErrorCode.tableAccessDenied
    ) {
      return CORE_EXIT_CODES.startFailed
    }
  }

  return CORE_EXIT_CODES.crashed
}
