import {
  Animated,
  type AnimatedValue,
  Canvas,
  type CanvasRenderingContext2D,
  type CanvasSize,
  createAnimatedValue,
  Easing,
  effect,
  Path2D,
  reduceMotion,
  token,
} from 'nsh'

export const AGENT_RING_WIDTH = 3
const RING_RADIUS = 6
const SWEEP_A_MS = 2400
const SWEEP_B_MS = 5600
const TURN = Math.PI * 2

function transparentOf(color: string): string {
  const rgb = color.slice(0, 7)
  return rgb.startsWith('#') && rgb.length === 7 ? `${rgb}00` : 'transparent'
}

function ringPath(size: CanvasSize): Path2D {
  const outer = new Path2D()
  outer.roundRect(0, 0, size.width, size.height, RING_RADIUS)
  const inner = new Path2D()
  inner.roundRect(
    AGENT_RING_WIDTH,
    AGENT_RING_WIDTH,
    size.width - AGENT_RING_WIDTH * 2,
    size.height - AGENT_RING_WIDTH * 2,
    Math.max(0, RING_RADIUS - AGENT_RING_WIDTH),
  )
  outer.addPath(inner)
  return outer
}

function paintConic(
  cx: CanvasRenderingContext2D,
  sweep: AnimatedValue,
  color: string,
  stops: readonly (readonly [number, number])[],
  size: CanvasSize,
): void {
  cx.save()
  cx.translate(size.width / 2, size.height / 2)
  cx.rotate(sweep)
  const gradient = cx.createConicGradient(-Math.PI / 2, 0, 0)
  const clear = transparentOf(color)
  for (const [at, alpha] of stops) {
    gradient.addColorStop(at, alpha > 0 ? color : clear)
  }
  cx.fillStyle = gradient
  const reach = size.width + size.height
  cx.fillRect(-reach, -reach, reach * 2, reach * 2)
  cx.restore()
}

const GLOW_STOPS = [
  [0, 0],
  [0.1, 1],
  [0.24, 0],
  [0.68, 0],
  [0.8, 1],
  [1, 0],
] as const

const HI_STOPS = [
  [0, 0],
  [0.42, 0],
  [0.52, 1],
  [0.62, 0],
  [1, 0],
] as const

export function AgentRing(props: { readonly testID?: string }) {
  const sweepA = createAnimatedValue(0)
  const sweepB = createAnimatedValue(0)
  const ring = { current: null as Path2D | null, width: 0, height: 0 }

  effect(() => {
    if (reduceMotion()) {
      sweepA.set(0)
      sweepB.set(0)
      return
    }
    const a = Animated.loop(Animated.timing(sweepA, { toValue: TURN, duration: SWEEP_A_MS, easing: Easing.linear }))
    const b = Animated.loop(Animated.timing(sweepB, { toValue: -TURN, duration: SWEEP_B_MS, easing: Easing.linear }))
    void a.start()
    void b.start()
    return () => {
      a.stop()
      b.stop()
      sweepA.set(0)
      sweepB.set(0)
    }
  })

  return (
    <Canvas
      testID={props.testID ?? 'browser-agent-ring'}
      style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, pointerEvents: 'none' }}
      draw={(cx, size) => {
        cx.clearRect(0, 0, size.width, size.height)
        if (size.width <= AGENT_RING_WIDTH * 2 || size.height <= AGENT_RING_WIDTH * 2) return
        if (ring.current === null || ring.width !== size.width || ring.height !== size.height) {
          ring.current = ringPath(size)
          ring.width = size.width
          ring.height = size.height
        }
        const path = ring.current
        const line = token('primary')
        cx.fillStyle = line
        cx.fill(path, 'evenodd')
        if (reduceMotion()) return
        cx.save()
        cx.clip(path, 'evenodd')
        paintConic(cx, sweepB, token('agent-ring-glow'), GLOW_STOPS, size)
        paintConic(cx, sweepA, token('agent-ring-hi'), HI_STOPS, size)
        cx.restore()
      }}
    />
  )
}
