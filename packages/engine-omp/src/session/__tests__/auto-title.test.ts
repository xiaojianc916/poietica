import { describe, expect, test } from 'bun:test'
import type { EngineSessionEvent } from '@poietica/runtime-protocol'
import { fakeOmpSession } from '../../projector/__tests__/fixtures/omp-session'

/*
 * 自动总结标题的端口语义（omp 知识 #17）：omp 自己起名，适配器只把结果**报回来**。
 * 宿主的职责只有两处，各有一条用例：开会话时把 `autoTitle` 放进 createAgentSession
 * （session-factory.test.ts 用替身断言入参）；omp 写完名字后由 `onSessionNameChanged` 报回
 * `sessionTitle`（这里）。夹具照 omp 的真实顺序：先写进 SessionManager 再通知（**回调不带
 * 名字**）—— 这条用例同时证明了「必须自己读 getSessionName」。
 */
const SUBMIT = { text: '帮我修一下登录页的样式', images: [], files: [], skills: [], deliverAs: 'turn' } as const

type TitleEvent = Extract<EngineSessionEvent, { type: 'sessionTitle' }>

function titleEvents(events: readonly EngineSessionEvent[]): TitleEvent[] {
  return events.filter((e): e is TitleEvent => e.type === 'sessionTitle')
}

describe('自动总结标题的端口语义（omp 知识 #17）', () => {
  test('T-AT-1 会话名落地 → 一条 sessionTitle 事件，且带上会话文件', async () => {
    const fake = await fakeOmpSession()
    await fake.session.submit(SUBMIT)
    fake.setSessionName('登录页样式修复')

    const events = titleEvents(fake.events)
    expect(events.length).toBe(1)
    expect(events[0]?.title).toBe('登录页样式修复')
    expect(events[0]?.sessionFile).toBe('session-1.jsonl')
  })

  test('T-AT-2 omp 之后再改名：每落一次报一次，第二条的标题同样跟上', async () => {
    const fake = await fakeOmpSession()
    await fake.session.submit(SUBMIT)
    fake.setSessionName('登录页样式修复')
    fake.setSessionName('修复登录页样式与表单校验')

    expect(titleEvents(fake.events).map((e) => e.title)).toEqual(['登录页样式修复', '修复登录页样式与表单校验'])
  })

  test('T-AT-3 打开一条已经有名字的会话（订阅晚于打开）：第一个订阅者拿到补发的那一次', async () => {
    const fake = await fakeOmpSession({ spec: {}, deferSubscribe: true })
    fake.setSessionName('早就起好的名字')
    expect(titleEvents(fake.events)).toEqual([])

    fake.listen()
    expect(titleEvents(fake.events).map((e) => e.title)).toEqual(['早就起好的名字'])
  })
})
