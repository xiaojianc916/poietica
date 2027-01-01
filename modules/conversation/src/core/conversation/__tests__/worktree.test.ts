import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { workspacesContract } from '@poietica/domain-workspace/contract'
import { waitFor } from '@poietica/testing/core'
import { conversationContract } from '../../../contract/conversation'
import { harness } from './helpers'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function runGit(cwd: string, args: readonly string[]): string {
  const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString()
}

async function git(cwd: string, args: readonly string[]): Promise<string> {
  return runGit(cwd, args)
}

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'poietica-conv-wt-'))
  roots.push(root)
  const repoPath = path.join(root, 'repo')
  runGit(root, ['init', '--quiet', '--initial-branch=main', repoPath])
  await git(repoPath, ['config', 'user.name', 'test'])
  await git(repoPath, ['config', 'user.email', 'test@example.com'])
  await writeFile(path.join(repoPath, 'a.txt'), 'one\n')
  await git(repoPath, ['add', '-A'])
  await git(repoPath, ['commit', '-q', '-m', 'init'])
  const { h, engine } = await harness()
  const api = h.client(conversationContract)
  const workspaces = h.client(workspacesContract)
  const source = await workspaces.call('workspaces.add', { path: repoPath })
  const realRepo = await realpath(repoPath)
  const finish = async (): Promise<void> => {
    await h.dispose()
  }
  return { root, repoPath, realRepo, h, engine, api, workspaces, source, finish }
}

async function submitTurn(
  api: {
    call(name: 'turns.submit', params: unknown): Promise<unknown>
  },
  threadId: string,
  clientTurnId: string,
  text: string,
): Promise<void> {
  await api.call('turns.submit', {
    threadId,
    clientTurnId,
    text,
    attachmentIds: [],
    skills: [],
    deliverAs: 'turn',
  })
}

async function beat(h: { clock: { advanceAsync(ms: number): Promise<void> } }, times = 1): Promise<void> {
  for (let i = 0; i < times; i += 1) await h.clock.advanceAsync(20)
}

async function waitOpened(t: Awaited<ReturnType<typeof setup>>, count: number): Promise<void> {
  await waitFor(
    async () => {
      await beat(t.h)
      return t.engine.opened.length >= count
    },
    { timeoutMs: 15_000, message: '等待引擎打开会话' },
  )
}

async function waitIdle(t: Awaited<ReturnType<typeof setup>>, threadId: string): Promise<void> {
  await waitFor(
    async () => {
      await beat(t.h)
      const thread = await t.api.call('threads.get', { threadId })
      return thread.state === 'idle' && thread.hasSession
    },
    { timeoutMs: 15_000, message: '等待轮次结束' },
  )
}

