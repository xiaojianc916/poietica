/** Git 工作树引擎：创建、恢复、检查与保守清理，对应 DSH 的工作树逻辑。 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  branchNameProblem,
  LOCAL_REF_PREFIX,
  REMOTE_REF_PREFIX,
  WORKTREE_DIRECTORY,
  WORKTREE_NAME_PREFIX,
} from '@poietica/foundation'
import { run, which } from '@poietica/process'
import { WorktreeError } from './errors'

export { WorktreeError, type WorktreeErrorCode } from './errors'

export interface WorktreeConfig {
  readonly directory: string
  readonly namePrefix: string
  readonly gitCommand: string
  readonly timeoutMs: number
  readonly queryTimeoutMs: number
  readonly maxOutputBytes: number
  readonly maxBaseBranches: number
  readonly maxBaseListBytes: number
}

export const DEFAULT_WORKTREE_CONFIG: WorktreeConfig = {
  directory: WORKTREE_DIRECTORY,
  namePrefix: WORKTREE_NAME_PREFIX,
  gitCommand: 'git',
  timeoutMs: 300_000,
  queryTimeoutMs: 10_000,
  maxOutputBytes: 65_536,
  maxBaseBranches: 50,
  maxBaseListBytes: 8_388_608,
}

export interface CreatedWorktree {
  readonly path: string
  readonly branch: string
  readonly baseCommit: string
  readonly repositoryRoot: string
}

export type GitPhase = 'fetch' | 'prepare' | 'checkout'

export interface CreateWorktreeOptions {
  readonly repoPath: string
  readonly name?: string
  readonly from?: string
  readonly fetch?: boolean
  readonly sessionId?: string
  readonly signal?: AbortSignal
  readonly onPhase?: (phase: GitPhase) => void
  readonly config?: Partial<WorktreeConfig>
}

export interface RestoreWorktreeOptions {
  readonly repositoryRoot: string
  readonly path: string
  readonly branch: string
  readonly baseCommit: string
  readonly signal?: AbortSignal
  readonly onPhase?: (phase: Exclude<GitPhase, 'fetch'>) => void
  readonly config?: Partial<WorktreeConfig>
}

export interface WorktreeIdentityInput {
  readonly path: string
  readonly branch: string
  readonly baseCommit: string
  readonly repositoryRoot: string
}

export interface SourceCheckout {
  readonly root: string
  readonly commonDir: string
  readonly branch: string | null
  readonly commit: string | null
}

export interface WorktreeBaseBranch {
  readonly ref: string
  readonly name: string
}

export interface WorktreeRemoteDefault extends WorktreeBaseBranch {
  readonly remote: string
}

export interface WorktreeRemoteBranches {
  readonly name: string
  readonly repository: string | null
  readonly branches: readonly WorktreeBaseBranch[]
}

export interface WorktreeBases {
  readonly current: WorktreeBaseBranch | null
  readonly defaults: readonly WorktreeRemoteDefault[]
  readonly local: readonly WorktreeBaseBranch[]
  readonly remotes: readonly WorktreeRemoteBranches[]
}

export interface MissingWorktree {
  readonly branchExists: boolean | null
}

interface Remote {
  readonly name: string
  readonly repository: string | null
}

type CliResult = {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
  readonly stdoutTruncated: boolean
}

interface GitRunOptions {
  readonly signal?: AbortSignal
  readonly allowedExitCodes?: readonly number[]
  readonly env?: Readonly<Record<string, string>>
  readonly maxOutputBytes?: number
  readonly timeoutMs?: number
}

const SELECTOR_ENV_KEYS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_CEILING_DIRECTORIES',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_GRAFT_FILE',
  'GIT_REPLACE_REF_BASE',
  'GIT_ATTR_SOURCE',
] as const

const HELPER_PREFIX = /^[A-Za-z0-9][A-Za-z0-9+.-]*::/
const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//
const URL_PATH = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*\/(?<path>.+)$/
const HTTP_QUERY = /[?#].*$/
const SCP_PATH = /^(?![A-Za-z]:[\\/])(?:[^/:]*@)?(?:\[[^\]/]*\]|[^/:[\]]+):(?<path>.*)$/
const USB_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const FULL_COMMIT = /^(?:[a-f\d]{40}|[a-f\d]{64})$/i

function resolveConfig(config?: Partial<WorktreeConfig>): WorktreeConfig {
  const merged = { ...DEFAULT_WORKTREE_CONFIG, ...config }
  if (!relativePath(merged.directory))
    throw new Error('worktree: directory must be a relative directory without dot segments')
  if (!relativePath(`${merged.namePrefix}name`) || merged.namePrefix.startsWith('-')) {
    throw new Error('worktree: namePrefix must produce a relative branch name')
  }
  return merged
}

export function relativePath(value: string): boolean {
  return (
    value.length > 0 &&
    !value.includes('\\') &&
    !value.includes(':') &&
    value.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..')
  )
}

export function generatedWorktreeName(prefix: string, sessionId: string): string {
  const uuid = USB_UUID.exec(sessionId)?.[0]
  return uuid === undefined
    ? `${prefix}${randomBytes(4).toString('hex')}`
    : `${prefix}${uuid.slice(0, 8).toLowerCase()}-${randomBytes(2).toString('hex')}`
}

function pathKey(value: string): string {
  const resolved = path.resolve(value)
  return path.sep === '\\' ? resolved.toLowerCase() : resolved
}

function samePath(left: string, right: string): boolean {
  return pathKey(left) === pathKey(right)
}

function within(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

async function canonicalPath(input: string, cwd?: string): Promise<string> {
  const absolute = path.resolve(cwd ?? process.cwd(), input)
  try {
    return await fs.realpath(absolute)
  } catch {
    return absolute
  }
}

async function lstatOrUndefined(target: string): Promise<import('node:fs').Stats | undefined> {
  try {
    return await fs.lstat(target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
    throw error
  }
}

function firstLine(output: string): string | null {
  const [line = ''] = output.split(/\r?\n/)
  return line.length === 0 ? null : line
}

function cleanEnvironment(extra?: Readonly<Record<string, string>>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  for (const key of SELECTOR_ENV_KEYS) delete env[key]
  env.GIT_TERMINAL_PROMPT = '0'
  env.GIT_LFS_SKIP_SMUDGE = '1'
  env.GIT_NO_LAZY_FETCH = '1'
  env.LC_ALL = 'C'
  return { ...env, ...(extra ?? {}) }
}

async function resolveGitExecutable(command: string, env: Record<string, string>): Promise<string> {
  if (command.includes('/') || command.includes('\\')) return command
  return (await which(command, env)) ?? command
}

async function runGit(
  config: WorktreeConfig,
  cwd: string,
  args: readonly string[],
  options: GitRunOptions = {},
): Promise<CliResult> {
  const env = cleanEnvironment(options.env)
  const exe = await resolveGitExecutable(config.gitCommand, env)
  const argv = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', ...args]
  const allowed = options.allowedExitCodes ?? [0]
  try {
    const result = await run(exe, argv, {
      cwd,
      env,
      timeoutMs: options.timeoutMs ?? config.timeoutMs,
      okExitCodes: allowed,
      maxOutputBytes: options.maxOutputBytes ?? config.maxOutputBytes,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
    return {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      stdoutTruncated: result.stdoutTruncated,
    }
  } catch (error) {
    throw classifyRunError(error, options.timeoutMs ?? config.timeoutMs)
  }
}

function classifyRunError(error: unknown, timeoutMs: number): Error {
  if (error instanceof Error && error.name === 'RunError') {
    const failure = error as Error & { reason?: string; exitCode?: number | null; stderr?: string }
    if (failure.reason === 'timeout') {
      return new WorktreeError(
        `worktree command exceeded ${timeoutMs}ms; inspect the repository before retrying`,
        'WORKTREE_TIMEOUT',
        { cause: error },
      )
    }
    if (failure.reason === 'aborted') return error
    return new WorktreeError(
      `worktree command failed (${failure.exitCode ?? failure.reason ?? 'unknown'}): ${(failure.stderr ?? '').trim()}`,
      'WORKTREE_COMMAND_FAILED',
      { cause: error },
    )
  }
  return new WorktreeError(
    `worktree command failed: ${error instanceof Error ? error.message : String(error)}`,
    'WORKTREE_COMMAND_FAILED',
    { cause: error },
  )
}

function assertOutput(result: CliResult): void {
  if (result.stdoutTruncated)
    throw new WorktreeError('worktree command output exceeds maxOutputBytes', 'WORKTREE_OUTPUT_TOO_LARGE')
}

export function remoteRepository(url: string | undefined): string | null {
  if (url === undefined) return null
  let address = url
  while (HELPER_PREFIX.test(address)) address = address.replace(HELPER_PREFIX, '')
  if (URL_SCHEME.test(address)) {
    const located = /^https?:/i.test(address) ? address.replace(HTTP_QUERY, '') : address
    const found = URL_PATH.exec(located)?.groups?.path
    return found === undefined ? null : pathName(found)
  }
  if (address !== url) return null
  const scp = SCP_PATH.exec(address)?.groups?.path
  return scp === undefined ? url : pathName(scp)
}

function pathName(pathValue: string): string | null {
  const name = pathValue.replace(/^\/+/, '').replace(/\.git\/?$/, '')
  return name === '' ? null : name
}

export async function inspectSourceCheckout(
  repoPath: string,
  signal?: AbortSignal,
  config?: Partial<WorktreeConfig>,
): Promise<SourceCheckout | null> {
  const resolved = resolveConfig(config)
  const run = (cwd: string, args: readonly string[], allowed: readonly number[] = [0]) =>
    runGit(resolved, cwd, args, {
      allowedExitCodes: allowed,
      timeoutMs: resolved.queryTimeoutMs,
      ...(signal === undefined ? {} : { signal }),
    })
  const top = await run(repoPath, ['rev-parse', '--show-toplevel'], [0, 128])
  const printed = top.exitCode === 0 ? firstLine(top.stdout) : null
  if (printed === null) return null
  const root = await canonicalPath(printed, repoPath)
  const common = await run(repoPath, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const commonDir = await canonicalPath(common.stdout.replace(/\r?\n$/, ''), repoPath)
  const head = await run(repoPath, ['symbolic-ref', '--quiet', 'HEAD'], [0, 1])
  const ref = head.exitCode === 0 ? firstLine(head.stdout) : null
  const short = await run(repoPath, ['rev-parse', '--short', 'HEAD'], [0, 128])
  return {
    root,
    commonDir,
    branch: ref?.startsWith(LOCAL_REF_PREFIX) === true ? ref.slice(LOCAL_REF_PREFIX.length) : null,
    commit: short.exitCode === 0 ? firstLine(short.stdout) : null,
  }
}

function readRemotes(listing: string): Remote[] {
  const found = new Map<string, { fetch: string[]; push: string[] }>()
  for (const line of listing.split(/\r?\n/)) {
    const match = /^(?<name>\S+)\t(?<url>.+) \((?<direction>fetch|push)\)$/.exec(line)?.groups
    if (match?.name === undefined || match.url === undefined) continue
    const urls = found.get(match.name) ?? { fetch: [], push: [] }
    found.set(match.name, urls)
    urls[match.direction === 'fetch' ? 'fetch' : 'push'].push(match.url)
  }
  return [...found].map(([name, urls]) => ({ name, repository: remoteRepository([...urls.fetch, ...urls.push][0]) }))
}

function owningRemote(name: string, remotes: readonly Remote[]): Remote | undefined {
  let owner: Remote | undefined
  for (const remote of remotes) {
    if (name.startsWith(`${remote.name}/`) && (owner === undefined || remote.name.length > owner.name.length))
      owner = remote
  }
  return owner
}

function readRefListing(
  output: string,
  remotes: readonly Remote[],
): {
  readonly listed: string[]
  readonly remoteHeads: Map<string, string>
} {
  const listed: string[] = []
  const remoteHeads = new Map<string, string>()
  for (const line of output.split(/\r?\n/)) {
    const [ref = '', symref = ''] = line.split('\0')
    if (ref.length === 0) continue
    if (symref.length === 0) {
      listed.push(ref)
      continue
    }
    const name = ref.startsWith(REMOTE_REF_PREFIX) ? ref.slice(REMOTE_REF_PREFIX.length) : ''
    const owner = owningRemote(name, remotes)
    if (owner !== undefined && name === `${owner.name}/HEAD`) remoteHeads.set(owner.name, symref)
  }
  return { listed, remoteHeads }
}

function selectDefaults(
  remotes: readonly Remote[],
  remoteHeads: ReadonlyMap<string, string>,
  present: ReadonlySet<string>,
  matches: (name: string) => boolean,
): { readonly defaults: WorktreeRemoteDefault[]; readonly defaultRefs: Set<string> } {
  const defaults: WorktreeRemoteDefault[] = []
  const defaultRefs = new Set<string>()
  for (const remote of remotes) {
    const target = remoteHeads.get(remote.name)
    if (target === undefined || !present.has(target) || !target.startsWith(`${REMOTE_REF_PREFIX}${remote.name}/`)) {
      continue
    }
    defaultRefs.add(target)
    const name = target.slice(REMOTE_REF_PREFIX.length)
    if (matches(name)) defaults.push({ ref: target, name, remote: remote.name })
  }
  return { defaults, defaultRefs }
}

function selectBranches(
  listed: readonly string[],
  current: string | null,
  remotes: readonly Remote[],
  defaultRefs: ReadonlySet<string>,
  matches: (name: string) => boolean,
  limit: number,
): { readonly local: WorktreeBaseBranch[]; readonly remotes: WorktreeRemoteBranches[] } {
  const local: WorktreeBaseBranch[] = []
  const groups = remotes.map((remote) => ({ remote, branches: [] as WorktreeBaseBranch[] }))
  for (const ref of listed) {
    if (ref.startsWith(LOCAL_REF_PREFIX)) {
      const name = ref.slice(LOCAL_REF_PREFIX.length)
      if (name !== current && local.length < limit && matches(name)) local.push({ ref, name })
      continue
    }
    if (!ref.startsWith(REMOTE_REF_PREFIX) || defaultRefs.has(ref)) continue
    const name = ref.slice(REMOTE_REF_PREFIX.length)
    const owner = owningRemote(name, remotes)
    const group = groups.find((candidate) => candidate.remote === owner)
    if (group !== undefined && group.branches.length < limit && matches(name)) group.branches.push({ ref, name })
  }
  return {
    local,
    remotes: groups
      .filter((group) => group.branches.length > 0)
      .map(({ remote, branches }) => ({ name: remote.name, repository: remote.repository, branches })),
  }
}

export function parseWorktreeBases(
  output: string,
  current: string | null,
  remotes: readonly Remote[],
  query: string,
  limit: number,
): WorktreeBases {
  const needle = query.trim().toLowerCase()
  const matches = (name: string): boolean => name.toLowerCase().includes(needle)
  const { listed, remoteHeads } = readRefListing(output, remotes)
  const present = new Set(listed)
  const { defaults, defaultRefs } = selectDefaults(remotes, remoteHeads, present, matches)
  const { local, remotes: groups } = selectBranches(listed, current, remotes, defaultRefs, matches, limit)
  const currentRef = `${LOCAL_REF_PREFIX}${current ?? ''}`
  return {
    current:
      current !== null && present.has(currentRef) && matches(current) ? { ref: currentRef, name: current } : null,
    defaults,
    local,
    remotes: groups,
  }
}

export async function listWorktreeBases(
  repoPath: string,
  query: string,
  signal?: AbortSignal,
  config?: Partial<WorktreeConfig>,
): Promise<WorktreeBases> {
  const resolved = resolveConfig(config)
  const source = await inspectSourceCheckout(repoPath, signal, resolved)
  if (source === null)
    throw new WorktreeError("The Session's directory is not inside a Git checkout", 'WORKTREE_NOT_A_CHECKOUT')
  const read = (cwd: string, args: readonly string[], allowed: readonly number[] = [0]) =>
    runGit(resolved, cwd, args, {
      allowedExitCodes: allowed,
      timeoutMs: resolved.queryTimeoutMs,
      ...(signal === undefined ? {} : { signal }),
    })
  const upstream = await read(
    source.root,
    ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'],
    [0, 128],
  )
  const remotes = readRemotes((await read(source.root, ['remote', '-v'])).stdout)
  const tracked = upstream.exitCode === 0 ? owningRemote(firstLine(upstream.stdout) ?? '', remotes) : undefined
  const first = [tracked, remotes.find((remote) => remote.name === 'origin')].filter(
    (remote): remote is Remote => remote !== undefined,
  )
  const refs = await runGit(
    resolved,
    source.root,
    ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%00%(symref)', LOCAL_REF_PREFIX, REMOTE_REF_PREFIX],
    {
      timeoutMs: resolved.queryTimeoutMs,
      maxOutputBytes: resolved.maxBaseListBytes,
      ...(signal === undefined ? {} : { signal }),
    },
  )
  assertOutput(refs)
  return parseWorktreeBases(
    refs.stdout,
    source.branch,
    [...new Set([...first, ...remotes])],
    query,
    resolved.maxBaseBranches,
  )
}

export async function validateWorktreeBranch(
  repoPath: string,
  name: string,
  signal?: AbortSignal,
  config?: Partial<WorktreeConfig>,
): Promise<{ valid: boolean; exists: boolean }> {
  if (branchNameProblem(name) !== null || !relativePath(name)) return { valid: false, exists: false }
  const resolved = resolveConfig(config)
  const source = await inspectSourceCheckout(repoPath, signal, resolved)
  if (source === null)
    throw new WorktreeError("The Session's directory is not inside a Git checkout", 'WORKTREE_NOT_A_CHECKOUT')
  const run = (args: readonly string[], allowed: readonly number[] = [0]) =>
    runGit(resolved, source.root, args, {
      allowedExitCodes: allowed,
      timeoutMs: resolved.queryTimeoutMs,
      ...(signal === undefined ? {} : { signal }),
    })
  const checked = await run(['check-ref-format', `refs/heads/${name}`], [0, 1])
  if (checked.exitCode !== 0) return { valid: false, exists: false }
  const existing = await run(['show-ref', '--verify', '--quiet', `refs/heads/${name}`], [0, 1])
  return { valid: true, exists: existing.exitCode === 0 }
}

export async function createWorktree(input: CreateWorktreeOptions): Promise<CreatedWorktree> {
  const config = resolveConfig(input.config)
  const branch = input.name ?? generatedWorktreeName(config.namePrefix, input.sessionId ?? '')
  if (!relativePath(branch) || branch.startsWith('-')) {
    throw new WorktreeError('worktree name must be a relative Git branch name', 'WORKTREE_INVALID_ARGUMENT')
  }
  const revision = input.from ?? 'HEAD'
  if (revision.length === 0)
    throw new WorktreeError('worktree from must name a local commit, branch, or tag', 'WORKTREE_INVALID_ARGUMENT')
  const fetch = input.fetch === true
  if (fetch && !revision.startsWith(REMOTE_REF_PREFIX)) {
    throw new WorktreeError(
      'worktree fetch needs from to name a remote-tracking branch under refs/remotes/',
      'WORKTREE_INVALID_ARGUMENT',
    )
  }
  const run = (
    cwd: string,
    args: readonly string[],
    allowed: readonly number[] = [0],
    env?: Readonly<Record<string, string>>,
  ) =>
    runGit(config, cwd, args, {
      allowedExitCodes: allowed,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(env === undefined ? {} : { env }),
    })
  input.onPhase?.(fetch ? 'fetch' : 'prepare')
  const cwd = await canonicalPath(input.repoPath)
  await assertBranchName(run, cwd, branch, 'worktree name')
  const rootOutput = await run(cwd, ['rev-parse', '--show-toplevel'])
  const repositoryRoot = await canonicalPath(rootOutput.stdout.replace(/\r?\n$/, ''), cwd)
  if (fetch) {
    await fetchRemoteBranch(run, repositoryRoot, revision)
    input.onPhase?.('prepare')
  }
  const base = await run(repositoryRoot, ['rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`])
  const baseCommit = base.stdout.trim()
  const existing = await run(repositoryRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], [0, 1])
  if (existing.exitCode === 0)
    throw new WorktreeError(`worktree branch already exists: ${branch}`, 'WORKTREE_ALREADY_EXISTS')
  const poolPath = await canonicalPath(config.directory, repositoryRoot)
  const destination = path.resolve(poolPath, branch)
  if (!within(poolPath, destination) || samePath(poolPath, destination)) {
    throw new WorktreeError(
      'worktree name must be a relative path inside the worktree pool',
      'WORKTREE_INVALID_ARGUMENT',
    )
  }
  if ((await lstatOrUndefined(destination)) !== undefined) {
    throw new WorktreeError(`worktree path already exists: ${destination}`, 'WORKTREE_ALREADY_EXISTS')
  }
  try {
    await prepareDirectory(poolPath, destination)
    await run(repositoryRoot, [
      '--work-tree',
      repositoryRoot,
      'worktree',
      'add',
      '--no-checkout',
      '-b',
      branch,
      '--',
      destination,
      baseCommit,
    ])
    const overrides = await filterOverrides(run, destination)
    input.onPhase?.('checkout')
    await run(
      destination,
      ['--work-tree', destination, 'reset', '--hard', '--no-recurse-submodules', baseCommit],
      [0],
      overrides,
    )
    const canonical = await canonicalPath(destination)
    return { path: canonical, branch, baseCommit, repositoryRoot }
  } catch (error) {
    throw retainedFailure(
      `Could not finish worktree ${branch} at ${destination}. Any created checkout and branch are retained.`,
      error,
      input.signal,
    )
  }
}

export async function restoreWorktree(
  input: RestoreWorktreeOptions,
): Promise<{ path: string; branchRecreated: boolean }> {
  const config = resolveConfig(input.config)
  input.onPhase?.('prepare')
  const run = (
    cwd: string,
    args: readonly string[],
    allowed: readonly number[] = [0],
    env?: Readonly<Record<string, string>>,
  ) =>
    runGit(config, cwd, args, {
      allowedExitCodes: allowed,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(env === undefined ? {} : { env }),
    })
  if ((await lstatOrUndefined(input.path)) !== undefined) {
    throw new WorktreeError(`worktree path already exists: ${input.path}`, 'WORKTREE_ALREADY_EXISTS')
  }
  if (!relativePath(input.branch) || input.branch.startsWith('-')) {
    throw new WorktreeError('worktree branch must be a relative Git branch name', 'WORKTREE_INVALID_ARGUMENT')
  }
  if (!FULL_COMMIT.test(input.baseCommit)) {
    throw new WorktreeError('worktree baseCommit must be a full commit object name', 'WORKTREE_INVALID_ARGUMENT')
  }
  const identity = await checkoutIdentity(input, config, (cwd, args, allowed) => run(cwd, args, allowed ?? [0]))
  if (identity === null) {
    throw new WorktreeError(
      'worktree restoration must use a canonical directory inside the configured pool of the source checkout root',
      'WORKTREE_INVALID_ARGUMENT',
    )
  }
  await assertBranchName(run, input.repositoryRoot, input.branch, 'worktree branch')
  await run(input.repositoryRoot, ['rev-parse', '--verify', '--end-of-options', `${input.baseCommit}^{commit}`])
  const fields = await registration(
    input.repositoryRoot,
    config,
    identity.target,
    (cwd, args) =>
      runGit(config, cwd, args, {
        timeoutMs: config.queryTimeoutMs,
        maxOutputBytes: config.maxBaseListBytes,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      }),
    input.signal,
  )
  if (fields !== undefined) {
    if (fields.some((field) => field === 'locked' || field.startsWith('locked '))) {
      throw new WorktreeError(`worktree is locked: ${input.path}`, 'WORKTREE_LOCKED')
    }
    if ((await lstatOrUndefined(input.path)) !== undefined) {
      throw new WorktreeError(`worktree path already exists: ${input.path}`, 'WORKTREE_ALREADY_EXISTS')
    }
    await run(input.repositoryRoot, ['worktree', 'remove', '--', input.path])
  }
  const existing = await run(
    input.repositoryRoot,
    ['show-ref', '--verify', '--quiet', `refs/heads/${input.branch}`],
    [0, 1],
  )
  const branchRecreated = existing.exitCode !== 0
  try {
    const pool = await canonicalPath(config.directory, input.repositoryRoot)
    await prepareDirectory(pool, identity.target)
    await run(input.repositoryRoot, [
      '--work-tree',
      input.repositoryRoot,
      'worktree',
      'add',
      '--no-checkout',
      ...(branchRecreated
        ? ['-b', input.branch, '--', identity.target, input.baseCommit]
        : ['--', identity.target, input.branch]),
    ])
    const overrides = await filterOverrides(run, identity.target)
    input.onPhase?.('checkout')
    await run(
      identity.target,
      ['--work-tree', identity.target, 'reset', '--hard', '--no-recurse-submodules', 'HEAD'],
      [0],
      overrides,
    )
    return { path: identity.target, branchRecreated }
  } catch (error) {
    throw retainedFailure(
      `Could not restore worktree ${input.branch} at ${input.path}. Any created checkout and branch are retained.`,
      error,
      input.signal,
    )
  }
}

async function isUsableCheckout(
  created: WorktreeIdentityInput,
  query: (cwd: string, args: readonly string[], allowed?: readonly number[]) => Promise<CliResult>,
): Promise<boolean> {
  if ((await lstatOrUndefined(created.path)) === undefined) return false
  const top = await query(created.path, ['rev-parse', '--show-toplevel'], [0, 128])
  if (top.exitCode !== 0) return false
  const root = await canonicalPath(top.stdout.replace(/\r?\n$/, ''), created.path)
  if (!samePath(root, created.path)) return false
  const common = await query(created.path, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const source = await query(created.repositoryRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const actual = await canonicalPath(common.stdout.replace(/\r?\n$/, ''), created.path)
  const expected = await canonicalPath(source.stdout.replace(/\r?\n$/, ''), created.repositoryRoot)
  return samePath(actual, expected)
}

export async function checkWorktreeMissing(
  input: {
    readonly created: WorktreeIdentityInput
    readonly directory: string
    readonly restoring: boolean
    readonly signal?: AbortSignal
  },
  config?: Partial<WorktreeConfig>,
): Promise<MissingWorktree | null> {
  const resolved = resolveConfig(config)
  const created = input.created
  if (!within(created.path, input.directory)) return null
  const query = (cwd: string, args: readonly string[], allowed: readonly number[] = [0]) =>
    runGit(resolved, cwd, args, {
      allowedExitCodes: allowed,
      timeoutMs: resolved.queryTimeoutMs,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    })
  if (!input.restoring && (await isUsableCheckout(created, query))) return null
  try {
    const ref = await query(
      created.repositoryRoot,
      ['show-ref', '--verify', '--quiet', `${LOCAL_REF_PREFIX}${created.branch}`],
      [0, 1],
    )
    return { branchExists: ref.exitCode === 0 }
  } catch (error) {
    if (input.signal?.aborted === true || !input.restoring) throw error
    return { branchExists: null }
  }
}

export async function removeWorktreeIfClean(
  input: {
    readonly created: WorktreeIdentityInput
    readonly signal?: AbortSignal
    readonly admit?: () => boolean | Promise<boolean>
  },
  config?: Partial<WorktreeConfig>,
): Promise<boolean> {
  const resolved = resolveConfig(config)
  const read = (cwd: string, args: readonly string[], allowed: readonly number[] = [0]) =>
    runGit(resolved, cwd, args, {
      allowedExitCodes: allowed,
      timeoutMs: resolved.queryTimeoutMs,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    })
  const inspect = await inspectRemoval(input.created, resolved, read, input.signal)
  if (!inspect) return false
  input.signal?.throwIfAborted()
  if (input.admit !== undefined && !(await input.admit())) return false
  await read(input.created.repositoryRoot, ['worktree', 'remove', '--', input.created.path])
  return true
}

async function inspectRemoval(
  request: WorktreeIdentityInput,
  config: WorktreeConfig,
  read: (cwd: string, args: readonly string[], allowed?: readonly number[]) => Promise<CliResult>,
  signal?: AbortSignal,
): Promise<boolean> {
  const identity = await checkoutIdentity(request, config, read)
  if (identity === null) return false
  const info = await lstatOrUndefined(request.path)
  if (info === undefined || !info.isDirectory()) return false
  const fields = await registration(
    request.repositoryRoot,
    config,
    identity.target,
    (cwd, args) => read(cwd, args),
    signal,
  )
  if (
    fields === undefined ||
    !fields.includes(`branch refs/heads/${request.branch}`) ||
    fields.some((field) => field === 'detached' || field.startsWith('locked') || field.startsWith('prunable'))
  ) {
    return false
  }
  const head = await read(request.path, ['symbolic-ref', 'HEAD'])
  if (head.stdout.trim() !== `refs/heads/${request.branch}`) return false
  const changed = await read(request.path, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--ignore-submodules=none',
  ])
  if (changed.stdout.length > 0) return false
  const modules = await read(request.path, ['rev-parse', '--git-path', 'modules'])
  const modulesPath = path.resolve(request.path, modules.stdout.replace(/\r?\n$/, ''))
  if ((await lstatOrUndefined(modulesPath)) !== undefined) return false
  return true
}

async function checkoutIdentity(
  request: WorktreeIdentityInput,
  config: WorktreeConfig,
  read: (cwd: string, args: readonly string[], allowed?: readonly number[]) => Promise<CliResult>,
): Promise<{ root: string; target: string } | null> {
  const root = await canonicalPath(request.repositoryRoot)
  if (!samePath(root, request.repositoryRoot)) return null
  const pool = path.resolve(root, config.directory)
  const target = path.resolve(request.path)
  if (!samePath(target, request.path)) return null
  if (!within(root, pool) || !within(pool, target) || samePath(pool, target)) return null
  const top = await read(request.repositoryRoot, ['rev-parse', '--show-toplevel'])
  const actualRoot = await canonicalPath(top.stdout.replace(/\r?\n$/, ''), request.repositoryRoot)
  if (!samePath(actualRoot, root)) return null
  return { root, target }
}

async function registration(
  repositoryRoot: string,
  _config: WorktreeConfig,
  target: string,
  scan: (cwd: string, args: readonly string[]) => Promise<CliResult>,
  signal?: AbortSignal,
): Promise<readonly string[] | undefined> {
  const listing = await scan(repositoryRoot, ['worktree', 'list', '--porcelain', '-z'])
  assertOutput(listing)
  const entries: { path: string; fields: string[] }[] = []
  let fields: string[] = []
  for (const field of listing.stdout.split('\0')) {
    if (field.length === 0) continue
    if (field.startsWith('worktree ')) {
      fields = [field]
      entries.push({ path: field.slice('worktree '.length), fields })
    } else {
      fields.push(field)
    }
  }
  signal?.throwIfAborted()
  for (const entry of entries) {
    const recorded = await canonicalPath(entry.path, repositoryRoot)
    if (samePath(recorded, target)) return entry.fields
  }
  return undefined
}

async function prepareDirectory(poolPath: string, destination: string): Promise<void> {
  await fs.mkdir(path.dirname(poolPath), { recursive: true })
  let created = false
  try {
    await fs.mkdir(poolPath)
    created = true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EEXIST' || !(await fs.stat(poolPath)).isDirectory()) throw error
  }
  if (created) await fs.writeFile(path.join(poolPath, '.gitignore'), '*\n', { flag: 'wx' })
  await fs.mkdir(path.dirname(destination), { recursive: true })
  await fs.mkdir(destination)
}

type Runner = (
  cwd: string,
  args: readonly string[],
  allowed?: readonly number[],
  env?: Readonly<Record<string, string>>,
) => Promise<CliResult>

async function assertBranchName(run: Runner, directory: string, branch: string, field: string): Promise<void> {
  const checked = await run(directory, ['check-ref-format', `refs/heads/${branch}`], [0, 1])
  if (checked.exitCode !== 0)
    throw new WorktreeError(`${field} must be a valid Git branch name`, 'WORKTREE_INVALID_ARGUMENT')
}

async function fetchRemoteBranch(run: Runner, repositoryRoot: string, ref: string): Promise<void> {
  const rest = ref.slice(REMOTE_REF_PREFIX.length)
  const listed = await run(repositoryRoot, ['remote'])
  const [remote] = listed.stdout
    .split(/\r?\n/)
    .filter((name) => name.length > 0 && rest.startsWith(`${name}/`))
    .sort((left, right) => right.length - left.length)
  const branch = remote === undefined ? '' : rest.slice(remote.length + 1)
  if (remote === undefined || !relativePath(branch)) {
    throw new WorktreeError(
      `worktree from is not a remote-tracking branch of a configured remote: ${ref}`,
      'WORKTREE_INVALID_ARGUMENT',
    )
  }
  await run(repositoryRoot, [
    'fetch',
    '--quiet',
    '--no-tags',
    '--no-recurse-submodules',
    '--no-write-fetch-head',
    '--no-auto-maintenance',
    '--end-of-options',
    remote,
    `+refs/heads/${branch}:${ref}`,
  ])
}

function retainedFailure(context: string, error: unknown, signal?: AbortSignal): Error {
  const message = `${context} ${error instanceof Error ? error.message : String(error)}`
  if (error instanceof WorktreeError) return new WorktreeError(message, error.code, { cause: error })
  if (signal?.aborted === true) return error instanceof Error ? error : new Error(message, { cause: error })
  return new WorktreeError(message, 'WORKTREE_COMMAND_FAILED', { cause: error })
}

async function filterOverrides(run: Runner, target: string): Promise<Record<string, string>> {
  const configured = await run(target, ['config', '--null', '--name-only', '--get-regexp', '^filter\\.'], [0, 1])
  const drivers = new Set<string>()
  for (const key of configured.stdout.split('\0')) {
    const separator = key.lastIndexOf('.')
    if (separator > 'filter.'.length && ['clean', 'smudge', 'process', 'required'].includes(key.slice(separator + 1))) {
      drivers.add(key.slice('filter.'.length, separator))
    }
  }
  const overrides: Record<string, string> = { GIT_CONFIG_COUNT: String(drivers.size * 4) }
  let index = 0
  for (const driver of drivers) {
    for (const attribute of ['clean', 'smudge', 'process', 'required']) {
      overrides[`GIT_CONFIG_KEY_${index}`] = `filter.${driver}.${attribute}`
      overrides[`GIT_CONFIG_VALUE_${index}`] = attribute === 'required' ? 'false' : ''
      index++
    }
  }
  return overrides
}
