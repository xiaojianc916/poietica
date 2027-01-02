import { describe, expect, test } from 'bun:test'
import { applyEvent, applyEvents, emptyState, type TimelineEvent } from '../events'

const AT = '2026-12-19T00:00:00.000Z'

function baseState() {
  let state = applyEvent(emptyState(), {
    type: 'run.started',
    durability: 'committed',
    run: {
      kind: 'turn',
      turnId: 't1',
      ordinal: 1,
      state: 'running',
      origin: { kind: 'user' },
      prompt: '问题',
      startedAt: AT,
      steps: [],
    },
  })
  state = applyEvent(state, {
    type: 'item.started',
    durability: 'committed',
    turnId: 't1',
    stepId: 't1.0',
    frame: { kind: 'text', role: 'assistant', frameId: 'a1', text: '' },
  })
  state = applyEvent(state, {
    type: 'item.started',
    durability: 'committed',
    turnId: 't1',
    stepId: 't1.0',
    frame: { kind: 'tool', frameId: 'tool1', toolCallId: 'tool1', name: 'bash', state: 'running' },
  })
  state = applyEvent(state, {
    type: 'item.started',
    durability: 'committed',
    turnId: 't1',
    stepId: 't1.0',
    frame: { kind: 'thinking', frameId: 'th1', text: '' },
  })
  return state
}

function delta(overrides: Partial<TimelineEvent>): TimelineEvent {
  return {
    type: 'item.delta',
    durability: 'ephemeral',
    turnId: 't1',
    stepId: 't1.0',
    frameId: 'a1',
    channel: 'text',
    offset: 0,
    text: '',
    ...overrides,
  }
}

function sequential(events: readonly TimelineEvent[]) {
  let state = baseState()
  for (const event of events) state = applyEvent(state, event)
  return state
}

describe('时间线批量事件应用', () => {
  test('连续文本增量合并后的结果与逐条应用一致', () => {
    const events = [
      delta({ offset: 0, text: '第一段' }),
      delta({ offset: 3, text: '，' }),
      delta({ offset: 4, text: '第二段' }),
      delta({ offset: 7, text: '。' }),
    ]
    const batched = applyEvents(baseState(), events)
    const oneByOne = sequential(events)
    expect(batched.rows).toEqual(oneByOne.rows)
    const row = batched.rows.find((candidate) => candidate.key === 'a1')
    expect(row?.kind === 'assistant' ? row.text : null).toBe('第一段，第二段。')
  })

  test('工具帧的意图进入工具行', () => {
    const state = applyEvent(baseState(), {
      type: 'item.started',
      durability: 'committed',
      turnId: 't1',
      stepId: 't1.0',
      frame: {
        kind: 'tool',
        frameId: 'tool2',
        toolCallId: 'tool2',
        name: 'eval',
        state: 'running',
        intent: 'List desktop windows',
      },
    })
    const row = state.rows.find((candidate) => candidate.key === 'tool2')
    expect(row?.kind === 'tool' ? row.intent : null).toBe('List desktop windows')
  })

  test('偏移不连续、帧或通道不同以及思考增量按原顺序生效', () => {
    const events = [
      delta({ offset: 0, text: 'AB' }),
      delta({ offset: 5, text: 'X' }),
      delta({ offset: 6, text: 'Y' }),
      delta({ frameId: 'th1', channel: 'thinking', offset: 0, text: '思考' }),
      delta({ frameId: 'tool1', channel: 'tool_output', offset: 0, text: 'out' }),
      delta({ frameId: 'tool1', channel: 'tool_output', offset: 3, text: 'put' }),
    ]
    const batched = applyEvents(baseState(), events)
    const oneByOne = sequential(events)
    expect(batched.rows).toEqual(oneByOne.rows)
    const text = batched.rows.find((candidate) => candidate.key === 'a1')
    expect(text?.kind === 'assistant' ? text.text : null).toBe('ABXY')
    const thought = batched.rows.find((candidate) => candidate.key === 'th1')
    expect(thought?.kind === 'thinking' ? thought.text : null).toBe('思考')
    const tool = batched.rows.find((candidate) => candidate.key === 'tool1')
    expect(tool?.kind === 'tool' ? tool.output : null).toBe('output')
  })

  test('任务输出增量合并后的尾部内容与逐条应用一致', () => {
    let state = applyEvent(baseState(), {
      type: 'task.started',
      durability: 'committed',
      task: {
        taskId: 'task1',
        kind: 'subagent',
        state: 'running',
        detached: false,
        startedAt: AT,
      },
    })
    const events: TimelineEvent[] = [
      { type: 'task.output', durability: 'ephemeral', taskId: 'task1', offset: 0, text: '第一行' },
      { type: 'task.output', durability: 'ephemeral', taskId: 'task1', offset: 3, text: '第二行' },
    ]
    const batched = applyEvents(state, events)
    for (const event of events) state = applyEvent(state, event)
    expect(batched.tasks.get('task1')?.outputTail).toBe('第一行第二行')
    expect(batched.tasks.get('task1')?.outputTail).toBe(state.tasks.get('task1')?.outputTail)
  })
})
