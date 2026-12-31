import { describe, expect, test } from 'bun:test'
import { type AppError, SystemErrorCode } from '@poietica/foundation'
import { createTestLogger } from '@poietica/testing/core'
import { createEventHub, defineCoreEvent } from '../events'

const alphaTick = defineCoreEvent<{ n: number }>('alpha', 'tick')
const betaTick = defineCoreEvent<{ n: number }>('beta', 'tick')

describe('core 进程内事件', () => {
  test('订阅、退订、按令牌分发', () => {
    const hub = createEventHub()
    const log = createTestLogger()
    const seen: number[] = []
    const bus = hub.scoped('alpha', [], log)
    const sub = bus.on(alphaTick, (p) => {
      seen.push(p.n)
    })
    bus.emit(alphaTick, { n: 1 })
    sub.dispose()
    bus.emit(alphaTick, { n: 2 })
    expect(seen).toEqual([1])
  })

  test('emit 不属于自己的事件 → kernel.service_access_denied', () => {
    const hub = createEventHub()
    const bus = hub.scoped('alpha', [], createTestLogger())
    let caught: unknown
    try {
      bus.emit(betaTick, { n: 1 })
    } catch (e) {
      caught = e
    }
    expect((caught as AppError | undefined)?.code).toBe(SystemErrorCode.serviceAccessDenied)
  })

  test('订阅前必须在 dependsOn 中声明 ownerModule', () => {
    const hub = createEventHub()
    const bus = hub.scoped('beta', [], createTestLogger())
    let caught: unknown
    try {
      bus.on(alphaTick, () => undefined)
    } catch (e) {
      caught = e
    }
    expect((caught as AppError | undefined)?.code).toBe(SystemErrorCode.serviceAccessDenied)
    expect((caught as AppError | undefined)?.message).toContain("'alpha'")
  })

  test('订阅方的异常不影响发出方，只记 warn 日志', () => {
    const hub = createEventHub()
    const log = createTestLogger()
    const bus = hub.scoped('alpha', [], log)
    let reached = false
    bus.on(alphaTick, () => {
      throw new Error('坏了')
    })
    bus.on(alphaTick, () => {
      reached = true
    })
    bus.emit(alphaTick, { n: 1 })
    expect(reached).toBe(true)
    const warn = log.at('warn').find((r) => r.msg === 'event handler failed')
    expect(warn?.data.event).toBe('core.event_handler.failed')
    expect(warn?.data.kind).toBe('threw')
    expect(warn?.data.coreEvent).toBe('tick')
  })

  test('异步订阅方 reject 时记 warn 而不影响发出方', async () => {
    const hub = createEventHub()
    const log = createTestLogger()
    const bus = hub.scoped('alpha', [], log)
    bus.on(alphaTick, async () => {
      throw new Error('异步坏了')
    })
    bus.emit(alphaTick, { n: 1 })
    await new Promise((r) => setTimeout(r, 5))
    const warn = log.at('warn').find((r) => r.msg === 'event handler failed')
    expect(warn?.data.kind).toBe('rejected')
    expect(warn?.data.coreEvent).toBe('tick')
  })
})
