import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { branchNameProblem } from '@poietica/foundation'
import { type RunResult, run, which } from '@poietica/process'
import {
  checkWorktreeMissing,
  createWorktree,
  generatedWorktreeName,
  listWorktreeBases,
  parseWorktreeBases,
  remoteRepository,
  removeWorktreeIfClean,
  restoreWorktree,
  validateWorktreeBranch,
  WorktreeError,
  type WorktreeErrorCode,
} from '../worktree'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function git(cwd: string, args: readonly string[], okExitCodes: readonly number[] = [0]): Promise<RunResult> {
  const exe = await which('git')
  if (exe === null) throw new Error('测试需要 git')
  return run(exe, args, { cwd, okExitCodes })
}

async function writeFiles(dir: string, files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, content)
  }
}

async function makeRepo(files: Record<string, string> = { 'a.txt': 'one\n' }): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'poietica-wt-'))
  roots.push(root)
  const dir = path.join(root, 'repo')
  await run('git', ['init', '--quiet', '--initial-branch=main', dir], { cwd: root })
  await git(dir, ['config', 'user.name', 'test'])
  await git(dir, ['config', 'user.email', 'test@example.com'])
  await git(dir, ['config', 'core.autocrlf', 'false'])
  await writeFiles(dir, files)
  await git(dir, ['add', '-A'])
  await git(dir, ['commit', '-q', '-m', 'init'])
  return dir
}

