import { describe, expect, test } from 'bun:test'
import { pageFromJournal } from '@poietica/feature-runs/core'
import type { AgentEvent } from '@poietica/runtime/model'

const at = '2026-11-08T00:00:00.000Z'

function turn(ordinal: number, text: string): AgentEvent[] {
  const turnId = `t${String(ordinal)}`
  const stepId = `${turnId}.1`
  const frameId = `${stepId}.f1`
  return [
    {
      type: 'run.started',
      durability: 'committed',
      schema: 1,
      at,
      runId: turnId,
      run: { kind: 'turn', turnId, ordinal, state: 'running', origin: { kind: 'user' }, prompt: text },
    },
    {
      type: 'step.started',
      durability: 'committed',
      schema: 1,
      at,
      turnId,
      step: { kind: 'step', stepId, turnId, ordinal: 1, state: 'running' },
    },
    {
      type: 'item.completed',
      durability: 'committed',
      schema: 1,
      at,
      turnId,
      stepId,
      frame: { kind: 'text', frameId, role: 'assistant', text: `答 ${text}` },
    },
    { type: 'run.completed', durability: 'committed', schema: 1, at, runId: turnId, outcome: 'completed' },
  ]
}

describe('pageFromJournal', () => {
  test('往前翻页按轮切，保留 hasMoreOlder', () => {
    const events = [...turn(1, '一'), ...turn(2, '二'), ...turn(3, '三')]
    const page = pageFromJournal(events, 't3', 1)
    expect(
      page?.items.filter((item) => item.kind === 'turn').map((item) => (item.kind === 'turn' ? item.turnId : '')),
    ).toEqual(['t2'])
    expect(page?.hasMoreOlder).toBe(true)
    const all = pageFromJournal(events, 't4', 20)
    expect(all?.items.filter((item) => item.kind === 'turn')).toHaveLength(3)
    expect(all?.hasMoreOlder).toBe(false)
  })

  test('头页可只覆盖最近记录，并带轮次目录', () => {
    const page = pageFromJournal([...turn(2, '二'), ...turn(3, '三')], null, 1)
    expect(
      page?.items.filter((item) => item.kind === 'turn').map((item) => (item.kind === 'turn' ? item.turnId : '')),
    ).toEqual(['t3'])
    expect(page?.hasMoreOlder).toBe(true)
    expect(page?.outline?.map((entry) => entry.turnId)).toEqual(['t2', 't3'])
  })

  test('记录不是从第 1 轮开始 / 还没覆盖到请求页时回退', () => {
    expect(pageFromJournal(turn(2, '二'), 't2')).toBeNull()
    expect(pageFromJournal([], 't2')).toBeNull()
    expect(pageFromJournal(turn(1, '一'), 't9')).toBeNull()
  })

  test('往前翻页保留末尾轮之后紧跟的压缩标记', () => {
    const marker = (id: string): AgentEvent => ({
      type: 'context.compacted',
      durability: 'committed',
      schema: 1,
      at,
      itemId: id,
      item: { kind: 'marker', markerId: id, marker: 'compaction', at, payload: { state: 'completed' } },
    })
    const events = [...turn(1, '一'), marker('compaction-1-1'), ...turn(2, '二'), marker('compaction-2-1')]
    const page = pageFromJournal(events, 't3', 1)
    expect(
      page?.items.map((item) =>
        item.kind === 'marker' ? item.markerId : item.kind === 'turn' ? item.turnId : item.kind,
      ),
    ).toEqual(['t2', 'compaction-2-1'])
  })
})
