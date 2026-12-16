import { describe, expect, test } from 'bun:test'
import { applyEvent, emptyState, stateFromPage, type TimelineEvent } from '../events'
import {
  type CompactionRow,
  compactionRowOf,
  type MarkerJSON,
  type NoticeRow,
  noticeRowOf,
  type PageJSON,
  type RetryRow,
  rowsFromPage,
} from '../model'

/*
 * 状态行模型（压缩 / 自动重试 / 错误告警）的纯单测：投影与增量事件两条路都要给出同一份行。
 * 原版对照 `transcript-projector.ts` 的 frameOf / compactionOf / retryItemOf。
 */

function noticeFrame(id: string, level: 'error' | 'warning' | 'info', message = '提示'): Record<string, unknown> {
  return { kind: 'notice', frameId: id, level, message }
}

function retryNotice(id: string, retry: unknown, level: 'error' | 'warning' = 'warning'): Record<string, unknown> {
  return {
    kind: 'notice',
    frameId: id,
    level,
    source: 'auto_retry',
    message: 'retry',
    detail: { retry },
  }
}

function turnWith(frames: readonly Record<string, unknown>[], ordinal = 1): Record<string, unknown> {
  return {
    kind: 'turn',
    turnId: `t${String(ordinal)}`,
    ordinal,
    state: 'running',
    origin: { kind: 'user' },
    prompt: `第 ${String(ordinal)} 轮`,
    steps: [{ stepId: `s${String(ordinal)}`, state: 'running', frames }],
  }
}

describe('压缩标记 → CompactionRow', () => {
  test('完成的压缩带前后 token 与摘要；handoff 按 method 或 action 判定；坏载荷兜底 running', () => {
    const completed = compactionRowOf(
      {
        kind: 'marker',
        markerId: 'c1',
        marker: 'compaction',
        payload: {
          state: 'completed',
          action: 'context-full',
          tokensBefore: 39900,
          tokensAfter: 23700,
          shortSummary: '短摘要',
          summary: '长摘要',
          warning: '留意',
        },
      },
      2,
    )
    expect(completed).toEqual({
      kind: 'compaction',
      key: 'c1',
      turn: 2,
      state: 'completed',
      handoff: false,
      tokensBefore: 39900,
      tokensAfter: 23700,
      summary: '短摘要',
      warning: '留意',
    })

    const handoff = compactionRowOf(
      { kind: 'marker', markerId: 'c2', marker: 'compaction', payload: { state: 'completed', method: 'handoff' } },
      1,
    )
    expect(handoff.handoff).toBe(true)

    const broken = compactionRowOf(
      { kind: 'marker', markerId: 'c3', marker: 'compaction', payload: { state: 'weird', tokensBefore: -1 } },
      1,
    )
    expect(broken.state).toBe('running')
    expect(broken.tokensBefore).toBeUndefined()

    const superseded = compactionRowOf(
      { kind: 'marker', markerId: 'c4', marker: 'compaction', payload: { state: 'completed', superseded: true } },
      1,
    )
    expect(superseded.superseded).toBe(true)

    const empty = compactionRowOf({ kind: 'marker', markerId: 'c5', marker: 'compaction' }, 0)
    expect(empty.state).toBe('running')
    expect(empty.handoff).toBe(false)
  })
})

describe('提示帧 → 错误/警告或自动重试', () => {
  test('info 不画；普通 error/warning 走 notice；自动重试按 detail.retry 走 retry，恢复返回 null', () => {
    expect(noticeRowOf(1, noticeFrame('a', 'info') as never)).toBeUndefined()
    expect(noticeRowOf(1, noticeFrame('b', 'error', '坏了') as never)).toEqual<NoticeRow>({
      kind: 'notice',
      key: 'b',
      turn: 1,
      level: 'error',
      text: '坏了',
    })

    const running = noticeRowOf(
      1,
      retryNotice('r1', { state: 'running', attempt: 1, maxAttempts: 5, errors: ['超时'] }) as never,
    )
    expect(running).toEqual<RetryRow>({
      kind: 'retry',
      key: 'r1',
      turn: 1,
      state: 'running',
      attempt: 1,
      maxAttempts: 5,
      errors: ['超时'],
    })

    expect(
      noticeRowOf(1, retryNotice('r1', { state: 'recovered', attempt: 2, maxAttempts: 5, errors: ['超时'] }) as never),
    ).toBeNull()

    /* 形状不对（缺字段 / 非整数 / errors 含非字符串）退回普通提示。 */
    const fallback = noticeRowOf(
      1,
      retryNotice('r2', { state: 'running', attempt: 1.5, maxAttempts: 5, errors: ['超时'] }) as never,
    )
    expect(fallback?.kind).toBe('notice')

    const noDetail = noticeRowOf(1, { kind: 'notice', frameId: 'r3', level: 'warning', message: '说明' } as never)
    expect(noDetail?.kind).toBe('notice')
    const badErrors = noticeRowOf(
      1,
      retryNotice('r4', { state: 'running', attempt: 1, maxAttempts: 5, errors: ['x', 2] }) as never,
    )
    expect(badErrors?.kind).toBe('notice')
  })
})

