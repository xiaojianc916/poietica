import { type Clock, type Disposable, toDisposable } from '@poietica/foundation'

export interface FakeClock extends Clock {
  advance(ms: number): void
  advanceAsync(ms: number): Promise<void>
  runAllTimeouts(): void
  pendingTimers(): number
}

interface Timer {
  readonly id: number
  due: number
  readonly fn: () => void
  readonly interval: number | null
}

function earliestTimeout(timers: ReadonlyMap<number, Timer>): Timer | undefined {
  let best: Timer | undefined
  for (const t of timers.values()) {
    if (t.interval !== null) continue
    if (best === undefined || t.due < best.due || (t.due === best.due && t.id < best.id)) best = t
  }
  return best
}

export function fakeClock(start = 1_700_000_000_000): FakeClock {
  let now = start
  let nextId = 1
  const timers = new Map<number, Timer>()

  const add = (fn: () => void, ms: number, interval: number | null): Disposable => {
    const id = nextId++
    timers.set(id, { id, due: now + Math.max(0, ms), fn, interval })
    return toDisposable(() => {
      timers.delete(id)
    })
  }

  const nextDue = (limit: number): Timer | undefined => {
    let best: Timer | undefined
    for (const t of timers.values()) {
      if (t.due > limit) continue
      if (best === undefined || t.due < best.due || (t.due === best.due && t.id < best.id)) best = t
    }
    return best
  }

  const fire = (t: Timer): void => {
    now = Math.max(now, t.due)
    if (t.interval === null) timers.delete(t.id)
    else t.due += Math.max(1, t.interval)
    t.fn()
  }

  return {
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms, null),
    setInterval: (fn, ms) => add(fn, ms, ms),
    advance(ms) {
      const target = now + ms
      for (let t = nextDue(target); t !== undefined; t = nextDue(target)) fire(t)
      now = target
    },
    async advanceAsync(ms) {
      const target = now + ms
      await Promise.resolve()
      for (let t = nextDue(target); t !== undefined; t = nextDue(target)) {
        fire(t)
        await Promise.resolve()
        await Promise.resolve()
      }
      now = target
    },
    runAllTimeouts() {
      for (let t = earliestTimeout(timers); t !== undefined; t = earliestTimeout(timers)) fire(t)
    },
    pendingTimers: () => timers.size,
  }
}
