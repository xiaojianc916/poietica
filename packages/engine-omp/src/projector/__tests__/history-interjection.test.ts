import { describe, expect, test } from 'bun:test'
import { EMPTY_THREAD_STATE, reduceAll, snapshotOf, type TranscriptPage } from '@poietica/runtime/model'
import { lastTurnOrdinal, type OmpMessage, projectHistoryPage } from '../history'
import { LiveProjector } from '../live'
import { assistant, prompts, T0, toolCall, toolResult, user } from './fixtures/history'

const iso = (offset: number): string => new Date(T0 + offset).toISOString()
const done = (message: OmpMessage, completedAt: number): OmpMessage => ({ ...message, completedAt: T0 + completedAt })
const resultAt = (id: string, content: unknown, at: number): OmpMessage => ({
  ...toolResult(id, content),
  timestamp: T0 + at,
})

function shape(page: TranscriptPage) {
  return page.items.flatMap((item) =>
    item.kind === 'turn'
      ? [
          {
            prompt: item.prompt,
            frames: item.steps.flatMap((s) => s.frames.flatMap(labelOf)),
          },
        ]
      : [],
  )
}

type Frame = Extract<TranscriptPage['items'][number], { kind: 'turn' }>['steps'][number]['frames'][number]

function labelOf(f: Frame): string[] {
  if (f.kind === 'tool') return [`tool:${f.name}`]
  if (f.kind !== 'text') return [f.kind]
  return f.role === 'user' && f.origin === undefined ? [] : [`${f.role}:${f.text}`]
}

function userFrames(page: TranscriptPage) {
  return page.items.flatMap((item) =>
    item.kind === 'turn'
      ? item.steps.flatMap((s) =>
          s.frames.flatMap((f) =>
            f.kind === 'text' && f.role === 'user' && f.origin !== undefined
              ? [{ text: f.text, origin: f.origin }]
              : [],
          ),
        )
      : [],
  )
}

const reported: OmpMessage[] = [
  user('你认为最佳做法是什么？', 0),
  done(toolCall('c1', 'bash', { command: 'sed -n 1,9p a.ts' }, 1_000), 3_000),
  resultAt('c1', '源码', 80_000),
  done(assistant('先核对一下', 81_000), 89_000),
  user('快点啊', 6_000),
  done(assistant('一句话：最佳做法是……', 90_000), 182_000),
]

describe('跑着时送进去的人话不开新轮（R-23）', () => {
  test('截图那一轮：排队被同一次运行吃掉的话落进这一轮，只有一轮、时长从提问算到答完', () => {
    const page = projectHistoryPage(reported, null)
    expect(page.items.length).toBe(1)
    expect(prompts(page)).toEqual(['你认为最佳做法是什么？'])
    expect(shape(page)[0]?.frames).toEqual([
      'tool:bash',
      'assistant:先核对一下',
      'user:快点啊',
      'assistant:一句话：最佳做法是……',
    ])
    const turn = page.items[0]
    expect(turn?.kind === 'turn' && turn.startedAt).toBe(iso(0))
    expect(turn?.kind === 'turn' && turn.endedAt).toBe(iso(182_000))
    expect(lastTurnOrdinal(reported)).toBe(1)
    expect(userFrames(page)).toEqual([{ text: '快点啊', origin: { kind: 'user' } }])
  })

  test('被叫停 / 出错之后排着的话另起一次运行：即使带插话标、提交得早，也是新的一轮', () => {
    for (const stopReason of ['aborted', 'error']) {
      const page = projectHistoryPage(
        [
          user('一', 0),
          { ...done(assistant('答到一半', 10), 30), stopReason },
          { ...user('二', 20), steering: true },
          assistant('答二', 40),
        ],
        null,
      )
      expect(prompts(page)).toEqual(['一', '二'])
    }
  })

  test('插话带的图挂在那一帧上，号与开轮那句不撞', () => {
    const image = { type: 'image', data: 'QUJD', mimeType: 'image/png' }
    const page = projectHistoryPage(
      [
        { role: 'user', timestamp: T0, content: [{ type: 'text', text: '看图' }, image] },
        done(assistant('在看', 10), 50),
        { role: 'user', timestamp: T0 + 20, content: [{ type: 'text', text: '还有这张' }, image] },
        assistant('好', 60),
      ],
      null,
    )
    const frame = page.items.flatMap((item) =>
      item.kind === 'turn'
        ? item.steps.flatMap((s) => s.frames.filter((f) => f.kind === 'text' && f.role === 'user'))
        : [],
    )[0]
    const ids = frame?.kind === 'text' ? frame.attachmentIds : undefined
    expect(ids?.length).toBe(1)
    const attachments = page.attachments
    expect(attachments).toHaveLength(2)
    expect(attachments[0]!.attachmentId).not.toBe(attachments[1]!.attachmentId)
    expect(ids?.[0]).toBe(attachments[1]!.attachmentId)
  })
})

describe('实时与重开一致', () => {
  test('同一次运行里插过话：实时投影与历史投影的轮数、人话、帧序一致', () => {
    const p = new LiveProjector({ now: () => T0 })
    const liveOps = [
      ...p.userTurn({ text: '你认为最佳做法是什么？' }),
      ...p.toolStart({ toolCallId: 'c1', toolName: 'bash', args: { command: 'sed -n 1,9p a.ts' } }),
      ...p.toolEnd({
        toolCallId: 'c1',
        toolName: 'bash',
        result: { content: [{ type: 'text', text: '源码' }], details: {} },
      }),
      ...p.textDelta('先核对一下'),
      ...p.steeredFrame('快点啊'),
      ...p.textDelta('一句话：最佳做法是……'),
      ...p.turnEnd('completed', null),
    ]
    const live = snapshotOf(reduceAll(EMPTY_THREAD_STATE, liveOps)) as unknown as TranscriptPage
    const history = projectHistoryPage(reported, null)
    expect(shape(history)).toEqual(shape(live))
    expect(userFrames(history)).toEqual(userFrames(live))
  })
})

describe('重开页面的技能来源恢复', () => {
  const skillPrompt = (text: string, args: string, at: number): OmpMessage => ({
    role: 'custom',
    customType: 'skill-prompt',
    attribution: 'user',
    display: true,
    timestamp: T0 + at,
    content: [{ type: 'text', text }],
    details: { name: 'review', args },
  })

  test('首轮技能消息：回合头带技能激活', () => {
    const page = projectHistoryPage([skillPrompt('技能正文', '看看这段', 0), done(assistant('好', 20), 30)], null)
    const turn = page.items[0]
    expect(turn?.kind === 'turn' ? turn.origin : undefined).toEqual({
      kind: 'user',
      skillActivations: [{ skillName: 'review' }],
    })
    expect(turn?.kind === 'turn' ? turn.prompt : undefined).toBe('看看这段')
  })

  test('轮中技能插话：用户帧带技能激活', () => {
    const page = projectHistoryPage(
      [user('打底', 0), done(assistant('先做', 10), 50), skillPrompt('技能正文', '再画一个', 20), assistant('好', 60)],
      null,
    )
    expect(userFrames(page)).toEqual([
      { text: '再画一个', origin: { kind: 'user', skillActivations: [{ skillName: 'review' }] } },
    ])
  })
})
