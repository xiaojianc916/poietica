import { describe, expect, spyOn, test } from 'bun:test'
import { Emitter } from '../event'

describe('Emitter', () => {
  test('监听器抛错不影响其它监听器', () => {
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    const emitter = new Emitter<number>()
    const seen: number[] = []
    emitter.event(() => {
      throw new Error('boom')
    })
    emitter.event((v) => seen.push(v))
    emitter.fire(1)
    expect(seen).toEqual([1])
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })

  test('dispose 后 fire 无效果、订阅返回空 Disposable', () => {
    const emitter = new Emitter<number>()
    let count = 0
    emitter.event(() => {
      count++
    })
    emitter.dispose()
    emitter.fire(1)
    const d = emitter.event(() => {
      count++
    })
    d.dispose()
    expect(count).toBe(0)
    expect(emitter.hasListeners).toBe(false)
  })

  test('onListenerError 接住监听者异常，其它监听器仍然收到', () => {
    const seen: number[] = []
    const errors: unknown[] = []
    const emitter = new Emitter<number>({ onListenerError: (error) => errors.push(error) })
    const boom = new Error('boom')
    emitter.event(() => {
      throw boom
    })
    emitter.event((v) => seen.push(v))

    expect(() => emitter.fire(1)).not.toThrow()
    expect(errors).toEqual([boom])
    expect(seen).toEqual([1])
  })
})
