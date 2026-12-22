import { describe, expect, test } from 'bun:test'
import type { CompactionRow, InteractionJSON, RetryRow, Row, ToolRow } from '../model'
import { runningLoaderStatus } from '../running-status-model'

function toolRow(state: ToolRow['state'], input: unknown = { file_path: 'src/app.ts' }): ToolRow {
  return { kind: 'tool', key: 'tool-1', turn: 1, toolCallId: 'call-1', name: 'read', state, input }
}

function compactionRow(state: CompactionRow['state'], handoff = false): CompactionRow {
  return { kind: 'compaction', key: 'compaction-1', turn: 1, state, handoff }
}

function retryRow(state: RetryRow['state']): RetryRow {
  return { kind: 'retry', key: 'retry-1', turn: 1, state, attempt: 2, maxAttempts: 5, errors: ['超时'] }
}

function approval(kind: InteractionJSON['interactionKind']): InteractionJSON {
  return { interactionId: 'interaction-1', interactionKind: kind, state: 'pending' }
}

describe('运行状态文案与五态映射', () => {
  test('空时间线与思考中显示 Thinking', () => {
    expect(runningLoaderStatus([], null)).toEqual({ state: 'thinking', key: 'idle', label: 'Thinking' })
    const thinking: Row = { kind: 'thinking', key: 'thought-1', turn: 1, text: '分析问题', streaming: true }
    expect(runningLoaderStatus([thinking], null)).toEqual({
      state: 'thinking',
      key: 'thinking:thought-1',
      label: 'Thinking',
    })
    const assistant: Row = { kind: 'assistant', key: 'answer-1', turn: 1, text: '回答中', streaming: true }
    expect(runningLoaderStatus([assistant], null).label).toBe('Replying')
  })

  test('运行中的工具显示英文动作与主题，失败显示 Error', () => {
    expect(runningLoaderStatus([toolRow('running')], null)).toEqual({
      state: 'working',
      key: 'tool:tool-1:running',
      label: 'Reading src/app.ts',
    })
    expect(runningLoaderStatus([toolRow('error')], null)).toEqual({
      state: 'error',
      key: 'tool:tool-1:error',
      label: 'Error',
    })
    const long = runningLoaderStatus([toolRow('running', { command: 'x'.repeat(80), file_path: undefined })], null)
    expect(long.label.startsWith('Reading')).toBe(true)
    expect(long.label.endsWith('…')).toBe(true)
    const bash: ToolRow = { ...toolRow('running', { command: 'npm test' }), name: 'bash' }
    expect(runningLoaderStatus([bash], null).label).toBe('Running npm test')
  })

  test('压缩、重试与重连分别给出对应英文动作', () => {
    expect(runningLoaderStatus([compactionRow('running')], null).label).toBe('Compacting context')
    expect(runningLoaderStatus([compactionRow('running', true)], null).label).toBe('Generating handoff')
    expect(runningLoaderStatus([retryRow('running')], null).label).toBe('Retrying 2/5')
    const link: Row = {
      kind: 'link',
      key: 'link-1',
      turn: 1,
      link: { state: 'retrying', reason: '网络波动', attempt: 1, of: 3 },
    }
    expect(runningLoaderStatus([link], null)).toEqual({
      state: 'working',
      key: 'link:link-1',
      label: 'Reconnecting',
    })
  })

  test('等待审批优先于末尾行，并按交互类型给出英文文案', () => {
    const rows: Row[] = [toolRow('running')]
    expect(runningLoaderStatus(rows, approval('approval'))).toEqual({
      state: 'waiting',
      key: 'approval:interaction-1',
      label: 'Waiting for approval',
    })
    expect(runningLoaderStatus(rows, approval('plan')).label).toBe('Waiting for approval')
    expect(runningLoaderStatus(rows, approval('question')).label).toBe('Waiting for your answer')
    expect(runningLoaderStatus(rows, approval('confirm')).label).toBe('Waiting for confirmation')
    const interaction: Row = {
      kind: 'interaction',
      key: 'row-interaction',
      turn: 1,
      interactionKinds: 'input',
      state: 'pending',
      request: {},
    }
    expect(runningLoaderStatus([interaction], null)).toEqual({
      state: 'waiting',
      key: 'interaction:row-interaction',
      label: 'Waiting for input',
    })
  })
})
