import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type RunResult, run, which } from '@poietica/process'
import { applyPatch, createWorktree, listWorktrees, removeWorktree, worktreeDiff } from '../worktree'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function git(cwd: string, args: readonly string[]): Promise<RunResult> {
  const exe = await which('git')
  if (exe === null) throw new Error('测试需要 git')
  return run(exe, args, { cwd })
}

async function writeFiles(dir: string, files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, content)
  }
}

async function repo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'poietica-worktree-'))
  roots.push(root)
  const dir = path.join(root, 'repo')
  await run('git', ['init', '--quiet', dir], { cwd: root })
  await git(dir, ['config', 'user.name', 'test'])
  await git(dir, ['config', 'user.email', 'test@example.com'])
  await git(dir, ['config', 'core.autocrlf', 'false'])
  await writeFiles(dir, files)
  await git(dir, ['add', '-A'])
  await git(dir, ['commit', '-q', '-m', 'init'])
  return dir
}

async function isolated(main: string, files: Record<string, string>): Promise<{ path: string; patch: string }> {
  const wt = path.join(path.dirname(main), 'wt')
  await createWorktree({ repoPath: main, path: wt, branch: 'poietica/thread-1' })
  await writeFiles(wt, files)
  return { path: wt, patch: await worktreeDiff({ path: wt, base: 'HEAD' }) }
}

async function status(main: string): Promise<string> {
  return (await git(main, ['status', '--porcelain=v1'])).stdout
}

describe('隔离 worktree', () => {
  test('创建、列出、生成补丁并安全应用到主工作区', async () => {
    const main = await repo({ 'a.txt': 'one\n' })
    const wt = path.join(path.dirname(main), 'wt')
    const created = await createWorktree({ repoPath: main, path: wt, branch: 'poietica/thread-1' })
    expect(created).toMatchObject({ path: wt, branch: 'poietica/thread-1', base: 'HEAD' })
    expect((await listWorktrees(main)).some((entry) => entry.branch === 'poietica/thread-1')).toBe(true)

    await writeFiles(wt, { 'b.txt': 'two\n' })
    const patch = await worktreeDiff({ path: wt, base: 'HEAD' })
    expect(patch).toContain('b.txt')
    expect(patch).toContain('+two')
    expect(await applyPatch({ repoPath: main, patch })).toEqual({ applied: true })
    expect(await readFile(path.join(main, 'b.txt'), 'utf8')).toBe('two\n')

    await removeWorktree({ repoPath: main, path: wt, branch: 'poietica/thread-1' })
    expect((await listWorktrees(main)).some((entry) => entry.branch === 'poietica/thread-1')).toBe(false)
  })

  test('主工作区与隔离分支改同一行 → applied:false，主工作区文件、索引和基线不变', async () => {
    const main = await repo({ 'a.txt': 'line1\nline2\nline3\n' })
    const { path: wt, patch } = await isolated(main, { 'a.txt': 'line1\nISOLATED\nline3\n' })
    await writeFiles(main, { 'a.txt': 'line1\nMAIN\nline3\n' })
    await git(main, ['add', '-A'])
    await git(main, ['commit', '-q', '-m', 'main edit'])

    const result = await applyPatch({ repoPath: main, patch })
    expect(result.applied).toBe(false)
    expect(await readFile(path.join(main, 'a.txt'), 'utf8')).toBe('line1\nMAIN\nline3\n')
    expect(await status(main)).toBe('')
    expect((await git(main, ['ls-files', '-u'])).stdout).toBe('')
    expect((await listWorktrees(main)).length).toBe(2)
    await removeWorktree({ repoPath: main, path: wt, branch: 'poietica/thread-1' })
  })

  test('主工作区受影响路径有未提交修改 → 拒绝交付且保留用户修改，不创建新文件', async () => {
    const main = await repo({ 'a.txt': 'base\n' })
    const { patch } = await isolated(main, { 'a.txt': 'isolated\n', 'new.txt': 'created\n' })
    await writeFiles(main, { 'a.txt': 'user edit\n' })

    const result = await applyPatch({ repoPath: main, patch })
    expect(result).toMatchObject({ applied: false })
    expect(await readFile(path.join(main, 'a.txt'), 'utf8')).toBe('user edit\n')
    await expect(readFile(path.join(main, 'new.txt'), 'utf8')).rejects.toThrow()
    expect(await status(main)).toBe(' M a.txt\n')
  })

  test('主工作区受影响路径有已暂存修改 → 同样拒绝交付，暂存内容不变', async () => {
    const main = await repo({ 'a.txt': 'base\n' })
    const { patch } = await isolated(main, { 'a.txt': 'isolated\n' })
    await writeFiles(main, { 'a.txt': 'staged edit\n' })
    await git(main, ['add', 'a.txt'])
    const staged = (await git(main, ['diff', '--cached'])).stdout

    const result = await applyPatch({ repoPath: main, patch })
    expect(result).toMatchObject({ applied: false })
    expect(await readFile(path.join(main, 'a.txt'), 'utf8')).toBe('staged edit\n')
    expect((await git(main, ['diff', '--cached'])).stdout).toBe(staged)
  })

  test('主工作区只有无关文件被修改 → 交付成功且无关修改保留', async () => {
    const main = await repo({ 'a.txt': 'base\n', 'other.txt': 'original\n' })
    const { patch } = await isolated(main, { 'a.txt': 'isolated\n' })
    await writeFiles(main, { 'other.txt': 'user edit\n' })

    expect(await applyPatch({ repoPath: main, patch })).toEqual({ applied: true })
    expect(await readFile(path.join(main, 'a.txt'), 'utf8')).toBe('isolated\n')
    expect(await readFile(path.join(main, 'other.txt'), 'utf8')).toBe('user edit\n')
    expect(await status(main)).toBe('M  a.txt\n M other.txt\n')
  })

  test('补丁重命名旧路径在主工作区有未提交修改 → 拒绝交付，旧文件保持用户修改', async () => {
    const main = await repo({ 'old.txt': 'old content\n' })
    const wt = path.join(path.dirname(main), 'wt')
    await createWorktree({ repoPath: main, path: wt, branch: 'poietica/thread-1' })
    await rename(path.join(wt, 'old.txt'), path.join(wt, 'new.txt'))
    const patch = await worktreeDiff({ path: wt, base: 'HEAD' })
    await writeFiles(main, { 'old.txt': 'user edit\n' })

    const result = await applyPatch({ repoPath: main, patch })
    expect(result).toMatchObject({ applied: false })
    expect(await readFile(path.join(main, 'old.txt'), 'utf8')).toBe('user edit\n')
    await expect(readFile(path.join(main, 'new.txt'), 'utf8')).rejects.toThrow()
  })

  test('主工作区 HEAD 前进且修改不冲突 → 合并结果同时包含两边修改', async () => {
    const base = 'l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\n'
    const main = await repo({ 'a.txt': base })
    const { path: wt, patch } = await isolated(main, { 'a.txt': base.replace('l8', 'ISOLATED') })
    await writeFiles(main, { 'a.txt': base.replace('l1', 'MAIN') })
    await git(main, ['add', '-A'])
    await git(main, ['commit', '-q', '-m', 'main edit'])

    expect(await applyPatch({ repoPath: main, patch })).toEqual({ applied: true })
    expect(await readFile(path.join(main, 'a.txt'), 'utf8')).toBe(base.replace('l1', 'MAIN').replace('l8', 'ISOLATED'))
    await removeWorktree({ repoPath: main, path: wt, branch: 'poietica/thread-1' })
  })
})
