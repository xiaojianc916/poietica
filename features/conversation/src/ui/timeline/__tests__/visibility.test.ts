import { describe, expect, test } from 'bun:test'
import type { Row, SealRow, ToolRow } from '../model'
import { isProcessRow, visibleRows } from '../visibility'

function seal(turn: number): SealRow {
  return {
    kind: 'seal',
    key: `seal:t${String(turn)}`,
    turn,
    turnId: `t${String(turn)}`,
    outcome: 'completed',
    hasProcess: true,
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
})
