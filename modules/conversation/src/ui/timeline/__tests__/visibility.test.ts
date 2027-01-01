import { describe, expect, test } from 'bun:test'
import { applyEvent, emptyState } from '../events'
import { type Frame, type Row, rowsFromPage, type SealRow, type ToolRow } from '../model'
import { isProcessRow, visibleRows } from '../visibility'

function seal(turn: number): SealRow {
  return {
    kind: 'seal',
    key: `seal:t${String(turn)}`,
    turn,
    turnId: `t${String(turn)}`,
    outcome: 'completed',
    hasProcess: true,
    canCollapse: true,
  }
}

function tool(key: string, turn: number, overrides: Partial<ToolRow> = {}): ToolRow {
  return { kind: 'tool', key, turn, toolCallId: key, name: 'bash', state: 'done', ...overrides }
}

function assistant(key: string, turn: number): Row {
  return { kind: 'assistant', key, turn, text: 'done', streaming: false }
}

describe('回合收起时的行可见性', () => {
  test('收起时隐藏该回合的过程行，但保留文本与 AI 发送的图片行，图片之后的工具也保持隐藏', () => {
    const image: ToolRow = tool('image', 1, {
      name: 'show_image',
      image: { attachmentId: 'att-1', name: 'chart.png', mime: 'image/png', src: 'file:///chart.png', pending: false },
    })
    const rows: Row[] = [
      { kind: 'user', key: 'u1', turn: 1, text: '画图', skills: [], files: [], images: [] },
      seal(1),
      { kind: 'thinking', key: 'think', turn: 1, text: '想', streaming: false },
      tool('before', 1),
      image,
      tool('after', 1),
      assistant('a1', 1),
    ]
    const shown = visibleRows(rows, {})
    expect(shown.map((row) => row.key)).toEqual(['u1', 'seal:t1', 'image', 'a1'])
    expect(isProcessRow(image)).toBe(false)
  })

  test('展开后显示全部过程行，其他回合不受收起影响', () => {
    const rows: Row[] = [
      { kind: 'user', key: 'u1', turn: 1, text: '一', skills: [], files: [], images: [] },
      seal(1),
      tool('t1', 1),
      assistant('a1', 1),
      { kind: 'user', key: 'u2', turn: 2, text: '二', skills: [], files: [], images: [] },
      tool('t2', 2),
    ]
    expect(visibleRows(rows, { 1: true }).map((row) => row.key)).toEqual(['u1', 'seal:t1', 't1', 'a1', 'u2', 't2'])
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual(['u1', 'seal:t1', 'a1', 'u2', 't2'])
  })

  test('运行中与失败的 show_image 按过程行处理', () => {
    expect(isProcessRow(tool('running', 1, { name: 'show_image', state: 'running' }))).toBe(true)
    const failed = tool('failed', 1, {
      name: 'show_image',
      state: 'error',
      image: { attachmentId: 'att-1', name: 'x.png', mime: 'image/png', src: null, pending: false },
    })
    expect(isProcessRow(failed)).toBe(true)
  })

  test('收起时隐藏工具调用之间的助手文字，只保留末尾的最终答复', () => {
    const rows: Row[] = [
      { kind: 'user', key: 'u1', turn: 1, text: '修图标', skills: [], files: [], images: [] },
      seal(1),
      tool('t1', 1),
      { kind: 'assistant', key: 'narration-1', turn: 1, text: '24px 下两处问题', streaming: false },
      tool('t2', 1),
      { kind: 'assistant', key: 'narration-2', turn: 1, text: '修杯身轮廓和蒸汽的主次：', streaming: false },
      tool('t3', 1),
      { kind: 'assistant', key: 'final', turn: 1, text: '已经修好', streaming: false },
    ]
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual(['u1', 'seal:t1', 'final'])
    expect(visibleRows(rows, { 1: true }).map((row) => row.key)).toEqual([
      'u1',
      'seal:t1',
      't1',
      'narration-1',
      't2',
      'narration-2',
      't3',
      'final',
    ])
  })

  test('回合以过程结束时收起后不保留任何助手文字', () => {
    const rows: Row[] = [
      { kind: 'user', key: 'u1', turn: 1, text: '修图标', skills: [], files: [], images: [] },
      seal(1),
      tool('t1', 1),
      { kind: 'assistant', key: 'narration', turn: 1, text: '开始修改', streaming: false },
      tool('t2', 1),
    ]
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual(['u1', 'seal:t1'])
  })

  test('最终答复之后的提示行不影响判定，答复之间的内联图片仍保留', () => {
    const image: ToolRow = tool('image', 1, {
      name: 'show_image',
      image: { attachmentId: 'att-1', name: 'chart.png', mime: 'image/png', src: 'file:///chart.png', pending: false },
    })
    const rows: Row[] = [
      { kind: 'user', key: 'u1', turn: 1, text: '画图', skills: [], files: [], images: [] },
      seal(1),
      { kind: 'assistant', key: 'narration', turn: 1, text: '先画一张', streaming: false },
      tool('t1', 1),
      { kind: 'assistant', key: 'final-1', turn: 1, text: '结果如下：', streaming: false },
      image,
      { kind: 'assistant', key: 'final-2', turn: 1, text: '已完成', streaming: false },
      { kind: 'notice', key: 'n1', turn: 1, level: 'error', text: '收尾提示' },
    ]
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual(['u1', 'seal:t1', 'final-1', 'image', 'final-2', 'n1'])
  })
})

