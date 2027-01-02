import { describe, expect, test } from 'bun:test'
import type { AgentEvent } from '@poietica/runtime/model'
import { tempDir, waitFor } from '@poietica/testing/core'
import type { ScenarioScript } from '@poietica/testing/runtime'
import { workspacesContract } from '@poietica/workspace/contract'
import { conversationContract } from '../../../contract/conversation'
import { BUSY_SCRIPT, harness } from './helpers'

async function started(script?: ScenarioScript, opts?: { outboxDispatch?: boolean }) {
  const { h, engine } = await harness({
    ...(script === undefined ? {} : { script }),
    ...(opts?.outboxDispatch === undefined ? {} : { outboxDispatch: opts.outboxDispatch }),
  })
  const api = h.client(conversationContract)
  const dir = await tempDir('conv-')
  const ws = await h.client(workspacesContract).call('workspaces.add', { path: dir.path })
  const thread = await api.call('threads.create', { workspaceId: ws.id })
  const finish = async (): Promise<void> => {
    await h.dispose()
    await dir.dispose()
  }
  return { h, engine, api, ws, thread, finish }
}

const runOneBeat = async (h: Awaited<ReturnType<typeof started>>['h']): Promise<void> => {
  await h.clock.advanceAsync(1)
  await h.clock.advanceAsync(20)
}

const runToIdle = async (
  h: Awaited<ReturnType<typeof started>>['h'],
  api: Awaited<ReturnType<typeof started>>['api'],
  threadId: string,
): Promise<void> => {
  let seenBusy = false
  for (let i = 0; i < 60; i++) {
    await h.clock.advanceAsync(20)
    const state = (await api.call('threads.get', { threadId })).state
    if (state !== 'idle') seenBusy = true
    else if (seenBusy) {
      await h.clock.advanceAsync(20)
      await h.clock.advanceAsync(20)
      if ((await api.call('threads.get', { threadId })).state === 'idle') return
    }
  }
}

const submitTurn = (
  api: Awaited<ReturnType<typeof started>>['api'],
  threadId: string,
  clientTurnId: string,
  text: string,
) => api.call('turns.submit', { threadId, clientTurnId, text, attachmentIds: [], skills: [], deliverAs: 'turn' })

