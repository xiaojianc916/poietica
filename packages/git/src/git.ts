import { RunError, type RunResult, run, which } from '@poietica/process-kit'
import { GitCommandError, GitNotFoundError, GitRefusedError, NotARepositoryError } from './errors'
import { BRANCH_FORMAT, type BranchEntry, type PorcelainStatus, parseForEachRef, parsePorcelainV2 } from './parse'

export interface GitRunOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  readonly okExitCodes?: readonly number[]
  readonly input?: string
}

export interface Git {
  readonly cwd: string
  run(args: readonly string[], o?: GitRunOptions): Promise<RunResult>
  status(signal?: AbortSignal): Promise<PorcelainStatus | null>
  branches(signal?: AbortSignal): Promise<BranchEntry[]>
}

export interface CreateGitOptions {
  readonly cwd: string
  readonly gitPath?: string
  readonly env?: Readonly<Record<string, string | undefined>>
}

const NOT_A_REPO = /not a git repository/i

function classify(e: RunError, args: readonly string[], cwd: string): Error {
  if (e.reason === 'spawn') return new GitNotFoundError(e.message)
  if (e.reason === 'exit' && NOT_A_REPO.test(e.stderr)) return new NotARepositoryError(`${cwd} 不是 git 仓库`)
  return new GitCommandError(e.reason, args, e.exitCode, e.stderr.slice(0, 2000))
}

export function createGit(o: CreateGitOptions): Git {
  let resolved: string | undefined = o.gitPath
  const gitExe = async (): Promise<string> => {
    if (resolved !== undefined) return resolved
    const found = await which('git', o.env ?? process.env)
    if (found === null) throw new GitNotFoundError('找不到 git，请安装 Git for Windows')
    resolved = found
    return found
  }
  const env = {
    ...(o.env ?? process.env),
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
  }

  const runGit = async (args: readonly string[], ro: GitRunOptions = {}): Promise<RunResult> => {
    const exe = await gitExe()
    const fullArgs = ['-c', 'core.quotepath=false', ...args]
    try {
      return await run(exe, fullArgs, {
        cwd: o.cwd,
        env,
        timeoutMs: ro.timeoutMs ?? 60_000,
        ...(ro.signal === undefined ? {} : { signal: ro.signal }),
        ...(ro.okExitCodes === undefined ? {} : { okExitCodes: ro.okExitCodes }),
        ...(ro.input === undefined ? {} : { input: ro.input }),
      })
    } catch (e) {
      if (!(e instanceof RunError)) throw e
      const classified = classify(e, args, o.cwd)
      if (classified instanceof GitNotFoundError) resolved = o.gitPath
      throw classified
    }
  }

  return {
    cwd: o.cwd,
    run: runGit,
    async status(signal) {
      try {
        const r = await runGit(['status', '--porcelain=v2', '--branch', '-z'], signal === undefined ? {} : { signal })
        return parsePorcelainV2(r.stdout)
      } catch (e) {
        if (e instanceof NotARepositoryError) return null
        throw e
      }
    },
    async branches(signal) {
      const r = await runGit(
        ['for-each-ref', `--format=${BRANCH_FORMAT}`, 'refs/heads'],
        signal === undefined ? {} : { signal },
      )
      return parseForEachRef(r.stdout)
    },
  }
}

export function assertSafeRefName(label: string, value: string): void {
  if (value.trim() === '') throw new GitRefusedError(`${label}不能为空`)
  if (value.startsWith('-')) throw new GitRefusedError(`${label}不能以 - 开头：${value}`)
}
