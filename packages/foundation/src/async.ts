import { InvariantError } from './assert'

import { type Clock, systemClock } from './clock'

export class Deferred<T> {
  readonly promise: Promise<T>
  private resolveFn!: (value: T) => void
  private rejectFn!: (reason: unknown) => void
  private state: 'pending' | 'resolved' | 'rejected' = 'pending'

  constructor() {
    this.promise = new Promise<T>((resolve, reject) => {
      this.resolveFn = resolve
      this.rejectFn = reject
    })
  }

  get settled(): boolean {
    return this.state !== 'pending'
  }

  resolve(value: T): void {
    if (this.state !== 'pending') return
    this.state = 'resolved'
    this.resolveFn(value)
  }

  reject(reason: unknown): void {
    if (this.state !== 'pending') return
    this.state = 'rejected'
    this.rejectFn(reason)
  }
}

export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => Error,
  clock: Clock = systemClock,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = clock.setTimeout(() => reject(onTimeout()), ms)
    promise.then(
      (value) => {
        timer.dispose()
        resolve(value)
      },
      (error: unknown) => {
        timer.dispose()
        reject(error)
      },
    )
  })
}
export async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  map: (item: T, index: number) => Promise<R> | R,
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new InvariantError(`并发上限必须是正整数：${String(limit)}`)
  }
  const results = new Array<R>(items.length)
  const iterator = items.values()
  let index = 0
  let failed = false
  const take = (): { readonly item: T; readonly index: number } | null => {
    if (failed) return null
    const next = iterator.next()
    if (next.done) return null
    const at = index
    index += 1
    return { item: next.value, index: at }
  }
  const worker = async (): Promise<void> => {
    for (let slot = take(); slot !== null; slot = take()) {
      try {
        results[slot.index] = await map(slot.item, slot.index)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