function toolFrame(frameId: string): Frame {
  return { kind: 'tool', frameId, toolCallId: frameId, name: 'bash', state: 'done' }
}

function userFrame(frameId: string, text: string): Frame {
  return { kind: 'text', frameId, role: 'user', text }
}

function assistantFrame(frameId: string, text: string): Frame {
  return { kind: 'text', frameId, role: 'assistant', text }
}

function completedTurn(frames: readonly Frame[]) {
  return {
    items: [
      {
        kind: 'turn' as const,
        turnId: 't1',
        ordinal: 1,
        state: 'completed' as const,
        origin: { kind: 'user' },
        prompt: '干活',
        startedAt: '2026-12-28T00:00:00.000Z',
        endedAt: '2026-12-28T00:00:05.000Z',
        steps: [{ stepId: 't1:s0', state: 'completed', frames }],
      },
    ],
  }
}

function sealOf(rows: readonly Row[]): SealRow {
  const found = rows.find((row) => row.kind === 'seal')
  expect(found?.kind).toBe('seal')
  return found as SealRow
}

describe('中途插话的回合不收起', () => {
  test('过程之后出现用户的话：封条不可收起且过程保持可见', () => {
    const rows = rowsFromPage(
      completedTurn([toolFrame('t1:s0:t0'), userFrame('t1:s0:f0', '算了'), assistantFrame('t1:s0:f1', '已停')]),
    )
    expect(sealOf(rows).canCollapse).toBe(false)
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual([
      'turn:t1',
      'seal:t1',
      't1:s0:t0',
      't1:s0:f0',
      't1:s0:f1',
    ])
  })

  test('没有插话的回合照常可收起', () => {
    const rows = rowsFromPage(completedTurn([toolFrame('t1:s0:t0'), assistantFrame('t1:s0:f1', '看完了')]))
    expect(sealOf(rows).canCollapse).toBe(true)
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual(['turn:t1', 'seal:t1', 't1:s0:f1'])
  })

  test('产出之前的用户帧不算插话', () => {
    const rows = rowsFromPage(
      completedTurn([userFrame('t1:s0:f0', '先这样'), toolFrame('t1:s0:t0'), assistantFrame('t1:s0:f1', '好')]),
    )
    expect(sealOf(rows).canCollapse).toBe(true)
  })

  test('重开页面时压缩行按发生时刻留在过程之中，有插话的回合不收起', () => {
    const steps = [
      { startedAt: '2026-12-28T00:00:00.000Z', endedAt: '2026-12-28T00:00:10.000Z', frames: [toolFrame('t1:s0:t0')] },
      { startedAt: '2026-12-28T00:00:30.000Z', endedAt: '2026-12-28T00:00:40.000Z', frames: [toolFrame('t1:s1:t0')] },
      {
        startedAt: '2026-12-28T00:00:50.000Z',
        endedAt: '2026-12-28T00:00:50.000Z',
        frames: [userFrame('t1:s2:f0', '插话')],
      },
    ]
    const page = {
      items: [
        {
          kind: 'turn' as const,
          turnId: 't1',
          ordinal: 1,
          state: 'completed' as const,
          origin: { kind: 'user' },
          prompt: '干活',
          startedAt: '2026-12-28T00:00:00.000Z',
          endedAt: '2026-12-28T00:01:00.000Z',
          steps: steps.map((step, index) => ({
            stepId: `t1:s${String(index)}`,
            state: 'completed',
            startedAt: step.startedAt,
            endedAt: step.endedAt,
            frames: step.frames,
          })),
        },
        {
          kind: 'marker' as const,
          markerId: 'compaction-1-1',
          marker: 'compaction',
          at: '2026-12-28T00:00:20.000Z',
          payload: { state: 'completed' },
        },
        {
          kind: 'marker' as const,
          markerId: 'compaction-1-2',
          marker: 'compaction',
          at: '2026-12-28T00:00:45.000Z',
          payload: { state: 'completed' },
        },
      ],
    }
    const rows = rowsFromPage(page)
    expect(rows.map((row) => row.key)).toEqual([
      'turn:t1',
      'seal:t1',
      't1:s0:t0',
      'compaction-1-1',
      't1:s1:t0',
      'compaction-1-2',
      't1:s2:f0',
    ])
    expect(sealOf(rows).canCollapse).toBe(false)
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual([
      'turn:t1',
      'seal:t1',
      't1:s0:t0',
      'compaction-1-1',
      't1:s1:t0',
      'compaction-1-2',
      't1:s2:f0',
    ])
  })

  test('没有插话的回合收起时压缩行一并隐藏', () => {
    const rows = rowsFromPage({
      items: [
        {
          kind: 'turn',
          turnId: 't1',
          ordinal: 1,
          state: 'completed',
          origin: { kind: 'user' },
          prompt: '干活',
          steps: [
            {
              stepId: 't1:s0',
              state: 'completed',
              startedAt: '2026-12-28T00:00:00.000Z',
              endedAt: '2026-12-28T00:00:10.000Z',
              frames: [toolFrame('t1:s0:t0')],
            },
          ],
        },
        {
          kind: 'marker',
          markerId: 'compaction-1-1',
          marker: 'compaction',
          at: '2026-12-28T00:00:20.000Z',
          payload: { state: 'completed' },
        },
      ],
    })
    expect(sealOf(rows).canCollapse).toBe(true)
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual(['turn:t1', 'seal:t1'])
  })

  test('实时事件收口同样按插话判定', () => {
    let state = emptyState()
    state = applyEvent(state, {
      type: 'run.started',
      durability: 'committed',
      run: {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'user' },
        prompt: '干活',
        steps: [],
      },
    })
    state = applyEvent(state, {
      type: 'item.completed',
      durability: 'committed',
      turnId: 't1',
      frame: toolFrame('t1:s0:t0'),
    })
    state = applyEvent(state, {
      type: 'item.completed',
      durability: 'committed',
      turnId: 't1',
      frame: userFrame('t1:s0:f0', '算了'),
    })
    state = applyEvent(state, {
      type: 'run.completed',
      durability: 'committed',
      runId: 't1',
      outcome: 'completed',
    })
    expect(sealOf(state.rows).canCollapse).toBe(false)
    expect(visibleRows(state.rows, {}).map((row) => row.key)).toEqual(['turn:t1', 'seal:t1', 't1:s0:t0', 't1:s0:f0'])
  })
})

