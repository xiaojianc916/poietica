import { describe, expect, test } from 'bun:test'
import type { CompactionRow, InteractionJSON, RetryRow, Row, ToolRow } from '../model'
import { runningLoaderStatus } from '../running-status-model'

const user: Row = { kind: 'user', key: 'user', turn: 1, text: '问', skills: [], files: [], images: [] }

function tool(name: string, input: unknown, state: ToolRow['state']): ToolRow {
  return { kind: 'tool', key: 'tool', turn: 1, toolCallId: 'call-1', name, state, input }
}

function last(row: Row): Row[] {
  return [user, row]
}

function interaction(interactionKind: InteractionJSON['interactionKind']): InteractionJSON {
  return { interactionId: 'i-1', interactionKind, state: 'pending' }
}

const BASH = { command: "cd '/c/Users/陈小建/.dsh' && grep -rln" }

describe('运行状态', () => {
  test('工具按种类给出状态，不拼入命令与路径', () => {
    const bash = runningLoaderStatus(last(tool('bash', BASH, 'running')), null)
    expect(bash).toEqual({ state: 'working', label: 'Running' })

    expect(runningLoaderStatus(last(tool('grep', { pattern: 'Runtime' }, 'running')), null)).toEqual({
      state: 'working',
      label: 'Searching',
    })
    expect(
      runningLoaderStatus(last(tool('read', { file_path: 'D:/work/poietica/src/app.tsx' }, 'running')), null),
    ).toEqual({ state: 'working', label: 'Reading' })
  })

  test('未登记的工具只保留工具名', () => {
    expect(runningLoaderStatus(last(tool('custom_tool', { command: 'x' }, 'running')), null)).toEqual({
      state: 'working',
      label: 'Running custom_tool',
    })
  })

  test('工具结束后回到思考中', () => {
    expect(runningLoaderStatus(last(tool('bash', BASH, 'done')), null)).toEqual({
      state: 'thinking',
      label: 'Thinking',
    })
  })

  test('压缩上下文与重试运行中保持各自状态', () => {
    const compaction: CompactionRow = { kind: 'compaction', key: 'c', turn: 1, state: 'running', handoff: false }
    const retry: RetryRow = {
      kind: 'retry',
      key: 'r',
      turn: 1,
      state: 'running',
      attempt: 2,
      maxAttempts: 3,
      errors: [],
    }
    expect(runningLoaderStatus(last(compaction), null)).toEqual({ state: 'working', label: 'Compacting context' })
    expect(runningLoaderStatus(last(retry), null)).toEqual({ state: 'working', label: 'Retrying 2/3' })
  })

  test('等待用户时进入等待状态，交互种类决定文案', () => {
    const approval = runningLoaderStatus([], interaction('approval'))
    const confirm = runningLoaderStatus([], interaction('confirm'))
    expect(approval).toEqual({ state: 'waiting', label: 'Waiting for approval' })
    expect(confirm).toEqual({ state: 'waiting', label: 'Waiting for confirmation' })
  })

  test('没有行时显示思考中', () => {
    expect(runningLoaderStatus([], null)).toEqual({ state: 'thinking', label: 'Thinking' })
  })
})
