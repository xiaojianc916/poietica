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