async function expectWorktreeError(action: () => Promise<unknown>, code: WorktreeErrorCode): Promise<void> {
  try {
    await action()
  } catch (error) {
    expect(error).toBeInstanceOf(WorktreeError)
    expect((error as WorktreeError).code).toBe(code)
    return
  }
  throw new Error(`期望抛出 ${code}`)
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

describe('工作树命名与地址解析', () => {
  test('分支名校验覆盖 Git 规则', () => {
    expect(branchNameProblem('feature/x')).toBeNull()
    expect(branchNameProblem('')).toBe('empty')
    expect(branchNameProblem('a b')).toBe('space')
    expect(branchNameProblem('a~b')).toBe('character')
    expect(branchNameProblem('-x')).toBe('leading-dash')
    expect(branchNameProblem('/x')).toBe('leading-slash')
    expect(branchNameProblem('x/')).toBe('trailing-slash')
    expect(branchNameProblem('a//b')).toBe('double-slash')
    expect(branchNameProblem('a..b')).toBe('double-dot')
    expect(branchNameProblem('a.')).toBe('trailing-dot')
    expect(branchNameProblem('@')).toBe('at')
    expect(branchNameProblem('a@{b')).toBe('at-brace')
    expect(branchNameProblem('.hidden/x')).toBe('dot-segment')
    expect(branchNameProblem('x.lock/y')).toBe('lock-segment')
  })

  test('自动名称：Session id 含 UUID 时取前 8 位加 4 位随机，否则取 8 位随机', () => {
    const withUuid = generatedWorktreeName('poietica-', 'prefix-12345678-ABCD-1111-2222-333344445555')
    expect(withUuid).toMatch(/^poietica-12345678-[0-9a-f]{4}$/)
    const plain = generatedWorktreeName('poietica-', 'THREAD01')
    expect(plain).toMatch(/^poietica-[0-9a-f]{8}$/)
  })

  test('远程地址只给出仓库路径，不暴露主机与凭据', () => {
    expect(remoteRepository('https://github.com/owner/name.git')).toBe('owner/name')
    expect(remoteRepository('https://user:secret@github.com/owner/name.git?token=1#frag')).toBe('owner/name')
    expect(remoteRepository('ssh://git@host/owner/name.git')).toBe('owner/name')
    expect(remoteRepository('git@github.com:owner/name.git')).toBe('owner/name')
    expect(remoteRepository('D:\\projects\\name')).toBe('D:\\projects\\name')
    expect(remoteRepository('ext::sh -c cat')).toBeNull()
    expect(remoteRepository('https://github.com/')).toBeNull()
    expect(remoteRepository(undefined)).toBeNull()
  })

  test('分支清单按当前、远程默认、本地、远程分组，并受查询与上限约束', () => {
    const output = [
      'refs/heads/main\0',
      'refs/heads/feature/a\0',
      'refs/heads/fix\0',
      'refs/remotes/origin/HEAD\0refs/remotes/origin/main',
      'refs/remotes/origin/main\0',
      'refs/remotes/origin/feature/b\0',
      'refs/remotes/upstream/HEAD\0refs/remotes/upstream/dev',
      'refs/remotes/upstream/dev\0',
      'refs/remotes/ghost/HEAD\0refs/remotes/ghost/main',
      'refs/remotes/ghost/main\0',
    ].join('\n')
    const remotes = [
      { name: 'origin', repository: 'o/name' },
      { name: 'upstream', repository: null },
    ]
    const all = parseWorktreeBases(output, 'main', remotes, '', 50)
    expect(all.current).toEqual({ ref: 'refs/heads/main', name: 'main' })
    expect(all.defaults).toEqual([
      { ref: 'refs/remotes/origin/main', name: 'origin/main', remote: 'origin' },
      { ref: 'refs/remotes/upstream/dev', name: 'upstream/dev', remote: 'upstream' },
    ])
    expect(all.local).toEqual([
      { ref: 'refs/heads/feature/a', name: 'feature/a' },
      { ref: 'refs/heads/fix', name: 'fix' },
    ])
    expect(all.remotes).toEqual([
      {
        name: 'origin',
        repository: 'o/name',
        branches: [{ ref: 'refs/remotes/origin/feature/b', name: 'origin/feature/b' }],
      },
    ])
    const filtered = parseWorktreeBases(output, 'main', remotes, 'FEATURE', 50)
    expect(filtered.current).toBeNull()
    expect(filtered.local.map((entry) => entry.name)).toEqual(['feature/a'])
    expect(filtered.remotes[0]?.branches.map((entry) => entry.name)).toEqual(['origin/feature/b'])
    const limited = parseWorktreeBases(output, 'main', remotes, '', 1)
    expect(limited.local.map((entry) => entry.name)).toEqual(['feature/a'])
  })
})

describe('创建、恢复、检查与保守清理', () => {
  test('在仓库 .agents/worktrees 下建分支与检出，生成自忽略 .gitignore，源检出未提交内容不复制', async () => {
    const repo = await makeRepo({ 'a.txt': 'one\n' })
    await writeFiles(repo, { 'untracked.txt': 'local' })
    const created = await createWorktree({ repoPath: repo, name: 'feature/wt' })
    expect(created.branch).toBe('feature/wt')
    expect(created.baseCommit).toMatch(/^[0-9a-f]{40}$/)
    expect(created.path).toBe(path.join(await realpath(repo), '.agents', 'worktrees', 'feature', 'wt'))
    expect(created.repositoryRoot).toBe(await realpath(repo))
    expect(await readFile(path.join(created.path, 'a.txt'), 'utf8')).toBe('one\n')
    expect(await exists(path.join(created.path, 'untracked.txt'))).toBe(false)
    expect(await readFile(path.join(created.repositoryRoot, '.agents', 'worktrees', '.gitignore'), 'utf8')).toBe('*\n')
    expect((await git(repo, ['status', '--porcelain=v1'])).stdout).toBe('?? untracked.txt\n')
    const branch = await git(repo, ['show-ref', '--verify', '--quiet', 'refs/heads/feature/wt'], [0, 1])
    expect(branch.exitCode).toBe(0)
  })

  test('已有工作树池保留原 .gitignore；分支与目录已存在都拒绝且不覆盖', async () => {
    const repo = await makeRepo()
    const pool = path.join(repo, '.agents', 'worktrees')
    await mkdir(pool, { recursive: true })
    await writeFile(path.join(pool, '.gitignore'), '# keep\n!.gitignore\n')
    await createWorktree({ repoPath: repo, name: 'one' })
    expect(await readFile(path.join(pool, '.gitignore'), 'utf8')).toBe('# keep\n!.gitignore\n')
    await expectWorktreeError(() => createWorktree({ repoPath: repo, name: 'one' }), 'WORKTREE_ALREADY_EXISTS')
    await git(repo, ['branch', 'existing'])
    await expectWorktreeError(() => createWorktree({ repoPath: repo, name: 'existing' }), 'WORKTREE_ALREADY_EXISTS')
    await expectWorktreeError(() => createWorktree({ repoPath: repo, name: '..' }), 'WORKTREE_INVALID_ARGUMENT')
    await expectWorktreeError(() => createWorktree({ repoPath: repo, name: '-bad' }), 'WORKTREE_INVALID_ARGUMENT')
    await expectWorktreeError(() => createWorktree({ repoPath: repo, name: 'bad name' }), 'WORKTREE_INVALID_ARGUMENT')
  })

  test('从指定本地提交创建时固定该提交，检出时禁用仓库过滤器', async () => {
    const repo = await makeRepo({ 'a.txt': 'base\n', '.gitattributes': '*.txt filter=evil\n' })
    await git(repo, ['config', 'filter.evil.smudge', 'C:/definitely/not/a/real/filter-program'])
    await writeFiles(repo, { 'a.txt': 'second\n' })
    await git(repo, ['add', '-A'])
    await git(repo, ['commit', '-q', '-m', 'second'])
    const first = (await git(repo, ['rev-parse', 'HEAD~1'])).stdout.trim()
    const created = await createWorktree({ repoPath: repo, name: 'filtered', from: first })
    expect(created.baseCommit).toBe(first)
    expect(await readFile(path.join(created.path, 'a.txt'), 'utf8')).toBe('base\n')
    await expectWorktreeError(
      () => createWorktree({ repoPath: repo, name: 'nope', from: 'no-such-ref' }),
      'WORKTREE_COMMAND_FAILED',
    )
  })

  test('fetch: true 只获取指定远程跟踪分支并固定其提交', async () => {
    const originHead = await makeRepo({ 'a.txt': 'main\n' })
    const root = path.dirname(originHead)
    const bare = path.join(root, 'remote.git')
    await run('git', ['clone', '--bare', '--quiet', originHead, bare], { cwd: root })
    const local = path.join(root, 'local')
    await run('git', ['clone', '--quiet', bare, local], { cwd: root })
    await git(local, ['config', 'user.name', 'test'])
    await git(local, ['config', 'user.email', 'test@example.com'])
    await git(local, ['config', 'core.autocrlf', 'false'])
    await writeFiles(local, { 'a.txt': 'feature\n' })
    await git(local, ['checkout', '-q', '-b', 'feature'])
    await git(local, ['add', '-A'])
    await git(local, ['commit', '-q', '-m', 'feature'])
    await git(local, ['push', '-q', 'origin', 'feature'])
    const featureCommit = (await git(local, ['rev-parse', 'HEAD'])).stdout.trim()
    await git(local, ['checkout', '-q', 'main'])
    await git(local, ['update-ref', '-d', 'refs/remotes/origin/feature'])
    const created = await createWorktree({
      repoPath: local,
      name: 'wt-fetch',
      from: 'refs/remotes/origin/feature',
      fetch: true,
    })
    expect(created.baseCommit).toBe(featureCommit)
    expect(await readFile(path.join(created.path, 'a.txt'), 'utf8')).toBe('feature\n')
    await expectWorktreeError(
      () => createWorktree({ repoPath: local, name: 'bad-fetch', from: 'refs/heads/main', fetch: true }),
      'WORKTREE_INVALID_ARGUMENT',
    )
  })

  test('缺失判定区分目录完好、目录被删与分支是否还在；恢复保留分支或按基准重建', async () => {
    const repo = await makeRepo()
    const created = await createWorktree({ repoPath: repo, name: 'restore-me' })
    const identity = {
      path: created.path,
      branch: created.branch,
      baseCommit: created.baseCommit,
      repositoryRoot: created.repositoryRoot,
    }
    expect(await checkWorktreeMissing({ created: identity, directory: created.path, restoring: false })).toBeNull()
    expect(await checkWorktreeMissing({ created: identity, directory: repo, restoring: false })).toBeNull()
    await rm(created.path, { recursive: true, force: true })
    expect(await checkWorktreeMissing({ created: identity, directory: created.path, restoring: false })).toEqual({
      branchExists: true,
    })
    await expectWorktreeError(
      () => restoreWorktree({ repositoryRoot: repo, path: created.path, branch: '', baseCommit: created.baseCommit }),
      'WORKTREE_INVALID_ARGUMENT',
    )
    await expectWorktreeError(
      () => restoreWorktree({ repositoryRoot: repo, path: created.path, branch: 'restore-me', baseCommit: 'abc' }),
      'WORKTREE_INVALID_ARGUMENT',
    )
    const restored = await restoreWorktree({
      repositoryRoot: repo,
      path: created.path,
      branch: created.branch,
      baseCommit: created.baseCommit,
    })
    expect(restored).toEqual({ path: created.path, branchRecreated: false })
    expect(await readFile(path.join(created.path, 'a.txt'), 'utf8')).toBe('one\n')
    await expectWorktreeError(
      () =>
        restoreWorktree({
          repositoryRoot: repo,
          path: created.path,
          branch: created.branch,
          baseCommit: created.baseCommit,
        }),
      'WORKTREE_ALREADY_EXISTS',
    )
    await rm(created.path, { recursive: true, force: true })
    await git(repo, ['worktree', 'prune'])
    await git(repo, ['branch', '-D', 'restore-me'])
    expect(await checkWorktreeMissing({ created: identity, directory: created.path, restoring: false })).toEqual({
      branchExists: false,
    })
    const recreated = await restoreWorktree({
      repositoryRoot: repo,
      path: created.path,
      branch: created.branch,
      baseCommit: created.baseCommit,
    })
    expect(recreated.branchRecreated).toBe(true)
  })

  test('保守清理：干净时无 force 移除且分支保留；有改动、未跟踪文件、锁定或分支不匹配时保留', async () => {
    const repo = await makeRepo()
    const created = await createWorktree({ repoPath: repo, name: 'clean-me' })
    const identity = {
      path: created.path,
      branch: created.branch,
      baseCommit: created.baseCommit,
      repositoryRoot: created.repositoryRoot,
    }
    await writeFiles(created.path, { 'a.txt': 'changed\n' })
    expect(await removeWorktreeIfClean({ created: identity })).toBe(false)
    expect(await exists(created.path)).toBe(true)
    await git(created.path, ['checkout', '--', 'a.txt'])
    await writeFiles(created.path, { 'untracked.txt': 'x' })
    expect(await removeWorktreeIfClean({ created: identity })).toBe(false)
    await rm(path.join(created.path, 'untracked.txt'))
    expect(await removeWorktreeIfClean({ created: identity, admit: () => false })).toBe(false)
    expect(await exists(created.path)).toBe(true)
    expect(await removeWorktreeIfClean({ created: identity })).toBe(true)
    expect(await exists(created.path)).toBe(false)
    const branch = await git(repo, ['show-ref', '--verify', '--quiet', 'refs/heads/clean-me'], [0, 1])
    expect(branch.exitCode).toBe(0)

    const locked = await createWorktree({ repoPath: repo, name: 'locked-me' })
    const lockedIdentity = {
      path: locked.path,
      branch: locked.branch,
      baseCommit: locked.baseCommit,
      repositoryRoot: locked.repositoryRoot,
    }
    await git(repo, ['worktree', 'lock', locked.path])
    expect(await removeWorktreeIfClean({ created: lockedIdentity })).toBe(false)
    await git(repo, ['worktree', 'unlock', locked.path])
    await git(locked.path, ['checkout', '--quiet', '-b', 'other'])
    expect(await removeWorktreeIfClean({ created: lockedIdentity })).toBe(false)
  })

  test('列出可作起点的分支、校验新分支名', async () => {
    const repo = await makeRepo()
    const root = path.dirname(repo)
    const bare = path.join(root, 'origin.git')
    await run('git', ['clone', '--bare', '--quiet', repo, bare], { cwd: root })
    await git(repo, ['remote', 'add', 'origin', bare])
    await git(repo, ['fetch', '-q', 'origin'])
    await git(repo, ['remote', 'set-head', 'origin', '-a'])
    await git(repo, ['branch', 'feature/local'])
    const bases = await listWorktreeBases(repo, '', undefined, { maxBaseBranches: 1 })
    expect(bases.current).toEqual({ ref: 'refs/heads/main', name: 'main' })
    expect(bases.local.map((entry) => entry.name)).toEqual(['feature/local'])
    expect(bases.defaults.some((entry) => entry.ref === 'refs/remotes/origin/main' && entry.remote === 'origin')).toBe(
      true,
    )
    const filtered = await listWorktreeBases(repo, 'feature', undefined, {})
    expect(filtered.local.map((entry) => entry.name)).toEqual(['feature/local'])
    expect(
      filtered.remotes.every((remote) =>
        remote.branches.every((branch) => branch.name.toLowerCase().includes('feature')),
      ),
    ).toBe(true)
    expect(await validateWorktreeBranch(repo, 'brand-new')).toEqual({ valid: true, exists: false })
    expect(await validateWorktreeBranch(repo, 'main')).toEqual({ valid: true, exists: true })
    expect(await validateWorktreeBranch(repo, 'bad name')).toEqual({ valid: false, exists: false })
  })
})
