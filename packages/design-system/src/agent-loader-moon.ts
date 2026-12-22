export type AgentLoaderState = 'thinking' | 'working' | 'waiting' | 'done' | 'error'

export type AgentLoaderMark = 'tick' | 'cross' | null

export interface AgentLoaderView {
  phaseAngle: number
  lightAngle: number
  guideStrength: number
  loaderOpacity: number
  markKind: AgentLoaderMark
  markOpacity: number
  markProgress: number
  shakeX: number
}

export interface AgentLoaderEngine {
  readonly view: AgentLoaderView
  sync(state: AgentLoaderState, reduced: boolean, now: number): boolean
  tick(now: number): boolean
}

export const AGENT_LOADER_TIMINGS = {
  loaderFadeMs: 240,
  markDelayMs: 140,
  markWriteMs: 420,
  markFadeMs: 160,
  loaderReturnMs: 240,
  shakeTotalMs: 1100,
} as const

const TAU = Math.PI * 2
const REST_PHASE = 0.27
const REST_ANGLE = Math.acos(1 - 2 * REST_PHASE)
const THINKING_RATE = TAU * 0.5
const WORKING_RATE = TAU * 0.95
const WORKING_SPIN = 2.4
const WAITING_CENTER = 0.27
const WAITING_SWING = 0.1
const WAITING_OMEGA = 1.7
const GUIDE_FULL = 1
const GUIDE_DIM = 0.6
const EASE_RATE = 7
const ERROR_EASE = 16
const DONE_EASE = 4
const MAX_FRAME_DT = 0.05
const SHAKE_AMPLITUDE = 1.6
const SHAKE_FREQUENCY = 7
const SHAKE_DECAY = 7
const SHAKE_START_MS = AGENT_LOADER_TIMINGS.markDelayMs + AGENT_LOADER_TIMINGS.markWriteMs
const MARK_SETTLE_MS = SHAKE_START_MS
const ERROR_SETTLE_MS = MARK_SETTLE_MS + AGENT_LOADER_TIMINGS.shakeTotalMs

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value))
}

function clamp01(value: number): number {
  return clamp(value, 0, 1)
}

function approach(current: number, target: number, k: number): number {
  return current + (target - current) * k
}

function normalizeAngle(angle: number): number {
  const wrapped = angle % TAU
  return wrapped < 0 ? wrapped + TAU : wrapped
}

function shortestDelta(from: number, to: number): number {
  return normalizeAngle(to - from + Math.PI) - Math.PI
}

function uprightAngle(angle: number): number {
  return Math.round(angle / Math.PI) * Math.PI
}

function isMarkState(state: AgentLoaderState): boolean {
  return state === 'done' || state === 'error'
}

function markKindOf(state: AgentLoaderState): AgentLoaderMark {
  if (state === 'error') return 'cross'
  if (state === 'done') return 'tick'
  return null
}

function guideTargetOf(state: AgentLoaderState): number {
  return state === 'waiting' ? GUIDE_DIM : GUIDE_FULL
}

function phaseRateOf(state: AgentLoaderState): number {
  if (state === 'working') return WORKING_RATE
  if (state === 'thinking') return THINKING_RATE
  return 0
}

function easeMultiplierOf(state: AgentLoaderState): number {
  if (state === 'error') return ERROR_EASE
  if (state === 'done') return DONE_EASE
  return 1
}

function settleMsOf(state: AgentLoaderState): number {
  return state === 'error' ? ERROR_SETTLE_MS : MARK_SETTLE_MS
}

function waitingTargetAngle(current: number, elapsed: number): number {
  const lit = WAITING_CENTER + WAITING_SWING * Math.sin(WAITING_OMEGA * elapsed)
  const angle = Math.acos(clamp(1 - 2 * lit, -1, 1))
  const counter = TAU - angle
  const normalized = normalizeAngle(current)
  return Math.abs(shortestDelta(normalized, angle)) <= Math.abs(shortestDelta(normalized, counter)) ? angle : counter
}

