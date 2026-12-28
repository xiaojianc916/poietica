import { describe, expect, test } from 'bun:test'
import { type AgentEvent, EMPTY_THREAD_STATE, materialize, reduceAll, type ThreadState } from '@poietica/agent-model'
import { TOOL_FALLBACK_TEXT } from '../live'
import { GOAL_CONTINUATION_ORIGIN } from '../origin'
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

  test('思考 + 文本各占一帧', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    const state = fold([...p.thinkingDelta('想'), ...p.textDelta('答')])
    expect(snapshot(state).thoughts).toEqual(['想'])
    expect(snapshot(state).texts).toEqual(['答'])
  })

  test('封流收过的帧在轮尾不再重复收尾', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    p.assistantMessageStart()
    const events = [
      ...p.textDelta('先看文件', 0),
      ...p.toolInput({ toolCallId: 'c1', toolName: 'read', args: { path: 'a.ts' }, final: true }),
      ...p.toolStart({ toolCallId: 'c1', toolName: 'read', args: { path: 'a.ts' } }),
      ...p.toolEnd({ toolCallId: 'c1', toolName: 'read', result: 'ok' }),
      ...p.turnEnd('completed', null),
    ]
    const completed = events.filter(
      (event): event is Extract<AgentEvent, { type: 'item.completed' }> =>
        event.type === 'item.completed' && event.frame.kind === 'text',
    )
    expect(
      completed.map((event) => (event.frame.kind === 'text' ? [event.frame.frameId, event.frame.text] : [])),
    ).toEqual([['t1.a0.c0', '先看文件']])
  })

  test('插话后接着流同一帧：轮尾按合并后的正文收一次', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    p.assistantMessageStart()
    const events = [
      ...p.textDelta('前半', 0),
      ...p.steeredFrame('插一句'),
      ...p.textDelta('后半', 0),
      ...p.turnEnd('completed', null),
    ]
    const completed = events.filter(
      (event): event is Extract<AgentEvent, { type: 'item.completed' }> =>
        event.type === 'item.completed' && event.frame.kind === 'text' && event.frame.role === 'assistant',
    )
    expect(
      completed.map((event) => (event.frame.kind === 'text' ? [event.frame.frameId, event.frame.text] : [])),
    ).toEqual([
      ['t1.a0.c0', '前半'],
      ['t1.a0.c0', '前半后半'],
    ])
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

  test('notice 落在当前 step，不绑轮也能生成 marker', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    const events = [...p.notice('warning', '小心', 'omp'), ...p.marker({ markerId: 'm1', marker: 'compaction' })]
    const state = fold(events)
    const turn = materialize(state).items[0]
    const frames = turn?.kind === 'turn' ? (turn.steps[0]?.frames ?? []) : []
    expect(frames.some((f) => f.kind === 'notice' && f.message === '小心')).toBe(true)
    expect(materialize(state).items.some((i) => i.kind === 'marker' && i.markerId === 'm1')).toBe(true)
  })

  test('没开轮时所有流式与工具调用都不产出事件', () => {
    const p = projector()
    expect(p.textDelta('x')).toEqual([])
    expect(p.thinkingDelta('x')).toEqual([])
    expect(p.toolStart({ toolCallId: 'c', toolName: 't', args: {} })).toEqual([])
    expect(p.turnEnd('completed', null)).toEqual([])
  })

  test('相位 meta.merge 每档只报一次（同一相位不重复合并）', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    const first = p.textDelta('a')
    const second = p.textDelta('b')
    expect(first.some((event) => event.type === 'agent.updated')).toBe(true)
    expect(second.some((event) => event.type === 'agent.updated')).toBe(false)
    const state = fold([...first, ...second])
    expect(materialize(state).items.length).toBe(1)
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

  test('toolFallback：没 start 过的格会封掉正在流的正文，之后另起一帧', () => {
    const p = projector()
    p.userTurn({ text: 'q' })
    const before = p.textDelta('前半')
    const fallback = p.toolFallback({ toolCallId: 'c9', toolName: 'bash', ended: null })
    const after = p.textDelta('后半')

    const state = fold([...before, ...fallback, ...after])
    expect(snapshot(state).texts).toEqual(['前半', '后半'])
    const tools = framesOf(state).filter((frame) => frame.kind === 'tool')
    expect(tools).toHaveLength(1)
    expect(tools[0]?.kind === 'tool' && tools[0].frameId).toBe('tool.c9')
    expect(tools[0]?.kind === 'tool' && tools[0].state).toBe('running')
  })

  test('toolFallback 在没开着轮时返回空', () => {
    const p = projector()
    expect(p.toolFallback({ toolCallId: 'c1', toolName: 'read', ended: true })).toEqual([])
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

  test('turnEnd 之后的累加器状态与 abandonTurn 完全一致', () => {
    const closed = projector()
    closed.userTurn({ text: 'q' })
    closed.toolStart({ toolCallId: 'c1', toolName: 'read', args: {} })
    closed.turnEnd('completed', null)

    const abandoned = projector()
    abandoned.userTurn({ text: 'q' })
    abandoned.toolStart({ toolCallId: 'c1', toolName: 'read', args: {} })
    abandoned.abandonTurn()

    expect(closed.isTurnOpen).toBe(abandoned.isTurnOpen)
    expect(closed.turnOrdinal).toBe(abandoned.turnOrdinal)
    expect(closed.toolFallback({ toolCallId: 'c1', toolName: 'read', ended: true })).toEqual(
      abandoned.toolFallback({ toolCallId: 'c1', toolName: 'read', ended: true }),
    )

    const first = fold(closed.userTurn({ text: '下一句' }))
    const second = fold(abandoned.userTurn({ text: '下一句' }))
    expect(JSON.stringify(materialize(first))).toBe(JSON.stringify(materialize(second)))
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

  test('目标续跑开的一轮：来源 goal_continuation、不带 prompt，收尾也不变（审查 R-11）', () => {
    const p = projector()
    p.userTurn({ text: '把测试迁完' })
    p.turnEnd('completed', null)
    const events = [...p.goalContinuationTurn(), ...p.textDelta('接着干'), ...p.turnEnd('completed', null)]
    const state = fold(events)
    const turn = materialize(state).items.find((item) => item.kind === 'turn' && item.ordinal === 2)
    expect(turn?.kind === 'turn' && turn.origin).toEqual(GOAL_CONTINUATION_ORIGIN)
    expect(turn?.kind === 'turn' && turn.prompt).toBeUndefined()
    expect(turn?.kind === 'turn' && turn.ordinal).toBe(2)
    expect(snapshot(state).texts).toEqual(['接着干'])
  })
})
