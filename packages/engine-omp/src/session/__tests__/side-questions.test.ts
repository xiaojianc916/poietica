import { describe, expect, test } from 'bun:test'
import type { BtwHistoryRecord } from '@oh-my-pi/pi-coding-agent/session/btw-history'
import { AppError, noopLogger, SystemErrorCode } from '@poietica/foundation'
import { EngineErrorCode } from '@poietica/runtime/contract'
import { type BtwControllerLike, type BtwFrame, type SideEvent, SideQuestions } from '../side-questions'

const record = (patch: Partial<BtwHistoryRecord> = {}): BtwHistoryRecord => ({
  id: 'r1',
  leafId: null,
  question: 'q',
  answer: '',
  status: 'running',
  createdAt: 1,
  updatedAt: 1,
  ...patch,
})

interface Rig {
  readonly side: SideQuestions
  readonly events: SideEvent[]
  output(frame: BtwFrame): void
  controller: BtwControllerLike
}

function rig(overrides: Partial<BtwControllerLike> = {}, hasModel = true): Rig {
  const events: SideEvent[] = []
  let output: (frame: BtwFrame) => void = () => undefined
  const controller: BtwControllerLike = {
    ask: async (question, recordId) => {
      const started = record({ id: recordId ?? 'r1', question })
      output({ type: 'btw_record', record: started })
      return started
    },
    cancel: () => false,
    history: async () => [],
    close: async () => undefined,
    ...overrides,
  }
  const side = new SideQuestions({
    createController: (out) => {
      output = out
      return controller
    },
    hasModel: () => hasModel,
    emit: (event) => events.push(event),
    logger: noopLogger,
  })
  return { side, events, output: (frame) => output(frame), controller }
}

const codeOf = (error: unknown): string | undefined => (error instanceof AppError ? error.code : undefined)

describe('SideQuestions', () => {
  test('没有模型、空问题：不去开问', async () => {
    let asked = 0
    const noModel = rig(
      {
        ask: async () => {
          asked++
          return record()
        },
      },
      false,
    )
    expect(codeOf(await noModel.side.ask('hi', null).catch((e: unknown) => e))).toBe(EngineErrorCode.sideUnavailable)
    expect(codeOf(await noModel.side.ask('  ', null).catch((e: unknown) => e))).toBe(SystemErrorCode.invalidParams)
    expect(asked).toBe(0)
  })

  test('追问不存在的话题：先读历史判掉，报 side_topic_unknown', async () => {
    const r = rig({ history: async () => [record({ id: 'other', status: 'complete' })] })
    expect(codeOf(await r.side.ask('more', 'missing').catch((e: unknown) => e))).toBe(EngineErrorCode.sideTopicUnknown)
    expect(r.side.busy).toBe(false)
  })

  test('omp 开问途中被停（裸 Error）报 cancelled；其余裸 Error 报 side_failed 并带原文', async () => {
    const stopped = rig({
      ask: async () => {
        stopped.side.cancel(null)
        throw new Error('The /btw question was cancelled before it started')
      },
      cancel: () => true,
    })
    expect(codeOf(await stopped.side.ask('x', null).catch((e: unknown) => e))).toBe(SystemErrorCode.cancelled)
    const broken = rig({
      ask: async () => {
        throw new Error('Could not save /btw history: disk full')
      },
    })
    const error = await broken.side.ask('x', null).catch((e: unknown) => e)
    expect(codeOf(error)).toBe(EngineErrorCode.sideFailed)
    expect((error as AppError).message).toContain('disk full')
  })

  test('流式：offset 按已流出的字数配，收口之后迟到的一截不认；在答期间再问报 side_busy', async () => {
    const r = rig()
    const topic = await r.side.ask('q', null)
    expect(topic.turns[0]?.status).toBe('running')
    expect(r.side.busy).toBe(true)
    expect(codeOf(await r.side.ask('again', null).catch((e: unknown) => e))).toBe(EngineErrorCode.sideBusy)
    r.output({ type: 'btw_delta', recordId: 'r1', delta: '你好' })
    r.output({ type: 'btw_delta', recordId: 'r1', delta: 'abc' })
    r.output({ type: 'btw_delta', recordId: 'someone-else', delta: '??' })
    r.output({ type: 'btw_record', record: record({ status: 'complete', answer: '你好abc' }) })
    r.output({ type: 'btw_delta', recordId: 'r1', delta: 'late' })
    expect(r.side.busy).toBe(false)
    const deltas = r.events.flatMap((event) =>
      event.type === 'sideDelta' ? [[event.turn, event.offset, event.delta]] : [],
    )
    expect(deltas).toEqual([
      [0, 0, '你好'],
      [0, 2, 'abc'],
    ])
    expect(r.events.filter((event) => event.type === 'sideTopic')).toHaveLength(2)
  })
})
