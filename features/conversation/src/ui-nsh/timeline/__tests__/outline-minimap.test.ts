import { describe, expect, test } from 'bun:test'
import { applyEvent, mergeOlderState, stateFromPage } from '../events'
import {
  RAIL_PITCH_PX,
  RAIL_REACH_PX,
  RAIL_VISIBLE_TURNS,
  railCentre,
  railWeight,
  railWindow,
} from '../minimap-geometry'
import type { Frame, TurnJSON } from '../model'
import { outlineMarksOf } from '../outline'

/*
 * 迷你地图目录与几何、以及 link 帧与向前翻页的合并（照旧 transcript-projector 的 outlineOf / runFrame）。
 */

function turn(turnId: string, ordinal: number, prompt: string, reply: string, origin = 'user'): TurnJSON {
  const frames: readonly Frame[] = [{ kind: 'text', frameId: `${turnId}-a`, role: 'assistant', text: reply }]
  return {
    kind: 'turn',
    turnId,
    ordinal,
    state: 'completed',
    origin: { kind: origin },
    prompt,
    attachmentIds: [],
    steps: [{ stepId: `${turnId}-s`, state: 'completed', frames }],
  }
}

describe('时间线目录（minimap 格子）', () => {
  test('冷条目排在已载入轮次前面，只收 user/cron；reply 拼全部 assistant 正文', () => {
    const state = stateFromPage({
      items: [turn('t3', 3, '第三问', '第三答'), turn('t4', 4, '第四问', '第四答', 'other')],
      outline: [
        { turnId: 't1', ordinal: 1, prompt: '第一问', reply: '第一答' },
        { turnId: 't2', ordinal: 2, prompt: '第二问', reply: null },
        { turnId: 't3', ordinal: 3, prompt: '第三问', reply: '旧摘要' },
      ],
    })
    const marks = outlineMarksOf(state, [
      { turnId: 't1', ordinal: 1, prompt: '第一问', reply: '第一答' },
      { turnId: 't2', ordinal: 2, prompt: '第二问', reply: null },
      { turnId: 't3', ordinal: 3, prompt: '第三问', reply: '旧摘要' },
    ])
    expect(marks).toEqual([
      { turnId: 't1', admissionId: 't1', ordinal: 1, prompt: '第一问', reply: '第一答' },
      { turnId: 't2', admissionId: 't2', ordinal: 2, prompt: '第二问', reply: null },
      { turnId: 't3', admissionId: 't3', ordinal: 3, prompt: '第三问', reply: '第三答' },
    ])
  })

  test('轨道几何：12 步距 / 12 可见 / 中线与影响窗口', () => {
    expect(RAIL_PITCH_PX).toBe(12)
    expect(RAIL_VISIBLE_TURNS).toBe(12)
    expect(railCentre(0)).toBe(6)
    expect(railCentre(2)).toBe(30)
    expect(railWeight(0)).toBe(1)
    expect(railWeight(RAIL_REACH_PX)).toBeLessThan(0.01)
    expect(railWindow(railCentre(0), 4)).toEqual({ from: 0, to: 3 })
    expect(railWindow(railCentre(10), 12)).toEqual({ from: 4, to: 11 })
    expect(railWindow(railCentre(10), 4)).toEqual({ from: 4, to: 3 })
  })
})

describe('link 帧与向前翻页', () => {
  test('快照 / 事件把 link 帧投影成 link 行；按同 frameId 原地改写', () => {
    const state = stateFromPage({
      items: [
        {
          kind: 'turn',
          turnId: 't1',
          ordinal: 1,
          state: 'completed',
          origin: { kind: 'user' },
          prompt: '问',
          steps: [
            {
              stepId: 's',
              state: 'completed',
              frames: [{ kind: 'link', frameId: 'l1', link: { state: 'retrying', attempt: 1, of: 3, reason: '超时' } }],
            },
          ],
        },
      ],
    })
    expect(state.rows.find((row) => row.kind === 'link')).toEqual({
      kind: 'link',
      key: 'l1',
      turn: 1,
      link: { state: 'retrying', attempt: 1, of: 3, reason: '超时' },
    })
    const next = applyEvent(state, {
      type: 'item.completed',
      durability: 'committed',
      turnId: 't1',
      frame: { kind: 'link', frameId: 'l1', link: { state: 'recovered', reason: '恢复了' } },
    })
    expect(next.rows.filter((row) => row.kind === 'link')).toHaveLength(1)
    expect(
      next.rows.find((row) => row.kind === 'link')?.kind === 'link' && next.rows.find((row) => row.kind === 'link'),
    ).toMatchObject({
      link: { state: 'recovered', reason: '恢复了' },
    })
  })

  test('向前翻页：更早的行接在前面、同键去重、轮目录随后重算', () => {
    const current = stateFromPage({
      items: [turn('t3', 3, '第三问', '第三答')],
      outline: [
        { turnId: 't1', ordinal: 1, prompt: '第一问', reply: '第一答' },
        { turnId: 't2', ordinal: 2, prompt: '第二问', reply: '第二答' },
        { turnId: 't3', ordinal: 3, prompt: '第三问', reply: '第三答' },
      ],
    })
    const older = stateFromPage({
      items: [turn('t1', 1, '第一问', '第一答'), turn('t2', 2, '第二问', '第二答')],
    })
    const merged = mergeOlderState(current, older)
    expect(merged.rows.map((row) => row.turn)).toEqual([1, 1, 2, 2, 3, 3])
    expect(merged.turns.size).toBe(3)
    expect(
      outlineMarksOf(merged, [{ turnId: 't0', ordinal: 0, prompt: '更早', reply: null }]).map((mark) => mark.turnId),
    ).toEqual(['t0', 't1', 't2', 't3'])
  })
})
