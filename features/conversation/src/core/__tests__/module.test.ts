import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import type { AgentEvent } from '@poietica/agent-model'
import { attachmentsContract } from '@poietica/feature-attachments/contract'
import { JournalServiceToken } from '@poietica/feature-journal/core-api'
import { workspacesContract } from '@poietica/feature-workspaces/contract'
import type { TypedRpcClient } from '@poietica/rpc'
import type { ScenarioScript } from '@poietica/runtime-protocol-testkit'
import { tempDir, waitFor } from '@poietica/test-kit'
import { conversationContract } from '../../contract'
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
  return { h, engine, api, dir, ws, thread, finish }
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

describe('conversation core 模块', () => {
  test('CV-1 threads.create 后 hasSession 为 false；第一次 turns.submit 后为 true，会话文件已绑定', async () => {
    const { api, thread, h, engine, finish } = await started()
    expect(thread.hasSession).toBe(false)
    expect(thread.sessionId).toBeNull()
    expect(thread.state).toBe('idle')
    expect(thread.titleSource).toBe('pending')

    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'C1',
      text: '你好',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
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

  test('CV-3 运行中 turns.submit(turn) 被接受并转为排队；steer 与 followUp 也被接受', async () => {
    const { api, thread, h, finish } = await started(BUSY_SCRIPT)
    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'A',
      text: '第一句',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await waitFor(async () => {
      await h.clock.advanceAsync(20)
      return (await api.call('threads.get', { threadId: thread.id })).state !== 'idle'
    })

    const second = await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'B',
      text: '再来',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    expect(second.submission.status).toBe('pending')

    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'C',
      text: '插话',
      attachmentIds: [],
      skills: [],
      deliverAs: 'steer',
    })
    const followUp = await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'D',
      text: '排队',
      attachmentIds: [],
      skills: [],
      deliverAs: 'followUp',
    })
    expect(followUp.submission.status).toBe('pending')
    await runOneBeat(h)
    await finish()
  })

  test('CV-4 run.started 携带 clientTurnId（每条都带，界面靠它认轮）', async () => {
    const { api, thread, h, finish } = await started()
    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'CLIENT-1',
      text: '你好',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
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
    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'X',
      text: 'hi',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await runToIdle(h, api, thread.id)
    expect((await api.call('threads.get', { threadId: thread.id })).hasSession).toBe(true)
    expect((await api.call('threads.get', { threadId: thread.id })).state).toBe('idle')

    await api.call('threads.delete', { threadId: thread.id })
    expect(h.notifications(conversationContract, 'threads.removed').some((n) => n.threadId === thread.id)).toBe(true)
    const err = await api.call('threads.get', { threadId: thread.id }).catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe('conversation.thread_not_found')
    await finish()
  })

  test('时间线订阅：没有会话时返回空页，不打开会话', async () => {
    const { api, thread, engine, finish } = await started()
    const snap = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
    expect(snap.page.items).toEqual([])
    expect(snap.epoch).toBeGreaterThan(0)
    expect(engine.opened.length).toBe(0)
    await finish()
  })

  test('R-03 T2 冷打开的历史对话：subscribe 不发 reset，epoch 与之后的 events 一致', async () => {
    const { api, thread, h, finish } = await started()
    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'A1',
      text: '第一句',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await runToIdle(h, api, thread.id)
    const forked = await api.call('threads.fork', { threadId: thread.id })

    const resetsBefore = h.notifications(conversationContract, 'timeline.reset').length
    const snap = await api.call('timeline.subscribe', { threadId: forked.id, agentId: 'main' })
    expect(h.notifications(conversationContract, 'timeline.reset').length).toBe(resetsBefore)

    await api.call('turns.submit', {
      threadId: forked.id,
      clientTurnId: 'F1',
      text: '再来一句',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await runOneBeat(h)
    await h.clock.advanceAsync(20)
    const events = h.notifications(conversationContract, 'timeline.events').filter((n) => n.threadId === forked.id)
    expect(events.length).toBeGreaterThan(0)
    expect(events.every((n) => n.epoch === snap.epoch)).toBe(true)
    await finish()
  })

  test('P1 历史对话：subscribe / page 冷读不开会话，写的时候才打开；发过增量的通道打开时照旧换代', async () => {
    const { api, thread, h, engine, finish } = await started()
    for (const id of ['A1', 'A2', 'A3']) {
      await api.call('turns.submit', {
        threadId: thread.id,
        clientTurnId: id,
        text: `第 ${id} 句`,
        attachmentIds: [],
        skills: [],
        deliverAs: 'turn',
      })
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
    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'B1',
      text: '再来一句',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await runToIdle(h, api, thread.id)
    expect(engine.opened.length).toBe(opened + 1)
    expect(h.notifications(conversationContract, 'timeline.reset').length).toBe(resetsBefore + 1)
    await finish()
  })

  test('P2 断开重连：补发覆盖断线期间的事件，快照不重复', async () => {
    const { api, thread, h, finish } = await started()
    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'L1',
      text: '第一轮',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await runToIdle(h, api, thread.id)
    const first = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
    await api.call('timeline.unsubscribe', { threadId: thread.id, agentId: 'main' })

    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'L2',
      text: '第二轮',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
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

  test('P2 Journal 被清空：冷读时从会话文件回填，之后不再依赖文件', async () => {
    const { api, thread, h, engine, finish } = await started()
    for (const id of ['R1', 'R2']) {
      await api.call('turns.submit', {
        threadId: thread.id,
        clientTurnId: id,
        text: `第 ${id} 句`,
        attachmentIds: [],
        skills: [],
        deliverAs: 'turn',
      })
      await runToIdle(h, api, thread.id)
    }
    await api.call('threads.close', { threadId: thread.id })
    const journal = h.kernel.services.get(JournalServiceToken)
    journal.clear(thread.id)
    expect(journal.latestSeq(thread.id, 'main')).toBe(0)

    const snap = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
    expect(snap.page.items.filter((item) => item.kind === 'turn')).toHaveLength(2)
    await waitFor(() => journal.latestSeq(thread.id, 'main') > 0)

    engine.sessionFiles.readPage = async () => {
      throw new Error('会话文件已不可读')
    }
    const older = await api.call('timeline.page', { threadId: thread.id, agentId: 'main', beforeTurnId: 't2' })
    expect(older.items.filter((item) => item.kind === 'turn')).toHaveLength(1)
    await finish()
  })

  test('P2 Journal 已落 committed 事件：会话文件没了也能冷读头页与旧页', async () => {
    const { api, thread, h, engine, finish } = await started()
    for (const id of ['J1', 'J2']) {
      await api.call('turns.submit', {
        threadId: thread.id,
        clientTurnId: id,
        text: `第 ${id} 句`,
        attachmentIds: [],
        skills: [],
        deliverAs: 'turn',
      })
      await runToIdle(h, api, thread.id)
    }
    await api.call('threads.close', { threadId: thread.id })
    const opened = engine.opened.length
    engine.sessionFiles.readPage = async () => {
      throw new Error('会话文件已不可读')
    }

    const snap = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
    expect(snap.page.items.filter((item) => item.kind === 'turn')).toHaveLength(2)
    expect(snap.page.outline?.map((entry) => entry.prompt)).toEqual(['第 J1 句', '第 J2 句'])
    const older = await api.call('timeline.page', { threadId: thread.id, agentId: 'main', beforeTurnId: 't2' })
    expect(older.items.filter((item) => item.kind === 'turn')).toHaveLength(1)
    expect(engine.opened.length).toBe(opened)
    await finish()
  })

  test('P1 还没落过盘的线程：timeline.page 交空页，不为一次读签发会话', async () => {
    const { api, thread, engine, finish } = await started()
    const page = await api.call('timeline.page', { threadId: thread.id, agentId: 'main', beforeTurnId: 't1' })
    expect(page.items).toEqual([])
    expect(engine.opened.length).toBe(0)
    await finish()
  })

  test('工作区被移除：该工作区的线程被级联删除', async () => {
    const { api, thread, h, ws, finish } = await started(undefined, { outboxDispatch: true })
    await api.call('turns.submit', {
      threadId: thread.id,
      clientTurnId: 'Y',
      text: 'hi',
      attachmentIds: [],
      skills: [],
      deliverAs: 'turn',
    })
    await runOneBeat(h)
    await h.client(workspacesContract).call('workspaces.remove', { workspaceId: ws.id })
    await h.clock.advanceAsync(300)
    await new Promise((r) => setTimeout(r, 20))
    expect(h.notifications(conversationContract, 'threads.removed').some((n) => n.threadId === thread.id)).toBe(true)
    await finish()
  })

  describe('R-07 附件引用登记', () => {
    const SWEEP_PUSH_MS = 25 * 60 * 60 * 1000
    type AttachmentsClient = TypedRpcClient<typeof attachmentsContract>

    const importWithCanary = async (attachments: AttachmentsClient, dirPath: string, name: string) => {
      const source = path.join(dirPath, name)
      fs.writeFileSync(source, name)
      const used = (await attachments.call('attachments.importPaths', { paths: [source] })).attachments[0]!
      const canarySource = path.join(dirPath, `canary-${name}`)
      fs.writeFileSync(canarySource, 'canary')
      const canary = (await attachments.call('attachments.importPaths', { paths: [canarySource] })).attachments[0]!
      return { used, canary }
    }

    const sweepAndAwaitCanary = async (
      h: Awaited<ReturnType<typeof started>>['h'],
      attachments: AttachmentsClient,
      canaryId: string,
    ): Promise<void> => {
      h.clock.advance(SWEEP_PUSH_MS)
      await waitFor(
        async () => (await attachments.call('attachments.get', { attachmentId: canaryId }).catch(() => null)) === null,
        { message: 'canary 没有被回收，这一趟 sweep 没跑起来' },
      )
    }

    test('T6 交接失败的提交：附件仍被引用，25 小时回收后重试不再报 not_found', async () => {
      const { h, engine, api, dir, finish } = await started()
      const attachments = h.client(attachmentsContract)
      const { used, canary } = await importWithCanary(attachments, dir.path, 'note.txt')
      const thread = await api.call('threads.create', {
        workspaceId: (await h.client(workspacesContract).call('workspaces.list', {})).workspaces[0]!.id,
      })

      const realOpen = engine.openSession.bind(engine)
      engine.openSession = () => Promise.reject(new Error('工作区目录已改名'))
      await api.call('turns.submit', {
        threadId: thread.id,
        clientTurnId: 'R-07-T6',
        text: '带附件的一句',
        attachmentIds: [used.id],
        skills: [],
        deliverAs: 'turn',
      })
      await new Promise((r) => setTimeout(r, 30))

      const failed = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
      expect(failed.submissions.some((s) => s.status === 'failed')).toBe(true)

      await sweepAndAwaitCanary(h, attachments, canary.id)
      expect((await attachments.call('attachments.get', { attachmentId: used.id })).id).toBe(used.id)

      engine.openSession = realOpen
      await api.call('submissions.retry', { clientTurnId: 'R-07-T6' })
      await runOneBeat(h)
      await waitFor(async () => {
        const snap = await api.call('timeline.subscribe', { threadId: thread.id, agentId: 'main' })
        return snap.submissions.every((s) => s.status !== 'failed')
      })
      await finish()
    })

    test('T7 分支继承引用：删掉原线程后附件文件仍在', async () => {
      const { h, api, dir, finish } = await started()
      const attachments = h.client(attachmentsContract)
      const { used, canary } = await importWithCanary(attachments, dir.path, 'branch.txt')
      const thread = await api.call('threads.create', {
        workspaceId: (await h.client(workspacesContract).call('workspaces.list', {})).workspaces[0]!.id,
      })

      await api.call('turns.submit', {
        threadId: thread.id,
        clientTurnId: 'R-07-T7',
        text: '第一句',
        attachmentIds: [used.id],
        skills: [],
        deliverAs: 'turn',
      })
      await runToIdle(h, api, thread.id)

      const forked = await api.call('threads.fork', { threadId: thread.id })
      await api.call('threads.delete', { threadId: thread.id })

      await sweepAndAwaitCanary(h, attachments, canary.id)
      expect((await attachments.call('attachments.get', { attachmentId: used.id })).id).toBe(used.id)
      void forked
      await finish()
    })
  })
})
