import { describe, expect, test } from 'bun:test'
import type { TimelineEvent } from '../events'
import { applyEvent, dropStartedSubmissions, emptyState } from '../events'
import type { UserRow } from '../model'

/*
 * run.started 用真实轮次行（turn:<turnId>）接手提交气泡时，只允许删掉 submission: 行；
 * 把真实用户行也按 clientTurnId 删掉，界面就回退到末尾追加的提交行，被流式回答挤到下面。
 */

describe('提交气泡被真实轮次接手', () => {
  test('保留 run.started 写入的真实用户行，只删 submission 行', () => {
    const started: TimelineEvent = {
      type: 'run.started',
      durability: 'committed',
      run: {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'user' },
        prompt: '你好',
        clientTurnId: 'c1',
        steps: [],
      },
    }
    const state = applyEvent(emptyState(), started)
    expect(state.rows.map((row) => [row.kind, row.key])).toEqual([['user', 'turn:t1']])
    const pending: UserRow = {
      kind: 'user',
      key: 'submission:c1',
      turn: 0,
      text: '你好',
      clientTurnId: 'c1',
      skills: [],
      files: [],
      images: [],
    }
    const next = dropStartedSubmissions({ ...state, rows: [pending, ...state.rows] }, ['c1'])
    expect(next.rows.map((row) => row.key)).toEqual(['turn:t1'])
  })
})
