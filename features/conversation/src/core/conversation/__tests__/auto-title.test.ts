import { describe, expect, test } from 'bun:test'
import { conversationContract } from '../../../contract/conversation'
import { harness } from './helpers'

// 自动总结标题的接线（omp 知识 #17）：omp 的首句兜底 → 总结成功替换 → 失败保留兜底。
async function started(autoTitle?: (text: string) => string | null | undefined) {
  const { h, engine } = await harness(autoTitle === undefined ? {} : { autoTitle })
  const api = h.client(conversationContract)
  const workspaces = h.client((await import('@poietica/feature-workspaces/contract')).workspacesContract)
  const { tempDir } = await import('@poietica/testing/core')
  const dir = await tempDir('conv-title-')
  const ws = await workspaces.call('workspaces.add', { path: dir.path })
  const thread = await api.call('threads.create', { workspaceId: ws.id })
  const submit = (clientTurnId: string, text: string) =>
    api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId,
      text,
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
  return {
    h,
    api,
    engine,
    thread,
    submit,
    finish: async () => {
      await h.dispose()
      await dir.dispose()
    },
  }
}

const beat = async (h: Awaited<ReturnType<typeof harness>>['h']): Promise<void> => {
  await h.clock.advanceAsync(1)
  await h.clock.advanceAsync(20)
}

describe('自动总结标题的接线（omp 知识 #17）', () => {
  test('T1 总结成功：先写首句兜底，随后被 omp 的标题替换', async () => {
    const { api, thread, submit, finish, h } = await started((text) => `总结：${text.slice(0, 4)}`)
    await submit('C1', '帮我修一下登录页的样式问题')
    const immediate = await api.call('threads.get', { threadId: thread.id })
    expect(immediate.titleSource).not.toBe('pending')

    await beat(h)
    const after = await api.call('threads.get', { threadId: thread.id })
    expect(after.title).toBe('总结：帮我修一')
    expect(after.titleSource).toBe('auto')
    await finish()
  })

  test('T3 用户改过名（user）：omp 的总结标题不许覆盖它', async () => {
    const { api, thread, submit, finish, h } = await started(() => 'omp 起的名字')
    await api.call('threads.rename', { threadId: thread.id, title: '我自己起的' })
    await submit('C3', '再问一句别的')
    await beat(h)
    const after = await api.call('threads.get', { threadId: thread.id })
    expect(after.title).toBe('我自己起的')
    expect(after.titleSource).toBe('user')
    await finish()
  })
})

describe('会话名以 omp 为唯一产地（P4）', () => {
  test('N1 改名先写进引擎的会话，再改线程行；分叉的名字也写进新会话', async () => {
    const { api, thread, submit, finish, h, engine } = await started()
    await submit('C1', '第一句')
    await beat(h)
    await beat(h)
    const renamed = await api.call('threads.rename', { threadId: thread.id, title: '  我起的名字  ' })
    expect(renamed.title).toBe('我起的名字')
    expect([...engine.sessionNames.values()]).toEqual(['我起的名字'])

    const forked = await api.call('threads.fork', { threadId: thread.id })
    expect(forked.title).toBe('我起的名字（分支）')
    expect([...engine.sessionNames.values()]).toContain('我起的名字（分支）')
    await finish()
  })
})
