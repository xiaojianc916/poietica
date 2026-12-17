export type WorkBuddyClientErrorCode =
  | 'not_signed_in'
  | 'login_failed'
  | 'api_key_invalid'
  | 'usage_failed'
  | 'checkin_failed'
  | 'models_failed'
  | 'request_failed'

export class WorkBuddyClientError extends Error {
  constructor(
    readonly code: WorkBuddyClientErrorCode,
    message: string,
    options?: { readonly cause?: unknown },
  ) {
    super(message, options)
    this.name = 'WorkBuddyClientError'
  }
}
