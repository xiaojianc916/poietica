import { describe, expect, test } from 'bun:test'
import { type AgentEvent, EMPTY_THREAD_STATE, reduceAll, type TranscriptFrame } from '@poietica/runtime/model'
import { LiveProjector, TOOL_INPUT_INTERVAL_MS, TOOL_INPUT_MIN_GROWTH_BYTES } from '../live'
import { framesOf, T0 } from './fixtures/live'

function rig() {
  let at = T0
  const p = new LiveProjector({ now: () => at })
  p.userTurn({ text: 'q' })
  return {
    p,
    advance: (ms: number) => {
      at += ms
    },
    input: (args: unknown, final = false) => p.toolInput({ toolCallId: 'c1', toolName: 'intelligent_ui', args, final }),
  }
}

function toolFrames(events: readonly AgentEvent[]): Extract<TranscriptFrame, { kind: 'tool' }>[] {
  return framesOf(reduceAll(EMPTY_THREAD_STATE, events)).filter(
    (frame): frame is Extract<TranscriptFrame, { kind: 'tool' }> => frame.kind === 'tool',
  )
}

describe('LiveProjector · 参数流式上屏', () => {
  test('I2 双门限：250ms 内不发；到点但增长不足也不发；增长够才发；final 不受门限、只去重', () => {
    const r = rig()
    const big = 'x'.repeat(TOOL_INPUT_MIN_GROWTH_BYTES)
    r.input({ html: '<p' })
    r.advance(TOOL_INPUT_INTERVAL_MS - 1)
    expect(r.input({ html: '<p>a' })).toEqual([])
    r.advance(1)
    expect(r.input({ html: '<p>a' })).toEqual([])
    r.advance(TOOL_INPUT_INTERVAL_MS)
    expect(r.input({ html: `<p>a${big}` })).toHaveLength(1)
    r.advance(TOOL_INPUT_INTERVAL_MS)
    expect(r.input({ html: `<p>a${big}` })).toEqual([])
    r.advance(10)
    const final = r.input({ html: `<p>a${big}ab</p>` }, true)
    expect(final).toHaveLength(1)
    expect(toolFrames(final)[0]?.input).toEqual({ html: `<p>a${big}ab</p>` })
    expect(r.input({ html: `<p>a${big}ab</p>` }, true)).toEqual([])
  })

  test('I3 toolStart 同号接手、去掉 inputPending；之后迟到的增量一律不理', () => {
    const r = rig()
    const ops = [...r.input({ html: '<p>' })]
    ops.push(...r.p.toolStart({ toolCallId: 'c1', toolName: 'intelligent_ui', args: { html: '<p>x</p>' } }))
    r.advance(TOOL_INPUT_INTERVAL_MS * 2)
    expect(r.input({ html: '<p>x</p>' }, true)).toEqual([])
    ops.push(...r.p.toolEnd({ toolCallId: 'c1', toolName: 'intelligent_ui', result: 'ok' }))
    r.advance(TOOL_INPUT_INTERVAL_MS * 2)
    expect(r.input({ html: 'late' })).toEqual([])
    const frames = toolFrames(ops)
    expect(frames).toHaveLength(1)
    expect(frames[0]?.state).toBe('done')
    expect(frames[0]?.inputPending).toBeUndefined()
    expect(frames[0]?.input).toEqual({ html: '<p>x</p>' })
  })

  test('I4 轮终时还没开始跑的：按最新那份入参（含节流掉的）收成普通 running', () => {
    const r = rig()
    const ops = [...r.input({ html: '<p>' })]
    r.advance(1)
    ops.push(...r.input({ html: '<p>half' }))
    ops.push(...r.p.turnEnd('cancelled', null))
    const frames = toolFrames(ops)
    expect(frames).toHaveLength(1)
    expect(frames[0]?.state).toBe('running')
    expect(frames[0]?.inputPending).toBeUndefined()
    expect(frames[0]?.input).toEqual({ html: '<p>half' })
    expect(r.input({ html: 'after' })).toEqual([])
  })

  test('I5 没开轮次不发；放弃这一轮之后不再收口', () => {
    const idle = new LiveProjector({ now: () => T0 })
    expect(idle.toolInput({ toolCallId: 'c1', toolName: 't', args: {}, final: false })).toEqual([])
    const r = rig()
    r.input({ html: '<p>' })
    r.p.abandonTurn()
    expect(r.p.turnEnd('completed', null)).toEqual([])
  })
})
