import { describe, expect, test } from 'bun:test'
import { applyEvent, stateFromPage } from '../events'

describe('封条用时', () => {
  test('快照里的封条带起止时间，供用时兜底', () => {
    const state = stateFromPage({
      items: [
        {
          kind: 'turn',
          turnId: 't1',
          ordinal: 1,
          state: 'completed',
          origin: { kind: 'user' },
          startedAt: '2026-12-23T04:00:00.000Z',
          endedAt: '2026-12-23T04:01:05.000Z',
          steps: [
            {
              stepId: 's1',
              state: 'completed',
              frames: [{ kind: 'tool', frameId: 'f1', toolCallId: 'c1', name: 'read', state: 'done' }],
            },
          ],
        },
      ],
    })
    const seal = state.rows.find((row) => row.kind === 'seal')
    expect(seal?.kind).toBe('seal')
    if (seal?.kind !== 'seal') return
    expect(seal.startedAt).toBe('2026-12-23T04:00:00.000Z')
    expect(seal.endedAt).toBe('2026-12-23T04:01:05.000Z')
  })

  test('实时 run.completed 用开轮与收口时刻补封条时间', () => {
    let state = stateFromPage({ items: [] })
    state = applyEvent(state, {
      type: 'run.started',
      durability: 'committed',
      run: {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'user' },
        startedAt: '2026-12-23T04:00:00.000Z',
        steps: [],
      },
    })
    state = applyEvent(state, {
      type: 'item.completed',
      durability: 'committed',
      turnId: 't1',
      frame: { kind: 'tool', frameId: 'f1', toolCallId: 'c1', name: 'read', state: 'done' },
    })
    state = applyEvent(state, {
      type: 'run.completed',
      durability: 'committed',
      runId: 't1',
      outcome: 'completed',
      endedAt: '2026-12-23T04:00:08.000Z',
    })
    const seal = state.rows.find((row) => row.kind === 'seal')
    expect(seal?.kind).toBe('seal')
    if (seal?.kind !== 'seal') return
    expect(seal.startedAt).toBe('2026-12-23T04:00:00.000Z')
    expect(seal.endedAt).toBe('2026-12-23T04:00:08.000Z')
  })
})
