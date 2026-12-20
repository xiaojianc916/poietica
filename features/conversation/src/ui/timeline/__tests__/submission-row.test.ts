import { describe, expect, test } from 'bun:test'
import type { TimelineEvent } from '../events'
import { applyEvent, dropStartedSubmissions, emptyState } from '../events'
import type { SubmissionJSON, UserRow } from '../model'
import { submissionRow } from '../model'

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

  test('插话与排队的待交付不画气泡，失败才画；开轮未交付照旧交给时间线', () => {
    const base: SubmissionJSON = {
      clientTurnId: 'c1',
      threadId: 'th',
      text: '插一句',
      origin: 'user',
      status: 'pending',
      deliverAs: 'steer',
      turnId: null,
      error: null,
      rev: 1,
      createdAt: 1,
      attachments: [],
      skills: [],
    }
    expect(submissionRow({ ...base, deliverAs: 'steer', status: 'pending' })).toBeUndefined()
    expect(submissionRow({ ...base, deliverAs: 'followUp', status: 'queued' })).toBeUndefined()
    expect(submissionRow({ ...base, deliverAs: 'steer', status: 'failed' })?.undelivered).toBe(true)
    expect(submissionRow({ ...base, deliverAs: 'followUp', status: 'failed' })?.undelivered).toBe(true)
    expect(submissionRow({ ...base, deliverAs: 'turn', status: 'pending' })?.undelivered).toBe(false)
    expect(submissionRow({ ...base, deliverAs: 'turn', status: 'queued' })).toBeUndefined()
  })
})
