import { describe, expect, test } from 'bun:test'
import { type AgentEvent, EMPTY_THREAD_STATE, materialize, reduceAll, type ThreadState } from '@poietica/runtime/model'
import { TOOL_FALLBACK_TEXT } from '../live'
import { framesOf, projector, snapshot } from './fixtures/live'

const fold = (events: readonly AgentEvent[]): ThreadState => reduceAll(EMPTY_THREAD_STATE, events)

describe('LiveProjector', () => {
  test('纯文本：分两段 append 拼成完整正文，prompt 不被流式覆盖', () => {
    const p = projector()
    const opened = p.userTurn({ text: '你好' })
    const events = [...opened, ...p.textDelta('Hel'), ...p.textDelta('lo'), ...p.turnEnd('completed', null)]
    const state = fold(events)
    const turn = materialize(state).items[0]
    expect(turn?.kind === 'turn' && turn.prompt).toBe('你好')
    expect(snapshot(state).texts).toEqual(['Hello'])
  })

  test('工具帧：start → update → end 覆盖同一帧，入参与意图保留', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    const start = p.toolStart({ toolCallId: 'c1', toolName: 'read', args: { path: 'a.ts' }, intent: '看文件' })
    const update = p.toolUpdate({ toolCallId: 'c1', toolName: 'read', partial: '前半' })
    const end = p.toolEnd({ toolCallId: 'c1', toolName: 'read', result: '全文' })
    const state = fold([...start, ...update, ...end])
    expect(snapshot(state).tools).toEqual(['read:done:全文'])
    const turn = materialize(state).items[0]
    const frame = turn?.kind === 'turn' ? turn.steps[0]?.frames[0] : undefined
    expect(frame?.kind === 'tool' && frame.input).toEqual({ path: 'a.ts' })
    expect(frame?.kind === 'tool' && frame.intent).toBe('看文件')
  })

  test('工具出错：state 为 error 且 error 文本落地', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    const events = [
      ...p.toolStart({ toolCallId: 'c1', toolName: 'bash', args: {} }),
      ...p.toolEnd({ toolCallId: 'c1', toolName: 'bash', result: 'boom', isError: true }),
    ]
    const state = fold(events)
    const turn = materialize(state).items[0]
    const frame = turn?.kind === 'turn' ? turn.steps[0]?.frames[0] : undefined
    expect(frame?.kind === 'tool' && frame.state).toBe('error')
    expect(frame?.kind === 'tool' && frame.error).toBe('boom')
  })

  test('插话：开着一轮时进当前 step 并封掉正在流的帧', () => {
    const p = projector()
    const opened = p.userTurn({ text: 'q' })
    const state = fold([...opened, ...p.textDelta('前半'), ...p.steeredFrame('插一句'), ...p.textDelta('后半')])
    const textFrames = framesOf(state).filter((frame) => frame.kind === 'text')
    const texts = textFrames.map((frame) => frame.text)
    const roles = textFrames.map((frame) => frame.role)
    expect(texts).toEqual(['前半', '插一句', '后半'])
    expect(roles).toEqual(['assistant', 'user', 'assistant'])
    const turn = materialize(state).items[0]
    const steps = turn?.kind === 'turn' ? turn.steps : []
    expect(steps.map((step) => step.frames.length)).toEqual([1, 1, 1])
    expect(turn?.kind === 'turn' && turn.prompt).toBe('q')
    expect(textFrames[1]?.kind === 'text' && textFrames[1].origin).toEqual({ kind: 'user' })
    expect(materialize(state).items.filter((item) => item.kind === 'turn')).toHaveLength(1)
  })

  test('turnEnd 收 step 与 turn，并 merge activity: idle', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    p.textDelta('答')
    const events = p.turnEnd('failed', '出错了')
    const state = fold(events)
    const turn = materialize(state).items[0]
    expect(turn?.kind === 'turn' && turn.state).toBe('failed')
    expect(turn?.kind === 'turn' && turn.error).toBe('出错了')
    expect(materialize(state).meta.activity).toBe('idle')
  })

  test('seat 只在没开着轮时改号', () => {
    const p = projector()
    p.seat(4)
    expect(p.turnOrdinal).toBe(4)
    p.userTurn({ text: 'q' })
    expect(p.turnOrdinal).toBe(5)
    p.seat(99)
    expect(p.turnOrdinal).toBe(5)
  })

  test('toolFallback：已经 start 过的格沿用同一个 frameId，并带回 input', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    p.toolStart({ toolCallId: 'c1', toolName: 'read', args: { path: 'a.ts' } })
    const events = p.toolFallback({ toolCallId: 'c1', toolName: 'read', ended: true })
    const state = fold(events)
    const turn = materialize(state).items[0]
    const frame = turn?.kind === 'turn' ? turn.steps[0]?.frames.at(-1) : undefined
    expect(frame?.kind === 'tool' && frame.frameId).toBe('tool.c1')
    expect(frame?.kind === 'tool' && frame.state).toBe('error')
    expect(frame?.kind === 'tool' && frame.error).toBe(TOOL_FALLBACK_TEXT)
    expect(frame?.kind === 'tool' && frame.input).toEqual({ path: 'a.ts' })
  })

  test('abandonTurn：轮关掉之后插话退回成新的一轮', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    p.abandonTurn()
    expect(p.isTurnOpen).toBe(false)
    const events = p.steeredFrame('下一句')
    const state = fold(events)
    const turns = materialize(state).items.filter((item) => item.kind === 'turn')
    const latest = turns.at(-1)
    expect(latest?.kind === 'turn' && latest.prompt).toBe('下一句')
  })

  test('技能那一句跑完之后轮头仍带技能：turnEnd 不冲掉来源（审查 R-11）', () => {
    const p = projector()
    const events = [
      ...p.userTurn({ text: '看看这段', skills: ['review'] }),
      ...p.textDelta('好'),
      ...p.turnEnd('completed', null),
    ]
    const turn = materialize(fold(events)).items[0]
    expect(turn?.kind === 'turn' && turn.origin).toEqual({
      kind: 'user',
      skillActivations: [{ skillName: 'review' }],
    })
    expect(turn?.kind === 'turn' && turn.prompt).toBe('看看这段')
  })

  test('带技能的插话帧与未开轮时的新轮都保留技能来源', () => {
    const p = projector()
    const frames = framesOf(
      fold([...p.userTurn({ text: '打底' }), ...p.steeredFrame('再画一个', [], [], ['kubai-icons'])]),
    )
    const frame = frames.find((candidate) => candidate.kind === 'text' && candidate.role === 'user')
    expect(frame?.kind === 'text' && frame.role === 'user' ? frame.origin : undefined).toEqual({
      kind: 'user',
      skillActivations: [{ skillName: 'kubai-icons' }],
    })

    const q = projector()
    const turn = materialize(fold(q.steeredFrame('第一句', [], [], ['kubai-icons']))).items[0]
    expect(turn?.kind === 'turn' ? turn.origin : undefined).toEqual({
      kind: 'user',
      skillActivations: [{ skillName: 'kubai-icons' }],
    })
  })
})
