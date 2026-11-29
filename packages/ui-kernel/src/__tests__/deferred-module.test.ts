import { describe, expect, test } from 'bun:test'
import { createDeferredModule } from '../react/deferred-module'

/*
 * 设置页的空闲预取靠它：`current()` 必须同步可读（首帧就画），`load()` 同一时刻只发一趟，
 * 失败后下一次还能重试 —— 三条都钉住。
 */
describe('createDeferredModule', () => {
  test('取到之前 current() 是 undefined；取到之后同步可读，且只加载一趟', async () => {
    let calls = 0
    const deferred = createDeferredModule(async () => {
      calls += 1
      return { value: 1 }
    })

    expect(deferred.current()).toBeUndefined()

    const [first, second] = await Promise.all([deferred.load(), deferred.load()])
    expect(first).toBe(second)
    expect(calls).toBe(1)
    expect(deferred.current()).toBe(first)

    await deferred.load()
    expect(calls).toBe(1)
  })

  test('模块到达时通知订阅者', async () => {
    const deferred = createDeferredModule(async () => 'ok')
    let listens = 0
    const stop = deferred.subscribe(() => {
      listens += 1
    })

    await deferred.load()
    expect(listens).toBe(1)

    stop()
    await deferred.load()
    expect(listens).toBe(1)
  })

  test('失败上报并抛出；下一次 load 重试', async () => {
    let attempts = 0
    const failures: unknown[] = []
    const deferred = createDeferredModule(
      async () => {
        attempts += 1
        if (attempts === 1) throw new Error('第一趟失败')
        return 'second'
      },
      { onFailure: (cause) => failures.push(cause) },
    )

    await expect(deferred.load()).rejects.toThrow('第一趟失败')
    expect(failures).toHaveLength(1)
    expect(deferred.current()).toBeUndefined()

    await expect(deferred.load()).resolves.toBe('second')
    expect(deferred.current()).toBe('second')
  })
})
