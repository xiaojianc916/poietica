import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppError, type Logger } from '@poietica/foundation'
import { pathKey } from '@poietica/foundation/platform'
import { RunError, type RunOptions, type RunResult, run, which } from '@poietica/process-kit'

export interface ShadowRepo {
  readonly root: string
  readonly dir: string
  readonly commonDir: string | null
}

export interface ShadowStoreOptions {
  readonly dir: string
  readonly gitPath?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly logger?: Logger
  readonly timeoutMs: number
  readonly staleLockMs: number
  readonly maxCachedRepos: number
}

export interface ShadowStore {
  open(workspaceRoot: string): Promise<ShadowRepo | null>
  serialize<T>(key: string, task: () => Promise<T>): Promise<T>
  git(repo: ShadowRepo, args: readonly string[], options?: ShadowGitOptions): Promise<RunResult>
  dropStaleLock(repo: ShadowRepo): Promise<void>
  excludeUntracked(repo: ShadowRepo, paths: readonly string[]): Promise<void>
}

interface ShadowGitOptions {
  readonly okExitCodes?: readonly number[]
  readonly maxOutputBytes?: number
  readonly cwd?: string
}

interface GitLocation {
  readonly gitDir: string
  readonly commonDir: string
}

const GIT_CONFIG = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.quotepath=false'] as const

function normalizeRoot(workspaceRoot: string): string {
  return pathKey(path.resolve(workspaceRoot))
}

function samePath(left: string, right: string): boolean {
  return normalizeRoot(left) === normalizeRoot(right)
}

function toPosix(value: string): string {
  return value.split(path.sep).join('/')
}

function insideRelative(root: string, target: string): string | null {
  const relative = toPosix(path.relative(root, target))
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return null
  return relative
}

