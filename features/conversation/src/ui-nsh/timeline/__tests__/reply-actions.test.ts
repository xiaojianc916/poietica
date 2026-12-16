import { describe, expect, test } from 'bun:test'
import { applyEvent, stateFromPage } from '../events'
import type { Row } from '../model'
import {
  compactCount,
  endsInError,
  isTurnSettled,
  latestReplyTurn,
  replyPlansOf,
  replyTextOfTurn,
  usageLabel,
} from '../reply-plan'
import { describeRewind, directoryOf, fileCountLabel } from '../turn-changes-model'

/*
 * 回复操作行与回合改动条的纯读数（照旧 presentation.ts 的 repliesIn / speechFrom 与 turn-changes-source.tsx）。
 */

function rowsOf(turn: number): Row[] {
  return [
    { kind: 'user', key: `u${turn}`, turn, text: `问 ${turn}`, skills: [], files: [], images: [] },
    { kind: 'tool', key: `t${turn}`, turn, toolCallId: 'c', name: 'read', state: 'done', input: {} },
    { kind: 'assistant', key: `a${turn}`, turn, text: `答 ${turn}`, streaming: false },
  ]
}

describe('回复操作读数', () => {
  test('末段答复取最后一串连续 assistant，跨过的错误/重试旁白不挡；工具之后才算新答复', () => {
    const rows: Row[] = [
      { kind: 'user', key: 'u1', turn: 1, text: '问', skills: [], files: [], images: [] },
      { kind: 'assistant', key: 'a1', turn: 1, text: '工具前', streaming: false },
      { kind: 'tool', key: 't1', turn: 1, toolCallId: 'c', name: 'read', state: 'done', input: {} },
      { kind: 'assistant', key: 'a2', turn: 1, text: '第一段', streaming: false },
      { kind: 'assistant', key: 'a3', turn: 1, text: '第二段', streaming: false },
      { kind: 'notice', key: 'n1', turn: 1, level: 'warning', text: '小心' },
    ]
    expect(replyTextOfTurn(rows, 1)).toBe('第一段\n\n第二段')
    /* 末尾停在工具上（还没有收口答复）：不给回复操作行。 */
    expect(replyTextOfTurn(rows.slice(0, 3), 1)).toBeNull()
  })

  test('收口 + 有答复才给操作行；会话忙时 keepTurns 空并带原因；最后一轮才常显', () => {
    const rows = [...rowsOf(1), ...rowsOf(2)]
    const infos = [
      { turn: 1, turnId: 't1', state: 'completed' as const },
      { turn: 2, turnId: 't2', state: 'running' as const },
    ]
    const busyPlans = replyPlansOf(rows, infos, true)
    expect([...busyPlans.keys()]).toEqual([1])
    expect(busyPlans.get(1)?.keepTurns).toBeNull()
    expect(busyPlans.get(1)?.forkUnavailableReason).toBe('会话仍在运行或等待输入，暂不可分叉。')
    expect(latestReplyTurn(busyPlans, infos)).toBeNull()

    const settled = [
      { turn: 1, turnId: 't1', state: 'completed' as const },
      {
        turn: 2,
        turnId: 't2',
        state: 'completed' as const,
        usage: { inputTokens: 1200, outputTokens: 300 },
      },
    ]
    const plans = replyPlansOf(rows, settled, false)
    expect(plans.get(2)?.keepTurns).toBe(2)
    expect(plans.get(2)?.forkUnavailableReason).toBeNull()
    expect(usageLabel(plans.get(2)?.usage)).toBe('1.5K token')
    expect(latestReplyTurn(plans, settled)).toBe(2)
    expect(isTurnSettled('failed')).toBe(true)
    expect(isTurnSettled('queued')).toBe(false)
  })

  test('快照与 run.completed 记录轮状态与用量，没有过程的轮也有终局', () => {
    const state = stateFromPage({
      items: [
        {
          kind: 'turn',
          turnId: 't1',
          ordinal: 1,
          state: 'completed',
          origin: { kind: 'user' },
          usage: { inputTokens: 100, outputTokens: 50 },
          steps: [],
        },
        {
          kind: 'turn',
          turnId: 't2',
          ordinal: 2,
          state: 'running',
          origin: { kind: 'user' },
          steps: [],
        },
      ],
    })
    expect(state.turnStates.get('t1')).toBe('completed')
    expect(state.turnUsage.get('t1')).toEqual({ inputTokens: 100, outputTokens: 50 })
    expect(state.turnStates.get('t2')).toBe('running')
    const done = applyEvent(state, {
      type: 'run.completed',
      durability: 'committed',
      runId: 't2',
      outcome: 'completed',
      usage: { inputTokens: 200, outputTokens: 80 },
    })
    expect(done.turnStates.get('t2')).toBe('completed')
    expect(done.turnUsage.get('t2')).toEqual({ inputTokens: 200, outputTokens: 80 })
    expect(done.rows.some((row) => row.kind === 'seal')).toBe(false)
  })

  test('末轮报错/重试用尽的判据与 token 简约写法', () => {
    const errorRows: Row[] = [
      { kind: 'user', key: 'u1', turn: 1, text: '问', skills: [], files: [], images: [] },
      { kind: 'notice', key: 'n1', turn: 1, level: 'error', text: '失败' },
    ]
    expect(endsInError(errorRows)).toBe(true)
    const warningRows: Row[] = [
      { kind: 'user', key: 'u1', turn: 1, text: '问', skills: [], files: [], images: [] },
      { kind: 'notice', key: 'n1', turn: 1, level: 'warning', text: '小心' },
    ]
    expect(endsInError(warningRows)).toBe(false)
    const retryRows: Row[] = [
      { kind: 'user', key: 'u1', turn: 1, text: '问', skills: [], files: [], images: [] },
      { kind: 'retry', key: 'r1', turn: 1, state: 'failed', attempt: 5, maxAttempts: 5, errors: ['e'] },
    ]
    expect(endsInError(retryRows)).toBe(true)
    expect(compactCount(999)).toBe('999')
    expect(compactCount(1500)).toBe('1.5K')
    expect(compactCount(120000)).toBe('120K')
    expect(compactCount(2_000_000)).toBe('2M')
    expect(usageLabel({ inputTokens: 0, outputTokens: 0 })).toBeNull()
  })
})

describe('回合改动条读数', () => {
  test('数量文案、目录拆分与两种撤销检查文案', () => {
    expect(fileCountLabel(3)).toBe('3 个文件已更改')
    expect(directoryOf('src/cache.ts')).toBe('src')
    expect(directoryOf('README.md')).toBe('')
    expect(
      describeRewind({
        safe: [{ path: 'a' }, { path: 'b' }],
        unsafe: [],
        canApply: true,
      }),
    ).toBe('把这一轮改过的 2 个文件恢复成改动前的样子。\n对话内容不会回退。')
    expect(
      describeRewind({
        safe: [{ path: 'a' }],
        unsafe: [
          { path: 'b', reason: 'externally_modified' },
          { path: 'c', reason: 'missing' },
        ],
        canApply: false,
      }),
    ).toBe('这一轮有 1 个被改过、1 个已不存在，不能撤销。\n对话内容不受影响，工作区文件保持原样。')
  })
})
