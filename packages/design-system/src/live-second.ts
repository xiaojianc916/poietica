import { computed, effect, signal } from 'nsh'

const LIVE_SECOND_INTERVAL_MS = 1000

const tick = signal(0)
const current = computed(() => {
  tick()
  return Date.now()
})
let holders = 0
let timer: ReturnType<typeof setInterval> | undefined

export function liveSecond(active: () => boolean): () => number {
  effect(() => {
    if (!active()) return undefined
    holders += 1
    timer ??= setInterval(() => tick.update((value) => value + 1), LIVE_SECOND_INTERVAL_MS)
    return () => {
      holders -= 1
      if (holders > 0 || timer === undefined) return
      clearInterval(timer)
      timer = undefined
    }
  })
  return current
}
