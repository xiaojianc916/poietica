import { describe, expect, test } from 'bun:test'
import { EMPTY_THREAD_STATE, materialize, reduceAll } from '@poietica/agent-model'
import type { EngineSessionEvent } from '@poietica/runtime-protocol'
import { fakeOmpSession } from './fixtures/omp-session'

const NOW = 1_700_000_000_000

function submit(text: string, deliverAs: 'turn' | 'steer' | 'followUp') {
  return { text, images: [], files: [], skills: [], deliverAs }
}

function foldedItems(events: readonly EngineSessionEvent[]) {
  const timeline = events.flatMap((event) => (event.type === 'timeline' ? event.events : []))
  return materialize(reduceAll(EMPTY_THREAD_STATE, timeline)).items
}

function timelineTexts(events: readonly EngineSessionEvent[]): string[] {
  const texts: string[] = []
  for (const item of foldedItems(events)) {
    if (item.kind !== 'turn') continue
    for (const step of item.steps)
      for (const frame of step.frames) {
        if (frame.kind === 'text') texts.push(frame.text)
      }
  }
  return texts
}

function steeringFrameRoles(events: readonly EngineSessionEvent[]): string[] {
  const roles: string[] = []
  for (const item of foldedItems(events)) {
    if (item.kind !== 'turn') continue
    for (const step of item.steps)
      for (const frame of step.frames) {
        if (frame.kind === 'text') roles.push(frame.role)
      }
  }
  return roles
}

describe('插话的三层投递（legacy interjection-layers.test.ts）', () => {
  test('空闲时的 steer 落成一轮，不是进队列', async () => {
    const fake = await fakeOmpSession()
    await fake.session.submit(submit('一句话', 'steer'))
    expect(fake.calls.map((call) => call.how)).toEqual(['prompt'])
    expect(fake.session.state()).toBe('running')
  })

  test('运行中的 steer 落进 omp 的 steering 队列', async () => {
    const fake = await fakeOmpSession()
    fake.feed({ type: 'agent_end' })
    await fake.session.submit(submit('打底的一轮', 'turn'))
    fake.calls.length = 0

    await fake.session.submit(submit('一句steer', 'steer'))
    expect(fake.calls.map((call) => call.how)).toEqual(['steer'])
    expect(fake.calls[0]?.text).toBe('一句steer')
  })

  test('运行中的 followUp 落进 follow-up 队列，不是 turn', async () => {
    const fake = await fakeOmpSession()
    await fake.session.submit(submit('打底的一轮', 'turn'))
    fake.calls.length = 0

    await fake.session.submit(submit('一句followUp', 'followUp'))
    expect(fake.calls.map((call) => call.how)).toEqual(['followUp'])
  })

  test('挂技能的插话走自定义消息那条路，正文带上原文', async () => {
    const fake = await fakeOmpSession({ skills: [{ name: 'review' }] })
    await fake.session.submit(submit('打底的一轮', 'turn'))
    fake.calls.length = 0

    await fake.session.submit({ ...submit('带技能的一句', 'steer'), skills: ['review'] })
    expect(fake.calls.map((call) => call.how)).toEqual(['customMessage'])
  })

  test('技能投出去的是 SKILL.md 的正文，不是技能名', async () => {
    const fake = await fakeOmpSession({ skills: [{ name: 'review' }] })
    await fake.session.submit({ ...submit('打底', 'turn'), skills: ['review'] })
    await Bun.sleep(20)

    const sent = (fake.calls.find((call) => call.how === 'customMessage')?.text ?? '') as string
    expect(sent).toContain('夹具技能的正文。')
    expect(sent).toContain('review')
    expect(sent).not.toBe('review')
  })
})

describe('折进上下文的插话会被认领（legacy interjection-layers.test.ts）', () => {
  test('轮终之后仍然认得出，画成一句人话而不是消失', async () => {
    const fake = await fakeOmpSession()
    await fake.session.submit(submit('打底', 'turn'))
    await fake.session.submit(submit('一句followUp', 'followUp'))

    fake.feed({
      type: 'message_start',
      message: { role: 'user', content: '一句followUp', timestamp: NOW + 1 },
    })

    const texts = timelineTexts(fake.events)
    expect(texts).toContain('一句followUp')
    expect(steeringFrameRoles(fake.events)).toContain('user')
  })

  test('认不出来的开场白不会被错认成插话', async () => {
    const fake = await fakeOmpSession()
    await fake.session.submit(submit('打底', 'turn'))
    fake.feed({ type: 'message_start', message: { role: 'user', content: '一句steer', timestamp: NOW + 1 } })

    expect(timelineTexts(fake.events)).not.toContain('一句steer')
  })

  test('取消不排空队列：取消之后仍然认得出那一句', async () => {
    const fake = await fakeOmpSession()
    await fake.session.submit(submit('打底', 'turn'))
    await fake.session.submit(submit('一句steer', 'steer'))
    await fake.session.cancel()

    fake.feed({ type: 'message_start', message: { role: 'user', content: '一句steer', timestamp: NOW + 1 } })
    expect(timelineTexts(fake.events)).toContain('一句steer')
  })

  test('同一句话认领一次就出账：第二条 message_start 不再画一遍', async () => {
    const fake = await fakeOmpSession()
    await fake.session.submit(submit('打底', 'turn'))
    await fake.session.submit(submit('一句steer', 'steer'))
    fake.feed({ type: 'message_start', message: { role: 'user', content: '一句steer', timestamp: NOW + 1 } })
    fake.feed({ type: 'message_start', message: { role: 'user', content: '一句steer', timestamp: NOW + 2 } })
    expect(timelineTexts(fake.events).filter((text) => text === '一句steer')).toHaveLength(1)
  })

  test('工具结果与助手消息的发帧不会误认成插话', async () => {
    const fake = await fakeOmpSession()
    await fake.session.submit(submit('打底', 'turn'))
    await fake.session.submit(submit('一句steer', 'steer'))
    fake.feed({ type: 'message_start', message: { role: 'assistant', content: '一句steer', timestamp: NOW + 1 } })
    expect(timelineTexts(fake.events)).not.toContain('一句steer')
  })
})
