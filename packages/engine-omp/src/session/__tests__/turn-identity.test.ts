import { describe, expect, test } from 'bun:test'
import type { SubmitInput } from '@poietica/runtime/contract'
import type { AgentEvent } from '@poietica/runtime/model'
import { OmpSession } from '../session'
import { hostOf } from './host-fixture'

const INPUT: SubmitInput = { text: '这是什么', images: [], files: [], skills: [], deliverAs: 'turn' }

const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve()
}

function eventRecorder(session: OmpSession): AgentEvent[] {
  const events: AgentEvent[] = []
  session.subscribe((event) => {
    if (event.type === 'timeline') events.push(...event.events)
  })
  return events
}

describe('轮号与提交结果', () => {
  test('提交失败不占轮号：下一轮仍然是 t1，且失败收尾时会按会话文件重新落座', async () => {
    let fail = true
    let reseats = 0
    const base = hostOf({
      promptWithImages: async () => {
        if (fail) throw new Error('prompt rejected')
        return true
      },
    })
    const host = {
      ...base,
      reseat: (): void => {
        reseats += 1
        base.projector.seat(0)
      },
    }
    const session = new OmpSession(host, { sessionId: 's1', sessionFile: 'f1' })
    const events = eventRecorder(session)

    await session.submit(INPUT)
    await settle()
    expect(reseats).toBe(1)

    fail = false
    await session.submit(INPUT)
    await settle()

    const ids = events.flatMap((event) =>
      event.type === 'run.started' ? [event.run.turnId] : event.type === 'run.completed' ? [event.runId] : [],
    )
    expect([...new Set(ids)]).toEqual(['t1'])
  })
})
