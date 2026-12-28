import { describe, expect, test } from 'bun:test'
import { RunError, run } from '../run'

const NODE = process.execPath

describe('run', () => {
  test('退出码不在 okExitCodes 时抛 RunError(exit)', async () => {
    const error = await run(NODE, ['-e', 'process.exit(3)']).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RunError)
    expect((error as RunError).reason).toBe('exit')
    expect((error as RunError).exitCode).toBe(3)
  })

  test('超时：杀整棵进程树并在有界时间内抛 RunError(timeout)', async () => {
    const started = Date.now()
    const error = await run(NODE, ['-e', 'setTimeout(() => {}, 60000)'], { timeoutMs: 300 }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RunError)
    expect((error as RunError).reason).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(5000)
  })

  test('中止：抛 RunError(aborted)', async () => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 100)
    const error = await run(NODE, ['-e', 'setTimeout(() => {}, 60000)'], { signal: controller.signal }).catch(
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(RunError)
    expect((error as RunError).reason).toBe('aborted')
  })

  test('启动失败：reason 为 spawn', async () => {
    const error = await run('C:\\nope.exe', []).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RunError)
    expect((error as RunError).reason).toBe('spawn')
  })

  test('参数含空格与引号时原样传递（不经 shell）', async () => {
    const result = await run(NODE, ['-e', 'console.log(process.argv[1])', 'a "b" c'])
    expect(result.stdout).toBe('a "b" c\n')
  })
})
