import { describe, expect, test } from 'bun:test'
import { turnId } from '../model/ids'
import type { TurnHeader } from '../ops/operation'
import { applyOps, emptyTimeline, pageFromState } from '../timeline'

const turnHeader = (n: number): TurnHeader => ({
  kind: 'turn',
  turnId: turnId(n),
  ordinal: n,
  state: 'running',
  origin: { kind: 'other' },
})

describe('applyOps 语义', () => {
  test('一条轮按 ordinal 归位，乱序到达也如此', () => {
    const later = applyOps(emptyTimeline(), [{ op: 'turn.upsert', turn: turnHeader(2) }])
    const both = applyOps(later, [{ op: 'turn.upsert', turn: turnHeader(1) }])
    expect(both.items.map((i) => (i.kind === 'turn' ? i.turnId : '?'))).toEqual(['t1', 't2'])
  })

  test('task.upsert + append 到 task 累积 outputTail', () => {
    const state = applyOps(emptyTimeline(), [
      { op: 'task.upsert', task: { taskId: 'k1', kind: 'shell', state: 'running', detached: false, outputTail: '' } },
      { op: 'append', target: { type: 'task', taskId: 'k1' }, offset: 0, text: 'a' },
      { op: 'append', target: { type: 'task', taskId: 'k1' }, offset: 1, text: 'b' },
    ])
    expect(state.tasks.get('k1')?.outputTail).toBe('ab')
  })

  test('reset 覆盖整页并重建索引', () => {
    const before = applyOps(emptyTimeline(), [
      { op: 'turn.upsert', turn: turnHeader(1) },
      { op: 'task.upsert', task: { taskId: 'k1', kind: 'shell', state: 'running', detached: false, outputTail: '' } },
    ])
    const page = {
      ...pageFromState(applyOps(emptyTimeline(), [{ op: 'turn.upsert', turn: turnHeader(2) }])),
      hasMoreOlder: true,
    }
    const state = applyOps(before, [{ op: 'reset', agentId: 'local', snapshot: page }])
    expect(state.items.map((item) => (item.kind === 'turn' ? item.turnId : item.kind))).toEqual(['t2'])
    expect(state.turnIndex.get('t2')).toBe(0)
    expect(state.turnIndex.has('t1')).toBe(false)
    expect(state.tasks.size).toBe(0)
    expect(state.hasMoreOlder).toBe(true)
    expect(pageFromState(state).items.length).toBe(1)
  })

  test('轮头来源按格比：同一份技能来源重投一次不算变化，换了技能才算', () => {
    const skilled = (name: string): TurnHeader => ({
      ...turnHeader(1),
      origin: { kind: 'user', skillActivations: [{ skillName: name }] },
    })
    const first = applyOps(emptyTimeline(), [{ op: 'turn.upsert', turn: skilled('review') }])
    expect(applyOps(first, [{ op: 'turn.upsert', turn: skilled('review') }])).toBe(first)
    expect(applyOps(first, [{ op: 'turn.upsert', turn: skilled('ponytail') }])).not.toBe(first)
  })
})
