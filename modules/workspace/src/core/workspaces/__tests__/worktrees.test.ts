import { afterEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { run, which } from '@poietica/process'
import { openDatabase } from '@poietica/storage/sqlite'
import { fakeClock } from '@poietica/testing/core'
import { migrations } from '../migrations'
import { createWorkspacesRepository } from '../repository'
import { createWorkspacesService } from '../service'
import { createWorktreesService } from '../worktrees'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const exe = await which('git')
  if (exe === null) throw new Error('测试需要 git')
  return (await run(exe, args, { cwd })).stdout
}

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'poietica-ws-wt-'))
  roots.push(root)
  const repoPath = path.join(root, 'repo')
  await run('git', ['init', '--quiet', '--initial-branch=main', repoPath], { cwd: root })
  await git(repoPath, ['config', 'user.name', 'test'])
  await git(repoPath, ['config', 'user.email', 'test@example.com'])
  await writeFile(path.join(repoPath, 'a.txt'), 'one\n')
  await git(repoPath, ['add', '-A'])
  await git(repoPath, ['commit', '-q', '-m', 'init'])
  const db = openDatabase(':memory:')
  for (const m of migrations) db.forModule('workspaces').exec(m.sql)
  const repo = createWorkspacesRepository(db.forModule('workspaces'))
  const clock = fakeClock()
  let changes = 0
  const emitChanged = (): void => {
    changes += 1
  }
  const workspaces = createWorkspacesService({
    repo,
    clock,
    emitChanged,
    transaction: (fn) => fn(),
    onRemoved: () => undefined,
    fs: { isDirectory: (p) => fs.existsSync(p) },
  })
  const worktrees = createWorktreesService({ repo, workspaces, clock, emitChanged })
  const local = workspaces.add(repoPath)
  return { root, repoPath, db, repo, clock, workspaces, worktrees, local, changes: () => changes }
}

async function codeOf(action: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await action()
    return undefined
  } catch (error) {
    return error instanceof AppError ? error.code : undefined
  }
}

describe('worktrees 服务', () => {
  test('读取检出、分支清单与名称校验', async () => {
    const t = await setup()
    const inspect = await t.worktrees.inspectCheckout(t.local.id)
    expect(inspect).toMatchObject({ state: 'ready', checkout: { branch: 'main' } })
    if (inspect.state === 'ready') expect(inspect.checkout.commit).toMatch(/^[0-9a-f]{7,}$/)
    const bases = await t.worktrees.bases(t.local.id, '')
    expect(bases.current).toEqual({ ref: 'refs/heads/main', name: 'main' })
    expect(await t.worktrees.validateName(t.local.id, 'main')).toEqual({ valid: true, exists: true })
    expect(await t.worktrees.validateName(t.local.id, 'feature/x')).toEqual({ valid: true, exists: false })
    expect(await t.worktrees.validateName(t.local.id, 'bad name')).toEqual({ valid: false, exists: false })
    const notGit = await mkdtemp(path.join(tmpdir(), 'poietica-not-git-'))
    roots.push(notGit)
    const plain = t.workspaces.add(notGit)
    expect(await t.worktrees.inspectCheckout(plain.id)).toEqual({ state: 'none' })
    expect(await codeOf(() => t.worktrees.bases(plain.id, ''))).toBe('workspaces.worktree_not_a_checkout')
    t.db.close()
  })

  test('创建工作树生成自动名称并登记工作树工作区；重名报 already_exists', async () => {
    const t = await setup()
    const created = await t.worktrees.create({
      sourceWorkspaceId: t.local.id,
      threadId: 'THREAD01',
      from: null,
      name: null,
      fetch: false,
    })
    expect(created.created.branch).toMatch(/^poietica-[0-9a-f]{8}$/)
    expect(created.workspace).toMatchObject({
      mode: 'worktree',
      sourceWorkspaceId: t.local.id,
      repositoryRoot: created.created.repositoryRoot,
      branch: created.created.branch,
      baseCommit: created.created.baseCommit,
      exists: true,
    })
    expect(created.workspace.path).toBe(created.created.path)
    expect(created.workspace.path).toContain(path.join('.agents', 'worktrees'))
    expect(await readFile(path.join(created.workspace.path, '.gitignore'), 'utf8').catch(() => 'missing')).toBe(
      'missing',
    )
    const gitignore = await readFile(path.join(t.repoPath, '.agents', 'worktrees', '.gitignore'), 'utf8')
    expect(gitignore).toBe('*\n')
    const again = await t.worktrees
      .create({
        sourceWorkspaceId: t.local.id,
        threadId: 'THREAD02',
        from: null,
        name: created.created.branch,
        fetch: false,
      })
      .then(
        () => undefined,
        (error: unknown) => (error instanceof AppError ? error.code : 'other'),
      )
    expect(again).toBe('workspaces.worktree_already_exists')
    t.db.close()
  })

  test('缺失检查、恢复与保守清理，清理后删除工作树工作区记录但保留分支', async () => {
    const t = await setup()
    const { workspace, created } = await t.worktrees.create({
      sourceWorkspaceId: t.local.id,
      threadId: 'T1',
      from: null,
      name: 'feature/wt',
      fetch: false,
    })
    expect(await t.worktrees.checkMissing(workspace.id, created.path, false)).toBeNull()
    await rm(created.path, { recursive: true, force: true })
    expect(await t.worktrees.checkMissing(workspace.id, created.path, false)).toEqual({ branchExists: true })
    expect(await t.worktrees.restore(workspace.id)).toEqual({ path: created.path, branchRecreated: false })
    expect(await t.worktrees.checkMissing(workspace.id, created.path, false)).toBeNull()
    await writeFile(path.join(created.path, 'a.txt'), 'dirty\n')
    expect(await t.worktrees.removeClean(workspace.id)).toBe(false)
    expect(await t.worktrees.checkMissing(workspace.id, created.path, false)).toBeNull()
    await git(created.path, ['checkout', '--', 'a.txt'])
    expect(await t.worktrees.removeClean(workspace.id)).toBe(true)
    expect(t.workspaces.get(workspace.id)).toBeNull()
    expect(await t.worktrees.checkMissing(workspace.id, created.path, false)).toBeNull()
    const branch = await git(t.repoPath, ['show-ref', '--verify', '--quiet', 'refs/heads/feature/wt']).catch(
      () => 'missing',
    )
    expect(branch).not.toBe('missing')
    t.db.close()
  })
})
