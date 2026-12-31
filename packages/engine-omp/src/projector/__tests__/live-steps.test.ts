import { describe, expect, test } from 'bun:test'
import {
  type AgentEvent,
  EMPTY_THREAD_STATE,
  materialize,
  reduceAll,
  type ThreadState,
  type TranscriptTurn,
} from '@poietica/runtime/model'
import type { LiveProjector } from '../live'
import { projector } from './fixtures/live'

const turnOf = (state: ThreadState): TranscriptTurn => {
  const turn = materialize(state).items.find((item): item is TranscriptTurn => item.kind === 'turn')
  if (turn === undefined) throw new Error('没有轮')
  return turn
}

const layout = (state: ThreadState): string[][] =>
  turnOf(state).steps.map((step) => step.frames.map((frame) => frame.frameId))

const message = (p: LiveProjector): AgentEvent[] => {
  p.assistantMessageStart()
  return []
}

const fold = (events: readonly AgentEvent[]): ThreadState => reduceAll(EMPTY_THREAD_STATE, events)

const edit = (p: LiveProjector, id: string) => [
  ...p.toolStart({ toolCallId: id, toolName: 'edit', args: { path: 'a.ts' } }),
  ...p.toolEnd({ toolCallId: id, toolName: 'edit', result: { content: [{ type: 'text', text: 'ok' }] } }),
]

describe('LiveProjector 的切段', () => {
  test('一条消息一段起；正文之后的工具另起一段，紧挨着的几次调用同段；下一条消息再起一段', () => {
    const p = projector()
    const state = fold([
      ...p.userTurn({ text: '改一下' }),
      ...message(p),
      ...p.thinkingDelta('先看看', 0),
      ...p.textDelta('我去改', 1),
      ...edit(p, 'c1'),
      ...edit(p, 'c2'),
      ...message(p),
      ...p.thinkingDelta('改好了吗', 0),
    ])

    expect(layout(state)).toEqual([['t1.a0.c0', 't1.a0.c1'], ['tool.c1', 'tool.c2'], ['t1.a1.c0']])
    expect(turnOf(state).steps.map((step) => step.state)).toEqual(['completed', 'completed', 'running'])
  })

  test('参数先流的工具：开跑与收尾都写回参数占住的那一段，屏幕上只有一张卡片', () => {
    const p = projector()
    const state = fold([
      ...p.userTurn({ text: 'q' }),
      ...message(p),
      ...p.textDelta('画个界面', 0),
      ...p.toolInput({ toolCallId: 'ui', toolName: 'intelligent_ui', args: { html: '<p>' }, final: true }),
      ...edit(p, 'ui'),
    ])

    expect(layout(state)).toEqual([['t1.a0.c0'], ['tool.ui']])
  })

  test('插话自占一段，之后的产出另起一段', () => {
    const p = projector()
    const state = fold([
      ...p.userTurn({ text: 'q' }),
      ...message(p),
      ...p.textDelta('先做', 0),
      ...p.steeredFrame('改这里'),
      ...message(p),
      ...p.textDelta('好', 0),
    ])

    expect(layout(state)).toEqual([['t1.a0.c0'], ['t1.u1'], ['t1.a1.c0']])
  })
})
