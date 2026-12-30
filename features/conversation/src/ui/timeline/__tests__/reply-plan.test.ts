import { describe, expect, test } from 'bun:test'
import type { Row, ToolRow } from '../model'
import { replyPresenceOf, replyPresenceOfTurn } from '../reply-plan'

function user(turn: number): Row {
  return { kind: 'user', key: `u${String(turn)}`, turn, text: '问', skills: [], files: [], images: [] }
}

function assistant(turn: number, key: string, text: string): Row {
  return { kind: 'assistant', key, turn, text, streaming: false }
}

function thinking(turn: number, key: string): Row {
  return { kind: 'thinking', key, turn, text: '想', streaming: false }
}

function tool(turn: number, key: string): ToolRow {
  return { kind: 'tool', key, turn, toolCallId: key, name: 'bash', state: 'done' }
}

function notice(turn: number, key: string): Row {
  return { kind: 'notice', key, turn, level: 'warning', text: '提示' }
}

describe('回合回复存在性', () => {
  test('尾部助手回复有文本才存在，思考与提示不打断尾部，工具会重置', () => {
    const empty = [user(1), assistant(1, 'a0', '')]
    expect(replyPresenceOfTurn(empty, 1)).toBe(false)
    expect(replyPresenceOfTurn(empty, 1)).toBe(replyPresenceOf(empty).get(1) ?? false)

    const answered = [...empty, thinking(1, 'th'), notice(1, 'n'), assistant(1, 'a1', '回复')]
    expect(replyPresenceOfTurn(answered, 1)).toBe(true)
    expect(replyPresenceOfTurn(answered, 1)).toBe(replyPresenceOf(answered).get(1) ?? false)

    const afterTool = [...answered, tool(1, 'tool'), assistant(1, 'a2', '')]
    expect(replyPresenceOfTurn(afterTool, 1)).toBe(false)
    expect(replyPresenceOfTurn(afterTool, 1)).toBe(replyPresenceOf(afterTool).get(1) ?? false)

    const answeredAgain = [...afterTool, assistant(1, 'a3', '继续')]
    expect(replyPresenceOfTurn(answeredAgain, 1)).toBe(true)
  })

  test('按回合增量计算与全量结果一致', () => {
    const rows: Row[] = [
      user(1),
      assistant(1, 'a1', '一'),
      user(2),
      thinking(2, 'th2'),
      tool(2, 'tool2'),
      assistant(2, 'a2', ''),
      user(3),
      assistant(3, 'a3', '三'),
    ]
    const full = replyPresenceOf(rows)
    for (const turn of [1, 2, 3]) {
      expect(replyPresenceOfTurn(rows, turn)).toBe(full.get(turn) ?? false)
    }
  })
})