describe('conversation core 模块', () => {
  test('CV-1 threads.create 后 hasSession 为 false；第一次 turns.submit 后为 true，会话文件已绑定', async () => {
    const { api, thread, h, engine, finish } = await started()
    expect(thread.hasSession).toBe(false)
    expect(thread.sessionId).toBeNull()
    expect(thread.state).toBe('idle')
    expect(thread.titleSource).toBe('pending')

    await submitTurn(api, thread.id, 'C1', '你好')
    await runOneBeat(h)
    const after = await api.call('threads.get', { threadId: thread.id })
    expect(after.hasSession).toBe(true)
    expect(after.sessionId).toBeString()
    expect(after.title).toBe('你好')
    expect(after.titleSource).toBe('auto')
    expect(engine.opened.length).toBe(1)
    expect(engine.opened[0]!.key).toBe(thread.id)
    expect(engine.opened[0]!.posture).toBe('auto-edit')
    await finish()
  })

  test('CV-4 run.started 携带 clientTurnId（每条都带，界面靠它认轮）', async () => {
    const { api, thread, h, finish } = await started()
    await submitTurn(api, thread.id, 'CLIENT-1', '你好')
    await runOneBeat(h)

    const runs = () =>
      h
        .notifications(conversationContract, 'timeline.events')
        .flatMap((n) => n.events)
        .filter(
          (event): event is Extract<AgentEvent, { type: 'run.started' | 'run.queued' }> =>
            event.type === 'run.started' || event.type === 'run.queued',
        )
    await waitFor(async () => {
      await h.clock.advanceAsync(20)
      return runs().some((event) => event.run.clientTurnId === 'CLIENT-1')
    })
    const stamped = runs().filter((event) => event.run.clientTurnId === 'CLIENT-1')
    const turnId = stamped[0]!.run.turnId
    const onTurn = runs().filter((event) => event.run.turnId === turnId)
    expect(onTurn.every((event) => event.run.clientTurnId === 'CLIENT-1')).toBe(true)
    await finish()
  })

  test('threads.delete 空闲线程：会话文件被删除、threads.removed 发出', async () => {
    const { api, thread, h, finish } = await started()
    await submitTurn(api, thread.id, 'X', 'hi')
    await runToIdle(h, api, thread.id)
    expect((await api.call('threads.get', { threadId: thread.id })).hasSession).toBe(true)
    expect((await api.call('threads.get', { threadId: thread.id })).state).toBe('idle')

    await api.call('threads.delete', { threadId: thread.id })
    expect(h.notifications(conversationContract, 'threads.removed').some((n) => n.threadId === thread.id)).toBe(true)
    const err = await api.call('threads.get', { threadId: thread.id }).catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('conversation.thread_not_found')
    await finish()
  })

  test('P1 历史对话：subscribe / page 冷读不开会话，写的时候才打开；发过增量的通道打开时照旧换代', async () => {
    const { api, thread, h, engine, finish } = await started()
    for (const id of ['A1', 'A2', 'A3']) {
      await submitTurn(api, thread.id, id, `第 ${id} 句`)
      await runToIdle(h, api, thread.id)
    }
    await api.call('threads.close', { threadId: thread.id })
    const opened = engine.opened.length

    const snap = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
    expect(snap.page.items.filter((item) => item.kind === 'turn')).toHaveLength(3)
    const older = await api.call('timeline.page', { threadId: thread.id, agentId: 'main', beforeTurnId: 't3' })
    expect(older.items.filter((item) => item.kind === 'turn')).toHaveLength(2)
    expect(engine.opened.length).toBe(opened)

    const resetsBefore = h.notifications(conversationContract, 'timeline.reset').length
    await submitTurn(api, thread.id, 'B1', '再来一句')
    await runToIdle(h, api, thread.id)
    expect(engine.opened.length).toBe(opened + 1)
    expect(h.notifications(conversationContract, 'timeline.reset').length).toBe(resetsBefore + 1)
    await finish()
  })

  test('P2 断开重连：补发覆盖断线期间的事件，快照不重复', async () => {
    const { api, thread, h, finish } = await started()
    await submitTurn(api, thread.id, 'L1', '第一轮')
    await runToIdle(h, api, thread.id)
    const first = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
    await api.call('timeline.unsubscribe', { threadId: thread.id, agentId: 'main' })

    await submitTurn(api, thread.id, 'L2', '第二轮')
    await runToIdle(h, api, thread.id)
    const caught = await api.call('timeline.catchUp', {
      threadId: thread.id,
      agentId: 'main',
      epoch: first.epoch,
      sinceSeq: first.seq,
    })
    expect(caught.complete).toBe(true)
    expect(caught.latestSeq).toBeGreaterThan(first.seq)
    expect(caught.batches.map((batch) => batch.seq)).toEqual(
      Array.from({ length: caught.batches.length }, (_, i) => first.seq + i + 1),
    )

    const again = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
    const turnIds = again.page.items
      .filter((item) => item.kind === 'turn')
      .map((item) => (item.kind === 'turn' ? item.turnId : ''))
    expect(turnIds).toEqual([...new Set(turnIds)])
    expect(turnIds.length).toBe(2)
    await finish()
  })

  test('打开进行中的线程：订阅快照携带当前回合状态', async () => {
    const { api, thread, h, finish } = await started(BUSY_SCRIPT)
    const idle = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
    expect(idle.turnState).toEqual({ threadId: thread.id, state: 'idle', error: null, startedAt: null })
    await submitTurn(api, thread.id, 'A1', '优化项目的性能，给出前后对比')
    await waitFor(async () => {
      await h.clock.advanceAsync(20)
      return (await api.call('threads.get', { threadId: thread.id })).state === 'awaiting'
    })
    const latest = h
      .notifications(conversationContract, 'turns.state')
      .filter((item) => item.threadId === thread.id)
      .at(-1)
    if (latest === undefined) throw new Error('尚未产生回合状态通知')
    expect(latest.state).toBe('awaiting')
    const snapshot = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
    expect(snapshot.page.items.some((item) => item.kind === 'turn')).toBe(true)
    expect(snapshot.turnState).toEqual(latest)
    await finish()
  })

  test('工作区被移除：该工作区的线程被级联删除', async () => {
    const { api, thread, h, ws, finish } = await started(undefined, { outboxDispatch: true })
    await submitTurn(api, thread.id, 'Y', 'hi')
    await runOneBeat(h)
    await h.client(workspacesContract).call('workspaces.remove', { workspaceId: ws.id })
    await h.clock.advanceAsync(300)
    await new Promise((r) => setTimeout(r, 20))
    expect(h.notifications(conversationContract, 'threads.removed').some((n) => n.threadId === thread.id)).toBe(true)
    await finish()
  })
})
