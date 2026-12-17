import { type Disposable, toDisposable } from './disposable'

export interface Clock {
  now(): number
  setTimeout(fn: () => void, ms: number): Disposable
  setInterval(fn: () => void, ms: number): Disposable
}

export const systemClock: Clock = Object.freeze({
  now: () => Date.now(),
  setTimeout(fn: () => void, ms: number): Disposable {
    const handle = setTimeout(fn, ms)
    return toDisposable(() => clearTimeout(handle))
  },
  setInterval(fn: () => void, ms: number): Disposable {
    const handle = setInterval(fn, ms)
    return toDisposable(() => clearInterval(handle))
  },
})
