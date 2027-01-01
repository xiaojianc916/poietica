import { sharedClock } from './shared-clock'

export const liveNow = sharedClock(15_000)
