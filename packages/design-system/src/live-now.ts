import { computed, effect, signal } from 'nsh'

const LIVE_NOW_INTERVAL_MS = 15_000

const tick = signal(0)
const current = computed(() => {
  tick()
  return Date.now()
})
let holders = 0
let timer: ReturnType<typeof setInterval> | undefined

export function liveNow(): () => number {
  holders += 1
  timer ??= setInterval(() => tick.update((value) => value + 1), LIVE_NOW_INTERVAL_MS)
  effect(() => () => {
    holders -= 1
    if (holders > 0 || timer === undefined) return
    clearInterval(timer)
    timer = undefined
  })
  return current
}