describe('对话工作树', () => {
  test('首条消息前创建并进入工作树，引擎在 .agents/worktrees/<branch> 打开会话；归档清理目录但保留分支', async () => {
    const t = await setup()
    const thread = await t.api.call('threads.create', {
      workspaceId: t.source.id,
      worktree: { from: null, name: 'feature/wt' },
    })
    expect(thread.workspaceId).toBe(t.source.id)
    expect(thread.sourceWorkspaceId).toBe(t.source.id)
    expect(thread.worktree).toBeNull()
    await submitTurn(t.api, thread.id, 'c1', '你好')
    await waitOpened(t, 1)
    const opened = t.engine.opened[0]!
    const expectedPath = path.join(t.realRepo, '.agents', 'worktrees', 'feature', 'wt')
    expect(opened.cwd).toBe(expectedPath)
    const after = await t.api.call('threads.get', { threadId: thread.id })
    expect(after.workspaceId).not.toBe(t.source.id)
    expect(after.sourceWorkspaceId).toBe(t.source.id)
    expect(after.worktree).toMatchObject({
      path: expectedPath,
      branch: 'feature/wt',
      from: null,
      repositoryRoot: t.realRepo,
    })
    const workspaces = await t.workspaces.call('workspaces.list', {})
    const worktreeWorkspace = workspaces.workspaces.find((row) => row.id === after.workspaceId)
    expect(worktreeWorkspace).toMatchObject({ mode: 'worktree', sourceWorkspaceId: t.source.id })
    expect(await git(t.repoPath, ['show-ref', '--verify', '--quiet', 'refs/heads/feature/wt'])).toBe('')
    await waitIdle(t, thread.id)

    await t.api.call('threads.setArchived', { threadId: thread.id, archived: true })
    await waitFor(
      async () => {
        const cleanup = await t.api.call('threads.worktreeCleanup', { threadId: thread.id, revision: null })
        return cleanup?.status === 'removed'
      },
      { timeoutMs: 15_000, message: '等待工作树清理' },
    )
    const listed = await t.workspaces.call('workspaces.list', {})
    expect(listed.workspaces.some((row) => row.id === after.workspaceId)).toBe(false)
    await expect(realpath(expectedPath)).rejects.toThrow()
    expect(await git(t.repoPath, ['show-ref', '--verify', '--quiet', 'refs/heads/feature/wt'])).toBe('')
    await t.finish()
  })

  test('创建失败保留请求与失败信息并暂留消息；改名重试成功，撤回则回源工作区继续', async () => {
    const t = await setup()
    await git(t.repoPath, ['branch', 'taken'])
    const thread = await t.api.call('threads.create', {
      workspaceId: t.source.id,
      worktree: { from: null, name: 'taken' },
    })
    await submitTurn(t.api, thread.id, 'c1', '第一条')
    const failed = await waitFor(
      async () => {
        await beat(t.h)
        const state = await t.api.call('threads.worktreeState', { threadId: thread.id })
        return state.worktree.failure ?? false
      },
      { timeoutMs: 15_000, message: '等待创建失败' },
    )
    expect(failed).toMatchObject({ branch: 'taken', exists: true, phase: 'prepare' })
    const paused = await t.api.call('threads.worktreeState', { threadId: thread.id })
    expect(paused.worktree.waiting).toBe('creation')
    expect(t.engine.opened.length).toBe(0)
    const waitingThread = await t.api.call('threads.get', { threadId: thread.id })
    expect(waitingThread.workspaceId).toBe(t.source.id)

    await t.api.call('threads.requestWorktree', { threadId: thread.id, from: null, name: 'renamed' })
    await t.api.call('threads.retryWorktree', { threadId: thread.id, fetch: true })
    await waitOpened(t, 1)
    expect(t.engine.opened[0]!.cwd).toBe(path.join(t.realRepo, '.agents', 'worktrees', 'renamed'))
    await waitFor(() => t.engine.prompts.length >= 1, { timeoutMs: 15_000, message: '等待第一条消息送达' })
    await waitIdle(t, thread.id)

    const second = await t.api.call('threads.create', {
      workspaceId: t.source.id,
      worktree: { from: null, name: 'taken' },
    })
    await submitTurn(t.api, second.id, 'c2', '第二条')
    await waitFor(
      async () => {
        await beat(t.h)
        const state = await t.api.call('threads.worktreeState', { threadId: second.id })
        return state.worktree.failure ?? false
      },
      { timeoutMs: 15_000, message: '等待第二条创建失败' },
    )
    await t.api.call('threads.cancelWorktree', { threadId: second.id })
    await waitOpened(t, 2)
    await waitFor(() => t.engine.prompts.length >= 2, { timeoutMs: 15_000, message: '等待第二条消息送达' })
    expect(t.engine.opened[1]!.cwd).toBe(t.realRepo)
    expect(t.engine.opened[1]!.key).toBe(second.id)
    await waitIdle(t, second.id)
    await t.finish()
  })

  test('工作树目录被删后消息等待；恢复后继续发送，或回到项目目录并重开引擎会话', async () => {
    const t = await setup()
    const thread = await t.api.call('threads.create', {
      workspaceId: t.source.id,
      worktree: { from: null, name: 'missing-me' },
    })
    await submitTurn(t.api, thread.id, 'c1', '第一条')
    await waitOpened(t, 1)
    await waitFor(() => t.engine.prompts.length >= 1, { timeoutMs: 15_000, message: '等待第一条消息送达' })
    await waitIdle(t, thread.id)
    const opened = await t.api.call('threads.get', { threadId: thread.id })
    const worktreePath = opened.worktree!.path
    await rm(worktreePath, { recursive: true, force: true })
    await submitTurn(t.api, thread.id, 'c2', '第二条')
    const missing = await waitFor(
      async () => {
        await beat(t.h)
        const state = await t.api.call('threads.worktreeState', { threadId: thread.id })
        return state.worktree.waiting === 'restoration' && state.worktree.missing !== null ? state : false
      },
      { timeoutMs: 15_000, message: '等待工作树缺失' },
    )
    if (missing === false) throw new Error('等待工作树缺失失败')
    expect(missing.worktree.missing).toEqual({ branchExists: true })
    expect(missing.checkout).toMatchObject({ state: 'pending' })

    await t.api.call('threads.restoreWorktree', { threadId: thread.id })
    await waitFor(() => t.engine.prompts.length >= 2, { timeoutMs: 15_000, message: '等待第二条消息送达' })
    await waitIdle(t, thread.id)
    await waitFor(
      async () => {
        await beat(t.h)
        const state = await t.api.call('threads.worktreeState', { threadId: thread.id })
        return state.worktree.missing === null && state.worktree.restoration === null
      },
      { timeoutMs: 15_000, message: '等待工作树恢复状态' },
    )
    expect((await realpath(worktreePath)).length).toBeGreaterThan(0)

    await rm(worktreePath, { recursive: true, force: true })
    await submitTurn(t.api, thread.id, 'c3', '第三条')
    await waitFor(
      async () => {
        await beat(t.h)
        const state = await t.api.call('threads.worktreeState', { threadId: thread.id })
        return state.worktree.waiting === 'restoration'
      },
      { timeoutMs: 15_000, message: '等待第二次缺失' },
    )
    await t.api.call('threads.continueInProject', { threadId: thread.id })
    await waitFor(() => t.engine.opened.length >= 2 && t.engine.prompts.length >= 3, {
      timeoutMs: 15_000,
      message: '等待在项目目录重开会话并送达第三条消息',
    })
    expect(t.engine.opened.at(-1)!.cwd).toBe(t.realRepo)
    const after = await t.api.call('threads.get', { threadId: thread.id })
    expect(after.workspaceId).toBe(t.source.id)
    expect(after.worktree).not.toBeNull()
    await waitIdle(t, thread.id)
    const state = await t.api.call('threads.worktreeState', { threadId: thread.id })
    expect(state.worktree.missing).toBeNull()
    await t.finish()
  })

  test('有未提交改动的工作树归档时保留目录', async () => {
    const t = await setup()
    const thread = await t.api.call('threads.create', {
      workspaceId: t.source.id,
      worktree: { from: null, name: 'dirty-wt' },
    })
    await submitTurn(t.api, thread.id, 'c1', '你好')
    await waitOpened(t, 1)
    await waitFor(() => t.engine.prompts.length >= 1, { timeoutMs: 15_000, message: '等待消息送达' })
    await waitIdle(t, thread.id)
    const current = await t.api.call('threads.get', { threadId: thread.id })
    const worktreePath = current.worktree!.path
    await writeFile(path.join(worktreePath, 'a.txt'), 'dirty\n')
    await t.api.call('threads.setArchived', { threadId: thread.id, archived: true })
    await waitFor(
      async () => {
        const cleanup = await t.api.call('threads.worktreeCleanup', { threadId: thread.id, revision: null })
        return cleanup?.status === 'retained'
      },
      { timeoutMs: 15_000, message: '等待保留肮脏工作树' },
    )
    expect((await realpath(worktreePath)).length).toBeGreaterThan(0)
    await t.finish()
  })
})
