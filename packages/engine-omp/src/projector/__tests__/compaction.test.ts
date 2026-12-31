import { describe, expect, test } from 'bun:test'
import {
  type AgentEvent,
  EMPTY_THREAD_STATE,
  materialize,
  reduceAll,
  type ThreadState,
  type TranscriptItem,
} from '@poietica/runtime/model'
import { LiveProjector } from '../live'

const T0 = 1_700_000_000_000

type CompactionRow = Extract<TranscriptItem, { kind: 'marker' }>

type CompactedEvent = Extract<AgentEvent, { type: 'context.compacted' | 'marker.raised' }>

const fold = (events: readonly AgentEvent[]): ThreadState => reduceAll(EMPTY_THREAD_STATE, events)

function compactionRows(events: readonly (readonly AgentEvent[])[]) {
  const state = fold(events.flat())
  return {
    state,
    rows: materialize(state).items.filter(
      (item): item is CompactionRow => item.kind === 'marker' && item.marker === 'compaction',
    ),
  }
}

describe('压缩标记（legacy compaction-events.test.ts）', () => {
  test('开门与关门是同一条标记，时刻也留在开门处', () => {
    let now = T0
    const p = new LiveProjector({ now: () => now })
    const opened = p.compactionStart({ reason: 'threshold', action: 'context-full' })
    now += 15_000
    const { rows } = compactionRows([opened, p.compactionEnd({ state: 'completed' })])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      markerId: 'compaction-live-1',
      at: new Date(T0).toISOString(),
      payload: { state: 'completed' },
    })
  })

  test('适配器：开门与关门共用同一个号；收口不整页重取，并重报一次上下文占用（审查 R-21-2）', async () => {
    const { fakeOmpSession, eventsOf } = await import('./fixtures/omp-session')
    const fake = await fakeOmpSession()
    fake.feed({ type: 'auto_compaction_start', reason: 'threshold', action: 'context-full' })
    fake.feed({
      type: 'auto_compaction_end',
      action: 'context-full',
      result: { tokensBefore: 120_000, summary: '摘要' },
      aborted: false,
    })

    const markers = eventsOf(fake.events).filter((event): event is CompactedEvent => event.type === 'context.compacted')
    expect(markers).toHaveLength(2)
    const ids = markers.map((event) => event.item.markerId)
    expect(ids[0]).toBe(ids[1])
    const payloads = markers.map((event) => event.item.payload)
    expect(payloads[0]).toMatchObject({ state: 'running', reason: 'threshold', action: 'context-full' })
    expect(payloads[1]).toMatchObject({ state: 'completed', tokensBefore: 120_000, summary: '摘要' })
    expect(fake.events.some((event) => event.type === 'timelineReset')).toBe(false)
    expect(fake.events.some((event) => event.type === 'contextUsage')).toBe(true)
  })

  test('适配器：收口的 token 数以 omp 刚落盘的那条摘要为准（tokensAfter 只在条目上）', async () => {
    const { fakeOmpSession, eventsOf } = await import('./fixtures/omp-session')
    const transcript: Record<string, unknown>[] = [
      { role: 'user', timestamp: T0, content: '问' },
      { role: 'assistant', timestamp: T0 + 1, content: [{ type: 'text', text: '答' }] },
    ]
    const fake = await fakeOmpSession({ transcript })
    fake.feed({ type: 'auto_compaction_start', reason: 'threshold', action: 'context-full' })
    transcript.push({
      role: 'compactionSummary',
      timestamp: T0 + 2,
      summary: '整份摘要',
      shortSummary: '短摘要',
      tokensBefore: 120_000,
      tokensAfter: 18_000,
    })
    fake.feed({
      type: 'auto_compaction_end',
      action: 'context-full',
      result: { tokensBefore: 119_000, summary: '整份摘要' },
      aborted: false,
      willRetry: false,
    })

    const last = eventsOf(fake.events)
      .filter((event): event is CompactedEvent => event.type === 'context.compacted')
      .at(-1)
    expect(last?.item.payload).toMatchObject({
      state: 'completed',
      tokensBefore: 120_000,
      tokensAfter: 18_000,
      shortSummary: '短摘要',
    })
  })

  test('适配器：omp 报错（没中止）是 failed，不是 cancelled；换一种方式再压另起一行', async () => {
    const { fakeOmpSession, eventsOf } = await import('./fixtures/omp-session')
    const fake = await fakeOmpSession()
    fake.feed({ type: 'auto_compaction_start', reason: 'threshold', action: 'handoff' })
    fake.feed({
      type: 'auto_compaction_end',
      action: 'handoff',
      result: undefined,
      aborted: false,
      willRetry: false,
      errorMessage: 'Auto-handoff returned no document',
    })
    fake.feed({ type: 'auto_compaction_start', reason: 'threshold', action: 'context-full' })
    fake.feed({
      type: 'auto_compaction_end',
      action: 'context-full',
      result: { tokensBefore: 90_000 },
      aborted: false,
      willRetry: false,
    })

    const markers = eventsOf(fake.events)
      .filter((event): event is CompactedEvent => event.type === 'context.compacted')
      .map((event) => ({
        markerId: event.item.markerId,
        payload: event.item.payload as Record<string, unknown>,
      }))
    expect(markers.map((marker) => marker.payload.state)).toEqual(['running', 'failed', 'running', 'completed'])
    expect(markers[1]?.payload).toMatchObject({ error: 'Auto-handoff returned no document' })
    expect(new Set(markers.map((marker) => marker.markerId)).size).toBe(2)
  })

  test('适配器：分页与落座读显示经过，不读压缩后的模型上下文（审查 R-21-1）', async () => {
    const { fakeOmpSession } = await import('./fixtures/omp-session')
    const summary = { role: 'compactionSummary', timestamp: T0 + 20, summary: '前两轮的摘要', tokensBefore: 9 }
    const fake = await fakeOmpSession({
      messages: [summary, { role: 'user', timestamp: T0 + 30, content: '第三问' }],
      transcript: [
        { role: 'user', timestamp: T0, content: '第一问' },
        { role: 'assistant', timestamp: T0 + 1, content: [{ type: 'text', text: '第一答' }] },
        { role: 'user', timestamp: T0 + 10, content: '第二问' },
        summary,
        { role: 'user', timestamp: T0 + 30, content: '第三问' },
      ],
    })
    const page = await fake.session.page('main', null)
    expect(page.items.flatMap((item) => (item.kind === 'turn' ? [`${item.turnId}:${item.prompt ?? ''}`] : []))).toEqual(
      ['t1:第一问', 't2:第二问', 't3:第三问'],
    )
    expect(page.items.flatMap((item) => (item.kind === 'marker' ? [item.markerId] : []))).toEqual(['compaction-2-1'])
    expect(fake.transcriptReads.length).toBeGreaterThanOrEqual(2)
    for (const read of fake.transcriptReads) {
      expect(read).toEqual({ collapseCompactedHistory: false, keepInFlightToolCalls: false })
    }
  })
})
