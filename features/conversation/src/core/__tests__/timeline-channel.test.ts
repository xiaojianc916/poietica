import { describe, expect, test } from 'bun:test'
import { BATCH_WINDOW_MS, TimelineChannel, TimelineHub } from '@poietica/feature-timeline/core'
import type { AgentEvent } from '@poietica/runtime/model'
import { fakeClock } from '@poietica/testing/core'

const at = '2026-01-01T00:00:00.000Z'

const event = (n: number): AgentEvent => ({
  type: 'agent.updated',
  durability: 'committed',
  schema: 1,
  at,
  meta: { activity: 'turn', agent: { contextTokens: n } },
})

describe('CV-9 TimelineChannel', () => {
  test('16ms 合批：同一窗口内 3 次 push 只发 1 条通知', () => {
    const clock = fakeClock()
    const batches: { epoch: number; seq: number; events: readonly AgentEvent[] }[] = []
    let epoch = 1
    const channel = new TimelineChannel(1, () => ++epoch, clock, {
      events: (p) => batches.push(p),
      reset: () => undefined,
    })
    channel.push([event(1)])
    channel.push([event(2)])
    channel.push([event(3)])
    expect(batches.length).toBe(0)
    clock.advance(BATCH_WINDOW_MS)
    expect(batches.length).toBe(1)
    expect(batches[0]!.seq).toBe(1)
    expect(batches[0]!.events.length).toBe(3)
    channel.dispose()
  })

  test('catchUp 在缓冲内返回 complete:true，超出返回 complete:false', () => {
    const clock = fakeClock()
    const channel = new TimelineChannel(1, () => 2, clock, { events: () => undefined, reset: () => undefined })
    channel.push([event(1)])
    channel.flush()
    channel.push([event(2)])
    channel.flush()
    expect(channel.catchUp(1, 1).complete).toBe(true)
    expect(channel.catchUp(1, 1).batches.map((b) => b.seq)).toEqual([2])
    expect(channel.catchUp(1, 0).complete).toBe(true)
    expect(channel.catchUp(99, 0).complete).toBe(false)
    channel.dispose()
  })

  test('reset 换一个更大的 epoch 并发出 reset 通知', () => {
    const clock = fakeClock()
    const resets: number[] = []
    const channel = new TimelineChannel(1, () => 7, clock, {
      events: () => undefined,
      reset: (p) => resets.push(p.epoch),
    })
    channel.push([event(1)])
    channel.flush()
    channel.reset()
    expect(resets).toEqual([7])
    expect(channel.position()).toEqual({ epoch: 7, seq: 0 })
    channel.dispose()
  })

  test('R-05 M3 dropHistory 丢历史但不换 epoch / 不重置 seq / 不通知 UI', () => {
    const clock = fakeClock()
    const resets: number[] = []
    const channel = new TimelineChannel(1, () => 7, clock, {
      events: () => undefined,
      reset: (p) => resets.push(p.epoch),
    })
    channel.push([event(1)])
    channel.flush()
    channel.push([event(2)])
    channel.flush()
    channel.push([event(3)])
    channel.flush()

    channel.dropHistory()
    expect(resets).toEqual([])
    expect(channel.position()).toEqual({ epoch: 1, seq: 3 })
    const caught = channel.catchUp(1, 1)
    expect(caught.complete).toBe(false)
    expect(caught.latestSeq).toBe(3)
    expect(caught.batches).toEqual([])
    channel.dispose()
  })
})

describe('TimelineHub', () => {
  test('R-04 S1 两个进程的首个 epoch 不相等（随机起点）', () => {
    const clock = fakeClock()
    const epochs: number[] = []
    for (let i = 0; i < 20; i += 1) {
      const hub = new TimelineHub({ clock, emitEvents: () => undefined, emitReset: () => undefined })
      epochs.push(hub.position('t1', 'main').epoch)
      hub.dispose()
    }
    expect(new Set(epochs).size).toBe(epochs.length)
  })

  test('resetAdvanced 只动该线程里发过增量的通道', () => {
    const clock = fakeClock()
    const resets: { threadId: string; agentId: string; epoch: number }[] = []
    const hub = new TimelineHub({
      clock,
      emitEvents: () => undefined,
      emitReset: (p) => resets.push({ threadId: p.threadId, agentId: p.agentId, epoch: p.epoch }),
      epochBase: 1,
    })
    hub.position('t1', 'main')
    hub.position('t1', 'Explorer')
    hub.position('t2', 'main')
    hub.push('t1', 'main', [event(1)])
    hub.push('t2', 'main', [event(2)])
    hub.resetAdvanced('t1')
    expect(resets.map((r) => `${r.threadId}/${r.agentId}`)).toEqual(['t1/main'])
    hub.resetAdvanced('t1')
    expect(resets.length).toBe(1)
    hub.dispose()
  })

  test('R-05 dropHistory 只清该线程的缓存', () => {
    const clock = fakeClock()
    const hub = new TimelineHub({ clock, emitEvents: () => undefined, emitReset: () => undefined, epochBase: 1 })
    hub.push('t1', 'main', [event(1)])
    const t1 = hub.position('t1', 'main')
    hub.push('t2', 'main', [event(1)])
    const t2 = hub.position('t2', 'main')
    expect(hub.catchUp('t1', 'main', t1.epoch, 0).complete).toBe(true)
    expect(hub.catchUp('t2', 'main', t2.epoch, 0).complete).toBe(true)

    hub.dropHistory('t1')
    expect(hub.catchUp('t1', 'main', t1.epoch, 0).complete).toBe(false)
    expect(hub.catchUp('t2', 'main', t2.epoch, 0).complete).toBe(true)
    hub.dispose()
  })
})
