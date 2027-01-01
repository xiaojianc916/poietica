import { describe, expect, test } from 'bun:test'
import { applyEvent, emptyState, stateFromPage } from '../events'
import type { PageJSON, Row, UserRow } from '../model'

const AT = '2026-12-19T00:00:00.000Z'

function userRow(rows: readonly Row[], key: string): UserRow | undefined {
  const row = rows.find((candidate) => candidate.key === key)
  return row?.kind === 'user' ? row : undefined
}

describe('用户消息的技能激活', () => {
  test('重开页面：回合头的技能激活还原为用户行的技能', () => {
    const page: PageJSON = {
      items: [
        {
          kind: 'turn',
          turnId: 't1',
          ordinal: 1,
          state: 'completed',
          origin: { kind: 'user', skillActivations: [{ skillName: 'kubai-icons', skillArgs: '随便绘制一个图标看看' }] },
          prompt: '随便绘制一个图标看看',
          steps: [],
        },
      ],
    }
    expect(userRow(stateFromPage(page).rows, 'turn:t1')?.skills).toEqual(['kubai-icons'])
  })

  test('重开页面：回合中的技能插话帧保留技能名', () => {
    const page: PageJSON = {
      items: [
        {
          kind: 'turn',
          turnId: 't1',
          ordinal: 1,
          state: 'completed',
          origin: { kind: 'user' },
          prompt: '打底',
          steps: [
            {
              stepId: 't1.0',
              state: 'completed',
              frames: [
                {
                  kind: 'text',
                  frameId: 'u2',
                  role: 'user',
                  text: '再画一个',
                  origin: { kind: 'user', skillActivations: [{ skillName: 'review' }] },
                },
              ],
            },
          ],
        },
      ],
    }
    expect(userRow(stateFromPage(page).rows, 'u2')?.skills).toEqual(['review'])
  })

  test('实时事件：回合头与插话帧的技能激活都进入用户行', () => {
    let state = applyEvent(emptyState(), {
      type: 'run.started',
      durability: 'committed',
      run: {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'user', skillActivations: [{ skillName: 'kubai-icons' }] },
        prompt: '随便绘制一个图标看看',
        startedAt: AT,
        steps: [],
      },
    })
    state = applyEvent(state, {
      type: 'item.started',
      durability: 'committed',
      turnId: 't1',
      stepId: 't1.0',
      frame: {
        kind: 'text',
        role: 'user',
        frameId: 'u2',
        text: '再画一个',
        origin: { kind: 'user', skillActivations: [{ skillName: 'review' }] },
      },
    })
    expect(userRow(state.rows, 'turn:t1')?.skills).toEqual(['kubai-icons'])
    expect(userRow(state.rows, 'u2')?.skills).toEqual(['review'])
  })
})