export function createAgentLoaderEngine(initial: AgentLoaderState): AgentLoaderEngine {
  const view: AgentLoaderView = {
    phaseAngle: REST_ANGLE,
    lightAngle: 0,
    guideStrength: guideTargetOf(initial),
    loaderOpacity: 1,
    markKind: null,
    markOpacity: 0,
    markProgress: 0,
    shakeX: 0,
  }
  let state = initial
  let reduced = false
  let started = false
  let returning = false
  let phaseSpeed = phaseRateOf(initial)
  let spinSpeed = 0
  let guideTarget = guideTargetOf(initial)
  let waitElapsed = 0
  let stateSince = 0
  let lastNow: number | null = null
  let returnSince = 0
  let returnLoaderStart = 1
  let returnMarkStart = 0
  let enterLoaderStart = 1

  const settleLight = (dt: number, k: number): void => {
    if (state === 'working') {
      spinSpeed = approach(spinSpeed, WORKING_SPIN, k)
      view.lightAngle += spinSpeed * dt
      return
    }
    spinSpeed = approach(spinSpeed, 0, k)
    view.lightAngle += spinSpeed * dt
    const target = uprightAngle(view.lightAngle)
    view.lightAngle += (target - view.lightAngle) * k
  }

  const beginMark = (next: AgentLoaderState, now: number, loaderStart: number): void => {
    state = next
    stateSince = now
    returning = false
    enterLoaderStart = clamp01(loaderStart)
    view.loaderOpacity = enterLoaderStart
    view.markKind = markKindOf(next)
    view.markOpacity = 0
    view.markProgress = 0
    view.shakeX = 0
    phaseSpeed = 0
  }

  const beginLive = (next: AgentLoaderState, now: number): void => {
    state = next
    stateSince = now
    if (next === 'waiting') waitElapsed = 0
    guideTarget = guideTargetOf(next)
    if (returning) return
    view.loaderOpacity = 1
    view.markKind = null
    view.markOpacity = 0
    view.markProgress = 0
    view.shakeX = 0
  }

  const beginReturn = (next: AgentLoaderState, now: number): void => {
    state = next
    stateSince = now
    returning = true
    returnSince = now
    returnLoaderStart = clamp01(view.loaderOpacity)
    returnMarkStart = clamp01(view.markOpacity)
    view.markProgress = 1
    if (next === 'waiting') waitElapsed = 0
    guideTarget = guideTargetOf(next)
  }

  const applyReduced = (next: AgentLoaderState, now: number): void => {
    state = next
    reduced = true
    started = true
    returning = false
    phaseSpeed = 0
    spinSpeed = 0
    waitElapsed = 0
    guideTarget = guideTargetOf(next)
    stateSince = now
    lastNow = now
    view.phaseAngle = REST_ANGLE
    view.lightAngle = 0
    view.guideStrength = guideTarget
    view.shakeX = 0
    if (isMarkState(next)) {
      view.loaderOpacity = 0
      view.markKind = markKindOf(next)
      view.markOpacity = 1
      view.markProgress = 1
      return
    }
    view.loaderOpacity = 1
    view.markKind = null
    view.markOpacity = 0
    view.markProgress = 0
  }

  const transitionState = (next: AgentLoaderState, now: number): void => {
    if (isMarkState(next)) {
      beginMark(next, now, isMarkState(state) ? 0 : view.loaderOpacity)
      return
    }
    if (isMarkState(state)) {
      beginReturn(next, now)
      return
    }
    beginLive(next, now)
  }

  const updateShake = (elapsed: number): void => {
    if (state !== 'error' || elapsed <= SHAKE_START_MS) {
      view.shakeX = 0
      return
    }
    const t = (elapsed - SHAKE_START_MS) / 1000
    view.shakeX = SHAKE_AMPLITUDE * Math.sin(TAU * SHAKE_FREQUENCY * t) * Math.exp(-SHAKE_DECAY * t)
  }

  const updateMark = (now: number, dt: number): void => {
    const elapsed = Math.max(0, now - stateSince)
    const k = Math.min(1, dt * EASE_RATE * easeMultiplierOf(state))
    view.guideStrength = approach(view.guideStrength, guideTarget, k)
    settleLight(dt, k)
    const fadeT = clamp01(elapsed / AGENT_LOADER_TIMINGS.loaderFadeMs)
    view.loaderOpacity = enterLoaderStart * (1 - fadeT)
    const writeElapsed = elapsed - AGENT_LOADER_TIMINGS.markDelayMs
    view.markProgress = clamp01(writeElapsed / AGENT_LOADER_TIMINGS.markWriteMs)
    view.markOpacity = writeElapsed >= 0 ? 1 : 0
    updateShake(elapsed)
    if (elapsed < settleMsOf(state)) return
    view.loaderOpacity = 0
    view.markOpacity = 1
    view.markProgress = 1
    view.shakeX = 0
    view.lightAngle = uprightAngle(view.lightAngle)
  }

  const updateReturn = (now: number): void => {
    const elapsed = Math.max(0, now - returnSince)
    const loaderT = clamp01(elapsed / AGENT_LOADER_TIMINGS.loaderReturnMs)
    const markT = clamp01(elapsed / AGENT_LOADER_TIMINGS.markFadeMs)
    view.loaderOpacity = returnLoaderStart + (1 - returnLoaderStart) * loaderT
    view.markOpacity = returnMarkStart * (1 - markT)
    view.markProgress = 1
    if (elapsed < Math.max(AGENT_LOADER_TIMINGS.loaderReturnMs, AGENT_LOADER_TIMINGS.markFadeMs)) return
    returning = false
    view.loaderOpacity = 1
    view.markKind = null
    view.markOpacity = 0
    view.shakeX = 0
  }

  const updateLive = (now: number, dt: number): void => {
    const k = Math.min(1, dt * EASE_RATE)
    view.guideStrength = approach(view.guideStrength, guideTarget, k)
    if (returning) updateReturn(now)
    if (state === 'waiting') {
      waitElapsed += dt
      const target = waitingTargetAngle(view.phaseAngle, waitElapsed)
      view.phaseAngle += shortestDelta(view.phaseAngle, target) * k
      phaseSpeed = approach(phaseSpeed, 0, k)
    } else {
      phaseSpeed = approach(phaseSpeed, phaseRateOf(state), k)
      view.phaseAngle = normalizeAngle(view.phaseAngle + phaseSpeed * dt)
    }
    settleLight(dt, k)
  }

  const runningAt = (now: number): boolean => (isMarkState(state) ? now - stateSince < settleMsOf(state) : true)

  const start = (nextState: AgentLoaderState, now: number): void => {
    started = true
    reduced = false
    lastNow = now
    if (isMarkState(nextState)) beginMark(nextState, now, 1)
    else beginLive(nextState, now)
  }

  const resumeFromReduced = (nextState: AgentLoaderState, now: number): void => {
    reduced = false
    lastNow = now
    if (isMarkState(nextState)) {
      beginMark(nextState, now, 0)
      return
    }
    returning = false
    state = nextState
    stateSince = now
    if (nextState === 'waiting') waitElapsed = 0
    guideTarget = guideTargetOf(nextState)
    view.loaderOpacity = 1
    view.markKind = null
    view.markOpacity = 0
    view.markProgress = 0
    view.shakeX = 0
  }

  const sync = (nextState: AgentLoaderState, nextReduced: boolean, now: number): boolean => {
    if (nextReduced) {
      applyReduced(nextState, now)
      return false
    }
    if (!started) {
      start(nextState, now)
      return runningAt(now)
    }
    if (reduced) {
      resumeFromReduced(nextState, now)
      return runningAt(now)
    }
    if (nextState !== state) transitionState(nextState, now)
    return runningAt(now)
  }

  const tick = (now: number): boolean => {
    if (reduced) return false
    const dt = lastNow === null ? 0 : clamp((now - lastNow) / 1000, 0, MAX_FRAME_DT)
    lastNow = now
    if (isMarkState(state)) {
      updateMark(now, dt)
      return now - stateSince < settleMsOf(state)
    }
    updateLive(now, dt)
    return true
  }

  return { view, sync, tick }
}
