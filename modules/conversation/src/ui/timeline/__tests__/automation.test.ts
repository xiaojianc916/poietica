import { describe, expect, test } from 'bun:test'
import { applyEvent, emptyState, stateFromPage } from '../events'
import { type PageJSON, type SubmissionJSON, submissionRow, type UserRow } from '../model'

const AT = '2026-12-19T00:00:00.000Z'
const FRAME = [
  '【定时任务】优化性能 · 计划于 01-01 21:32',
  '',
  '优化项目的性能，给出前后对比',
  '',
  '（运行结束前调用 automation_report，用一两句话写下结论；需要用户处理或有异常发现时把 attention 设为 true。）',
].join('\n')
const MULTI_PARAGRAPH = [
  '【定时任务】优化性能 · 手动运行',
  '',
  '第一段',
  '',
  '第二段',
  '',
  '（运行结束前调用 automation_report，用一两句话写下结论；需要用户处理或有异常发现时把 attention 设为 true。）',
].join('\n')

function userRowOf(rows: readonly { readonly kind: string }[], key: string): UserRow | undefined {
  const row = rows.find((candidate) => (candidate as { readonly key?: string }).key === key)
  return row?.kind === 'user' ? (row as UserRow) : undefined
}

const submission = (over: Partial<SubmissionJSON>): SubmissionJSON => ({
  clientTurnId: 'a1',
  threadId: 't1',
  text: FRAME,
  origin: 'automation',
  status: 'pending',
  deliverAs: 'turn',
  turnId: null,
  error: null,
  rev: 1,
  createdAt: 0,
  attachments: [],
  skills: [],
  ...over,
})

describe('定时任务触发的回合保留用户气泡', () => {
  test('重开页面：cron 回合的用户气泡只显示任务指令，不显示调度外壳', () => {
    const page: PageJSON = {
      items: [
        {
          kind: 'turn',
          turnId: 't1',
          ordinal: 1,
          state: 'completed',
          origin: { kind: 'cron' },
          prompt: FRAME,
          steps: [],
        },
      ],
    }
    const row = userRowOf(stateFromPage(page).rows, 'turn:t1')
    expect(row?.text).toBe('优化项目的性能，给出前后对比')
    expect(row?.automation).toBeUndefined()
  })

  test('实时事件：cron 回合的用户气泡同样只显示任务指令', () => {
    const state = applyEvent(emptyState(), {
      type: 'run.started',
      durability: 'committed',
      run: {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'cron' },
        prompt: FRAME,
        startedAt: AT,
        steps: [],
      },
    })
    const row = userRowOf(state.rows, 'turn:t1')
    expect(row?.text).toBe('优化项目的性能，给出前后对比')
    expect(row?.automation).toBeUndefined()
  })

  test('多段任务指令完整保留；普通用户回合原文不变', () => {
    const page: PageJSON = {
      items: [
        {
          kind: 'turn',
          turnId: 't1',
          ordinal: 1,
          state: 'completed',
          origin: { kind: 'cron' },
          prompt: MULTI_PARAGRAPH,
          steps: [],
        },
        {
          kind: 'turn',
          turnId: 't2',
          ordinal: 2,
          state: 'completed',
          origin: { kind: 'user' },
          prompt: '你好',
          steps: [],
        },
      ],
    }
    const rows = stateFromPage(page).rows
    expect(userRowOf(rows, 'turn:t1')?.text).toBe('第一段\n\n第二段')
    const plain = userRowOf(rows, 'turn:t2')
    expect(plain?.automation).toBeUndefined()
    expect(plain?.text).toBe('你好')
  })

  test('尚未开轮的 automation 提交也显示为用户气泡，并去掉调度外壳', () => {
    const row = submissionRow(submission({ status: 'pending' }))
    expect(row?.text).toBe('优化项目的性能，给出前后对比')
    expect(row?.automation).toBeUndefined()
  })
})
