import { computed, effect, signal } from 'nsh'

export function sharedClock(intervalMs: number): (active?: () => boolean) => () => number {
  const tick = signal(0)
  const current = computed(() => {
    tick()
    return Date.now()
  })
  let holders = 0
  let timer: ReturnType<typeof setInterval> | undefined
  const retain = (): (() => void) => {
    holders += 1
    timer ??= setInterval(() => tick.update((value) => value + 1), intervalMs)
    return () => {
      holders -= 1
      if (holders > 0 || timer === undefined) return
      clearInterval(timer)
      timer = undefined
    }
  }
  return (active) => {
    effect(() => {
      if (active !== undefined && !active()) return undefined
      return retain()
    })
    return current
  }
}