describe('快照与增量', () => {
  test('rowsFromPage：压缩标记落在前一轮上，非压缩标记忽略，重试通知转成 retry 行', () => {
    const page: PageJSON = {
      items: [
        turnWith([retryNotice('r1', { state: 'running', attempt: 2, maxAttempts: 3, errors: ['e'] })]) as never,
        {
          kind: 'marker',
          markerId: 'c1',
          marker: 'compaction',
          payload: { state: 'completed', tokensBefore: 100, tokensAfter: 50 },
        },
        { kind: 'marker', markerId: 'other', marker: 'unknown' },
      ],
    }
    const rows = rowsFromPage(page)
    expect(rows.map((row) => row.kind)).toEqual(['user', 'retry', 'compaction'])
    expect((rows[2] as CompactionRow).turn).toBe(1)
  })

  test('notice.raised 原地改写重试行，recovered 撤掉它；info 不显示', () => {
    let state = emptyState()
    const raised = (frame: Record<string, unknown>): TimelineEvent => ({
      type: 'notice.raised',
      durability: 'committed',
      turnId: 't1',
      stepId: 's1',
      frame: frame as never,
    })
    state = { ...state, turns: new Map([['t1', 1]]) }
    state = applyEvent(
      state,
      raised(retryNotice('r1', { state: 'running', attempt: 1, maxAttempts: 5, errors: ['一'] })),
    )
    expect((state.rows[0] as RetryRow).attempt).toBe(1)

    state = applyEvent(
      state,
      raised(retryNotice('r1', { state: 'failed', attempt: 5, maxAttempts: 5, errors: ['一', '二'] }, 'error')),
    )
    expect(state.rows).toHaveLength(1)
    expect((state.rows[0] as RetryRow).state).toBe('failed')

    state = applyEvent(state, raised(retryNotice('r1', { state: 'recovered', attempt: 5, maxAttempts: 5, errors: [] })))
    expect(state.rows).toHaveLength(0)

    state = applyEvent(state, raised(noticeFrame('i1', 'info', '不该显示')))
    expect(state.rows).toHaveLength(0)
  })

  test('context.compacted / marker.raised 的压缩标记按同号 upsert', () => {
    let state = stateFromPage({
      items: [turnWith([noticeFrame('e1', 'error', '坏')], 1) as never],
    })
    expect(state.rows.map((row) => row.kind)).toEqual(['user', 'notice'])

    const marker: MarkerJSON = {
      kind: 'marker',
      markerId: 'c1',
      marker: 'compaction',
      payload: { state: 'running' },
    }
    state = applyEvent(state, { type: 'context.compacted', durability: 'committed', item: marker })
    const compaction = state.rows.find((row) => row.kind === 'compaction') as CompactionRow | undefined
    expect(compaction?.state).toBe('running')
    expect(compaction?.turn).toBe(1)

    state = applyEvent(state, {
      type: 'marker.raised',
      durability: 'committed',
      item: { ...marker, payload: { state: 'completed', tokensBefore: 10, tokensAfter: 4 } },
    })
    const rows = state.rows.filter((row) => row.kind === 'compaction') as CompactionRow[]
    expect(rows).toHaveLength(1)
    expect(rows[0]?.state).toBe('completed')
    expect(rows[0]?.tokensAfter).toBe(4)

    const before = state
    const same = applyEvent(state, {
      type: 'marker.raised',
      durability: 'committed',
      item: { kind: 'marker', markerId: 'x', marker: 'something-else' },
    })
    expect(same).toBe(before)
  })
})
