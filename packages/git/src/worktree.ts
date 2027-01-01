import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { assertSafeRefName, createGit } from './git'

export interface Worktree {
  readonly path: string
  readonly branch: string
  readonly base: string
}

export interface CreateWorktreeOptions {
  readonly repoPath: string
  readonly path: string
  readonly branch: string
  readonly base?: string
}

export async function createWorktree(o: CreateWorktreeOptions): Promise<Worktree> {
  assertSafeRefName('分支名', o.branch)
  const base = o.base ?? 'HEAD'
  if (base !== 'HEAD') assertSafeRefName('基线引用', base)
  if (!path.isAbsolute(o.path)) throw new AppError('worktree.invalid_path', `worktree 路径必须是绝对路径：${o.path}`)
  const git = createGit({ cwd: o.repoPath })
  await mkdir(path.dirname(o.path), { recursive: true })
  await git.run(['worktree', 'add', '-b', o.branch, o.path, base])
  return { path: o.path, branch: o.branch, base }
}

export async function removeWorktree(input: {
  readonly repoPath: string
  readonly path: string
  readonly branch?: string
}): Promise<void> {
  const git = createGit({ cwd: input.repoPath })
  await git.run(['worktree', 'remove', '--force', input.path])
  await git.run(['worktree', 'prune'])
  if (input.branch !== undefined) {
    assertSafeRefName('分支名', input.branch)
    await git.run(['branch', '-D', input.branch], { okExitCodes: [0, 1] })
  }
}

export interface WorktreeEntry {
  readonly path: string
  readonly head: string
  readonly branch: string | null
  readonly detached: boolean
}

export async function listWorktrees(repoPath: string): Promise<readonly WorktreeEntry[]> {
  const result = await createGit({ cwd: repoPath }).run(['worktree', 'list', '--porcelain'])
  const entries: WorktreeEntry[] = []
  for (const block of result.stdout.split(/\r?\n\r?\n/)) {
    const entry = parseWorktree(block)
    if (entry !== null) entries.push(entry)
  }
  return entries
}

export async function worktreeDiff(input: { readonly path: string; readonly base: string }): Promise<string> {
  assertSafeRefName('基线引用', input.base)
  const git = createGit({ cwd: input.path })
  await git.run(['add', '-A'])
  return (await git.run(['diff', '--no-color', '--binary', input.base], { timeoutMs: 120_000 })).stdout
}

export type ApplyPatchResult = { readonly applied: true } | { readonly applied: false; readonly reason: string }

export async function applyPatch(input: {
  readonly repoPath: string
  readonly patch: string
}): Promise<ApplyPatchResult> {
  if (input.patch.trim() === '') return { applied: true }
  const git = createGit({ cwd: input.repoPath })
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'poietica-apply-'))
  const mergeDir = path.join(tempRoot, 'tree')
  let added = false
  try {
    await git.run(['worktree', 'add', '--detach', '--quiet', mergeDir, 'HEAD'])
    added = true
    const mergeGit = createGit({ cwd: mergeDir })
    try {
      await mergeGit.run(['apply', '--3way', '--binary', '-'], { input: input.patch, timeoutMs: 120_000 })
    } catch (error) {
      return { applied: false, reason: errorMessageOf(error) }
    }
    await mergeGit.run(['add', '-A'])
    const patch = (await mergeGit.run(['diff', '--cached', '--binary', '--no-color', 'HEAD'])).stdout
    if (patch === '') return { applied: true }
    const affected = parsePaths(
      (await mergeGit.run(['diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD'])).stdout,
    )
    const status = await git.run(['--literal-pathspecs', 'status', '--porcelain=v1', '-z', '--', ...affected])
    if (status.stdout !== '') {
      return { applied: false, reason: `目标工作区存在未提交修改：${parseStatusPaths(status.stdout).join('、')}` }
    }
    try {
      await git.run(['apply', '--binary', '--index', '-'], { input: patch, timeoutMs: 120_000 })
    } catch (error) {
      return { applied: false, reason: errorMessageOf(error) }
    }
    return { applied: true }
  } catch (error) {
    return { applied: false, reason: errorMessageOf(error) }
  } finally {
    if (added) await git.run(['worktree', 'remove', '--force', mergeDir]).catch(() => undefined)
    await git.run(['worktree', 'prune']).catch(() => undefined)
    await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}

function errorMessageOf(error: unknown): string {
  return Error.isError(error) ? error.message : String(error)
}

function parsePaths(output: string): string[] {
  return output.split('\0').filter((entry) => entry !== '')
}

function parseStatusPaths(output: string): string[] {
  const tokens = output.split('\0').filter((entry) => entry !== '')
  const paths: string[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const record = tokens[index] as string
    if (record.length < 4) continue
    const status = record.slice(0, 2)
    paths.push(record.slice(3))
    if (status.includes('R') || status.includes('C')) index += 1
  }
  return paths
}

function parseWorktree(block: string): WorktreeEntry | null {
  if (!block.includes('worktree ')) return null
  let worktreePath = ''
  let head = ''
  let branch: string | null = null
  let detached = false
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) worktreePath = line.slice('worktree '.length)
    else if (line.startsWith('HEAD ')) head = line.slice('HEAD '.length)
    else if (line.startsWith('branch ')) branch = line.slice('branch '.length).replace(/^refs\/heads\//, '')
    else if (line === 'detached') detached = true
  }
  return worktreePath === '' ? null : { path: worktreePath, head, branch, detached }
}
