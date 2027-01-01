export class GitNotFoundError extends Error {
  override readonly name = 'GitNotFoundError'
}

export class NotARepositoryError extends Error {
  override readonly name = 'NotARepositoryError'
}

export class GitCommandError extends Error {
  override readonly name = 'GitCommandError'
  constructor(
    readonly reason: 'exit' | 'timeout' | 'aborted',
    readonly args: readonly string[],
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(
      `git ${args.join(' ')} 失败（${reason}${exitCode === null ? '' : `，退出码 ${exitCode}`}）：${stderr.slice(0, 300)}`,
    )
  }
}

export class GitRefusedError extends Error {
  override readonly name = 'GitRefusedError'
}
export type WorktreeErrorCode =
  | 'WORKTREE_INVALID_ARGUMENT'
  | 'WORKTREE_ALREADY_EXISTS'
  | 'WORKTREE_LOCKED'
  | 'WORKTREE_NOT_FOUND'
  | 'WORKTREE_NOT_ENTERED'
  | 'WORKTREE_COMMAND_FAILED'
  | 'WORKTREE_OUTPUT_TOO_LARGE'
  | 'WORKTREE_TIMEOUT'
  | 'WORKTREE_HOST_UNSUPPORTED'
  | 'WORKTREE_UNAVAILABLE'
  | 'WORKTREE_NOT_A_CHECKOUT'
  | 'WORKTREE_SESSION_STARTED'
  | 'WORKTREE_SESSION_BUSY'
  | 'WORKTREE_NOT_WAITING'
  | 'WORKTREE_NO_SESSION_WORKTREE'

export class WorktreeError extends Error {
  override readonly name = 'WorktreeError'
  constructor(
    message: string,
    readonly code: WorktreeErrorCode,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}