describe('已停止与处理失败的回合不折叠', () => {
  function sealedTurn(state: 'cancelled' | 'failed') {
    return {
      items: [
        {
          kind: 'turn' as const,
          turnId: 't1',
          ordinal: 1,
          state,
          origin: { kind: 'user' },
          prompt: '优化项目的性能，给出前后对比',
          startedAt: '2026-12-28T00:00:00.000Z',
          endedAt: '2026-12-28T00:00:05.000Z',
          steps: [{ stepId: 't1:s0', state: 'completed', frames: [toolFrame('t1:s0:t0')] }],
        },
      ],
    }
  }

  test('已停止：封条不可收起，过程行保持可见', () => {
    const rows = rowsFromPage(sealedTurn('cancelled'))
    expect(sealOf(rows).outcome).toBe('aborted')
    expect(sealOf(rows).canCollapse).toBe(false)
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual(['turn:t1', 'seal:t1', 't1:s0:t0'])
  })

  test('处理失败：封条不可收起，过程行保持可见', () => {
    const rows = rowsFromPage(sealedTurn('failed'))
    expect(sealOf(rows).outcome).toBe('error')
    expect(sealOf(rows).canCollapse).toBe(false)
    expect(visibleRows(rows, {}).map((row) => row.key)).toEqual(['turn:t1', 'seal:t1', 't1:s0:t0'])
  })

  test('实时事件：已停止的封条不可收起', () => {
    let state = emptyState()
    state = applyEvent(state, {
      type: 'run.started',
      durability: 'committed',
      run: {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'user' },
        prompt: '优化项目的性能，给出前后对比',
        steps: [],
      },
    })
    state = applyEvent(state, {
      type: 'item.completed',
      durability: 'committed',
      turnId: 't1',
      frame: toolFrame('t1:s0:t0'),
    })
    state = applyEvent(state, {
      type: 'run.completed',
      durability: 'committed',
      runId: 't1',
      outcome: 'cancelled',
    })
    expect(sealOf(state.rows).outcome).toBe('aborted')
    expect(sealOf(state.rows).canCollapse).toBe(false)
    expect(visibleRows(state.rows, {}).map((row) => row.key)).toEqual(['turn:t1', 'seal:t1', 't1:s0:t0'])
  })
})
