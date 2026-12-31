import {
  Animated,
  colorScheme,
  createAnimatedValue,
  Easing,
  effect,
  reduceMotion,
  Shader,
  type Signal,
  token,
} from 'nsh'
import { AGENT_GLOW_DEFAULTS, AGENT_GLOW_LOOP_SECONDS, AGENT_GLOW_SHADER } from './agent-glow-shader'

export interface AgentGlowRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface AgentGlowPoint {
  readonly x: number
  readonly y: number
}

export interface AgentGlowProps {
  readonly lit: () => boolean
  readonly visible: Signal<boolean>
  readonly card: () => AgentGlowRect | null
  readonly pointer?: () => AgentGlowPoint | null
  readonly testID?: string
}

const HOVER_IN_TAU = 0.16
const HOVER_OUT_TAU = 0.32
const THEME_FADE_MS = 180
const KEEP_INSET = 24
const ZERO_BOX: readonly number[] = Object.freeze([0, 0, 0, 0])

function nextHover(current: number, target: number, dt: number): number {
  const tau = target > 0.5 ? HOVER_IN_TAU : HOVER_OUT_TAU
  const next = current + (target - current) * (1 - Math.exp(-dt / tau))
  return target < 0.5 && next < 0.002 ? 0 : next
}

function nextLoop(current: number, dt: number): number {
  return (current + dt / AGENT_GLOW_LOOP_SECONDS) % 1
}

export function AgentGlow(props: AgentGlowProps) {
  const clock = createAnimatedValue(0)
  const hover = createAnimatedValue(0)
  const dark = createAnimatedValue(colorScheme() === 'dark' ? 1 : 0)
  let raf = 0
  let last = 0
  let loop = reduceMotion() ? 0.34 : 0
  let hoverValue = 0
  let disposed = false
  let themeAnimation: ReturnType<typeof Animated.timing> | null = null
  if (loop !== 0) clock.set(loop)

  const pointerUniform = (): readonly number[] => {
    const point = props.pointer?.() ?? null
    const rect = props.card()
    if (point === null || rect === null) return [0, 0, 0, 0]
    return [point.x - rect.x, point.y - rect.y, 1, 0]
  }

  const keepUniform = (): readonly number[] => {
    const rect = props.card()
    if (rect === null) return ZERO_BOX
    return [KEEP_INSET, KEEP_INSET, Math.max(rect.width - KEEP_INSET * 2, 0), Math.max(rect.height - KEEP_INSET * 2, 0)]
  }

  const stopLoop = (): void => {
    if (raf !== 0) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }

  const finish = (): void => {
    if (!props.lit()) {
      hoverValue = 0
      hover.set(0)
      props.visible.set(false)
    }
    last = 0
  }

  const tick = (now: number): void => {
    raf = 0
    if (disposed) return
    const dt = last === 0 ? 1 / 60 : Math.min((now - last) / 1000, 0.05)
    last = now
    const target = props.lit() ? 1 : 0
    if (target > 0.5 && !props.visible()) props.visible.set(true)
    hoverValue = nextHover(hoverValue, target, dt)
    hover.set(hoverValue)
    if (!reduceMotion()) {
      loop = nextLoop(loop, dt)
      clock.set(loop)
    }
    const animating = target > 0.5 && !reduceMotion()
    if (!animating && Math.abs(target - hoverValue) <= 0.0008) {
      finish()
      return
    }
    raf = requestAnimationFrame(tick)
  }

  const wake = (): void => {
    if (disposed || raf !== 0) return
    last = 0
    raf = requestAnimationFrame(tick)
  }

  effect(() => {
    if (props.lit() || props.visible()) wake()
  })

  effect(() => {
    reduceMotion()
    if (props.visible()) wake()
  })

  effect(() => {
    const target = colorScheme() === 'dark' ? 1 : 0
    if (themeAnimation !== null) themeAnimation.stop()
    themeAnimation = Animated.timing(dark, {
      toValue: target,
      duration: THEME_FADE_MS,
      easing: Easing.inOut(Easing.ease),
    })
    void themeAnimation.start()
    return () => {
      themeAnimation?.stop()
      themeAnimation = null
    }
  })

  effect(() => () => {
    disposed = true
    stopLoop()
  })

  return (
    <If when={props.visible()}>
      <Shader
        testID={props.testID ?? 'browser-agent-glow'}
        style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, pointerEvents: 'none' }}
        source={AGENT_GLOW_SHADER}
        uniforms={{
          clock,
          hover,
          intensity: AGENT_GLOW_DEFAULTS.intensity / 100,
          hueWidth: AGENT_GLOW_DEFAULTS.hueWidth,
          textGuard: AGENT_GLOW_DEFAULTS.textGuard / 100,
          dark,
          keepCount: 1,
          pointer: pointerUniform(),
          keep0: keepUniform(),
          keep1: ZERO_BOX,
          keep2: ZERO_BOX,
          keep3: ZERO_BOX,
          keep4: ZERO_BOX,
          keep5: ZERO_BOX,
          stainCol: token('agent-glow-stain'),
          hueA: token('agent-glow-hue-a'),
          hueB: token('agent-glow-hue-b'),
          brightCol: token('agent-glow-bright'),
        }}
      />
    </If>
  )
}
