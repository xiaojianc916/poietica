/**
 * omp 的 cli 模块被 import 时会不会自己按 argv 派发（omp 知识 #1）。
 *
 * `process.env.PI_COMPILED` 必须字面写在这里：编译版的 define 只替换这个字面量，写成别的读法在编译版里就读成运行时的空值。
 */
export function ompCliSelfDispatches(
  compiled: boolean = process.env.PI_COMPILED === 'true',
  mainThread: boolean = Bun.isMainThread,
): boolean {
  return compiled || !mainThread
}

export interface EarlyMessagePort {
  on(event: string, listener: (value: unknown) => void): unknown
  off(event: string, listener: (value: unknown) => void): unknown
}

export const EARLY_MESSAGE_HOLD_MS = 30_000

export function holdEarlyMessages(port: EarlyMessagePort, holdMs: number = EARLY_MESSAGE_HOLD_MS): void {
  const queue: unknown[] = []
  const buffer = (value: unknown): void => {
    queue.push(value)
  }
  const original = port.on
  let released = false
  const release = (): void => {
    if (released) return
    released = true
    clearTimeout(timer)
    port.off('message', buffer)
    port.on = original
    queue.length = 0
  }
  port.on = function patched(this: EarlyMessagePort, event: string, listener: (value: unknown) => void): unknown {
    if (event !== 'message' || released) return original.call(this, event, listener)
    const result = original.call(this, event, listener)
    const held = queue.splice(0)
    release()
    for (const value of held) listener(value)
    return result
  }
  original.call(port, 'message', buffer)
  const timer = setTimeout(release, holdMs)
  if ('unref' in timer && typeof timer.unref === 'function') timer.unref()
}