function escapeExcludePattern(value: string): string {
  return value.replace(/([*?[\\!#])/g, '\\$1')
}

function gitFailure(error: unknown, args: readonly string[]): AppError {
  if (error instanceof AppError) return error
  if (error instanceof RunError) {
    return new AppError('checkpoints.git_failed', `git ${args[0] ?? ''} 失败：${error.message}`, {
      exitCode: error.exitCode,
      stderr: error.stderr.slice(0, 2000),
    })
  }
  return new AppError('checkpoints.git_failed', Error.isError(error) ? error.message : String(error))
}

function withoutGitEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  const next: Record<string, string | undefined> = { ...env }
  delete next.GIT_DIR
  delete next.GIT_WORK_TREE
  delete next.GIT_INDEX_FILE
  return next
}

export function createShadowStore(o: ShadowStoreOptions): ShadowStore {
  const baseEnv = withoutGitEnv(o.env ?? process.env)
  let resolvedGit = o.gitPath
  const repos = new Map<string, ShadowRepo>()
  const opening = new Map<string, Promise<ShadowRepo | null>>()
  const initLocks = new Map<string, Promise<void>>()
  const tails = new Map<string, Promise<unknown>>()

  const gitExe = async (): Promise<string> => {
    if (resolvedGit !== undefined) return resolvedGit
    const found = await which('git', o.env ?? process.env)
    if (found === null) throw new AppError('checkpoints.git_failed', '找不到 git，请安装 Git for Windows')
    resolvedGit = found
    return found
  }

  const shadowKey = (workspaceRoot: string): string =>
    new Bun.CryptoHasher('sha1').update(normalizeRoot(workspaceRoot)).digest('hex').slice(0, 20)

  const shadowDirOf = (workspaceRoot: string): string => path.join(o.dir, shadowKey(workspaceRoot))

  const runRaw = async (
    args: readonly string[],
    environment: Readonly<Record<string, string | undefined>>,
    options: { readonly cwd: string; readonly timeoutMs?: number },
  ): Promise<RunResult> => {
    const exe = await gitExe()
    return await run(exe, args, {
      cwd: options.cwd,
      env: environment,
      timeoutMs: options.timeoutMs ?? o.timeoutMs,
      maxOutputBytes: 16 * 1024 * 1024,
    })
  }

  const git = async (repo: ShadowRepo, args: readonly string[], options: ShadowGitOptions = {}): Promise<RunResult> => {
    const exe = await gitExe()
    const env = {
      ...baseEnv,
      GIT_DIR: repo.dir,
      GIT_WORK_TREE: repo.root,
      GIT_INDEX_FILE: path.join(repo.dir, 'index'),
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_LITERAL_PATHSPECS: '1',
    }
    const runOptions: RunOptions = {
      cwd: options.cwd ?? repo.root,
      env,
      timeoutMs: o.timeoutMs,
      maxOutputBytes: options.maxOutputBytes ?? 16 * 1024 * 1024,
      ...(options.okExitCodes === undefined ? {} : { okExitCodes: options.okExitCodes }),
    }
    try {
      return await run(exe, [...GIT_CONFIG, ...args], runOptions)
    } catch (error) {
      throw gitFailure(error, args)
    }
  }

  const discoverGit = async (root: string): Promise<GitLocation | null> => {
    const result = await runRaw(
      ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'],
      { ...baseEnv, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
      { cwd: root, timeoutMs: Math.min(o.timeoutMs, 10_000) },
    ).catch(() => null)
    if (result === null) return null
    const lines = result.stdout.trim().split(/\r?\n/)
    if (lines.length < 3) return null
    const [topLevel = '', gitDir = '', commonDir = ''] = lines
    if (!samePath(path.resolve(topLevel), path.resolve(root))) return null
    if (gitDir === '' || commonDir === '') return null
    return { gitDir: path.resolve(gitDir), commonDir: path.resolve(commonDir) }
  }

  const shadowExclusions = (root: string, shadowDir: string): string => {
    const lines = ['/.git']
    const dataRel = insideRelative(root, o.dir)
    const shadowRel = insideRelative(root, shadowDir)
    const excluded = dataRel !== null ? dataRel : shadowRel
    if (excluded !== null) lines.push(`/${escapeExcludePattern(excluded)}/`)
    return `${lines.join('\n')}\n`
  }

  const configureShadow = async (tmp: string, env: Readonly<Record<string, string | undefined>>): Promise<void> => {
    const entries = [
      ['core.bare', 'false'],
      ['gc.auto', '0'],
      ['core.autocrlf', 'false'],
      ['core.safecrlf', 'false'],
    ] as const
    for (const entry of entries) {
      await runRaw(['--git-dir', tmp, 'config', entry[0], entry[1]], env, { cwd: o.dir })
    }
  }

  const writeAlternates = async (tmp: string, location: GitLocation | null): Promise<void> => {
    if (location === null) return
    const target = path.join(location.commonDir, 'objects').split(path.sep).join('/')
    await writeFile(path.join(tmp, 'objects', 'info', 'alternates'), `${target}\n`, 'utf8')
  }

  const writeShadowExclude = async (
    tmp: string,
    root: string,
    shadowDir: string,
    location: GitLocation | null,
  ): Promise<void> => {
    let exclude = ''
    if (location !== null) {
      exclude = await readFile(path.join(location.commonDir, 'info', 'exclude'), 'utf8').catch(() => '')
    }
    const inherited = exclude === '' || exclude.endsWith('\n') ? exclude : `${exclude}\n`
    await writeFile(path.join(tmp, 'info', 'exclude'), `${inherited}${shadowExclusions(root, shadowDir)}`, 'utf8')
  }

  const populateShadow = async (
    tmp: string,
    root: string,
    shadowDir: string,
    location: GitLocation | null,
  ): Promise<void> => {
    const env = { ...baseEnv, GIT_TERMINAL_PROMPT: '0' }
    await runRaw(['init', '-q', '--bare', tmp], env, { cwd: o.dir })
    await configureShadow(tmp, env)
    await mkdir(path.join(tmp, 'objects', 'info'), { recursive: true })
    await writeAlternates(tmp, location)
    await mkdir(path.join(tmp, 'info'), { recursive: true })
    await writeShadowExclude(tmp, root, shadowDir, location)
  }

  const commitShadow = async (tmp: string, shadowDir: string): Promise<void> => {
    try {
      await rename(tmp, shadowDir)
    } catch (error) {
      await rm(tmp, { recursive: true, force: true })
      const winner = await stat(path.join(shadowDir, 'HEAD')).catch(() => null)
      if (winner === null) throw gitFailure(error, ['init', shadowDir])
    }
  }

  const initShadow = async (root: string, shadowDir: string, location: GitLocation | null): Promise<void> => {
    const existing = initLocks.get(shadowDir)
    if (existing !== undefined) {
      await existing
      return
    }
    const init = (async () => {
      const head = await stat(path.join(shadowDir, 'HEAD')).catch(() => null)
      if (head !== null) return
      await mkdir(o.dir, { recursive: true })
      const tmp = `${shadowDir}.tmp-${process.pid}-${randomUUID()}`
      await rm(tmp, { recursive: true, force: true })
      try {
        await populateShadow(tmp, root, shadowDir, location)
        await commitShadow(tmp, shadowDir)
      } catch (error) {
        await rm(tmp, { recursive: true, force: true })
        throw gitFailure(error, ['init', shadowDir])
      }
    })()
    initLocks.set(shadowDir, init)
    try {
      await init
    } finally {
      initLocks.delete(shadowDir)
    }
  }

  const remember = (root: string, repo: ShadowRepo): void => {
    const key = normalizeRoot(root)
    if (repos.size >= o.maxCachedRepos && !repos.has(key)) {
      const oldest = repos.keys().next().value
      if (oldest !== undefined) repos.delete(oldest)
    }
    repos.set(key, repo)
  }

  const open = async (workspaceRoot: string): Promise<ShadowRepo | null> => {
    const root = path.resolve(workspaceRoot)
    const key = normalizeRoot(root)
    const cached = repos.get(key)
    if (cached !== undefined) return cached
    const pending = opening.get(key)
    if (pending !== undefined) return await pending
    const task = (async (): Promise<ShadowRepo | null> => {
      const info = await stat(root).catch(() => null)
      if (info === null || !info.isDirectory()) return null
      const shadowDir = shadowDirOf(root)
      const location = await discoverGit(root)
      await initShadow(root, shadowDir, location)
      const repo: ShadowRepo = { root, dir: shadowDir, commonDir: location?.commonDir ?? null }
      remember(root, repo)
      return repo
    })()
    opening.set(key, task)
    try {
      return await task
    } finally {
      opening.delete(key)
    }
  }

  const serialize = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const previous = tails.getOrInsertComputed(key, () => Promise.resolve())
    const next = previous.catch(() => undefined).then(task)
    const tail = next.catch(() => undefined)
    tails.set(key, tail)
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key)
    })
    return next
  }

  const dropStaleLock = async (repo: ShadowRepo): Promise<void> => {
    const lock = path.join(repo.dir, 'index.lock')
    const info = await stat(lock).catch(() => null)
    if (info === null) return
    if (Date.now() - info.mtimeMs <= o.staleLockMs) return
    await unlink(lock).catch(() => undefined)
    o.logger?.warn('stale checkpoint index lock removed', { workspaceRoot: repo.root, lock })
  }

  const excludeUntracked = async (repo: ShadowRepo, paths: readonly string[]): Promise<void> => {
    if (paths.length === 0) return
    const patterns = paths
      .filter((entry) => !entry.includes('\n') && !entry.includes('\r'))
      .map((entry) => `/${escapeExcludePattern(entry)}\n`)
    if (patterns.length === 0) return
    await appendFile(path.join(repo.dir, 'info', 'exclude'), patterns.join(''), 'utf8')
  }

  return { open, serialize, git, dropStaleLock, excludeUntracked }
}
