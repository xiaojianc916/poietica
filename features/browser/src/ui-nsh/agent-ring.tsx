import { color } from '@poietica/design-system/nsh'
import { Canvas, type CanvasPaint, colorScheme, effect, reduceMotion, signal } from 'nsh'

export const AGENT_RING_WIDTH = 3
const RING_RADIUS = 6
const SWEEP_A_MS = 2400
const SWEEP_B_MS = 5600
const TURN = Math.PI * 2
const FRAME_MS = 16

interface RingColors {
  readonly line: string
  readonly glow: string
  readonly hi: string
}

export function agentRingColors(): RingColors {
  const primary = color('primary')
  const background = color('background')
  const foreground = color('foreground')
  if (colorScheme() === 'dark') {
    return {
      line: primary,
      glow: `color-mix(in oklab, ${foreground} 26%, ${primary})`,
      hi: `color-mix(in oklab, ${foreground} 68%, ${primary})`,
    }
  }
  return {
    line: primary,
    glow: `color-mix(in oklab, ${background} 34%, ${primary})`,
    hi: `color-mix(in oklab, ${background} 72%, ${primary})`,
  }
}

export function AgentRing(props: { readonly testID?: string }) {
  const colors = () => agentRingColors()
  const sweepA = signal(0)
  const sweepB = signal(0)

  effect(() => {
    if (reduceMotion()) {
      sweepA.set(0)
      sweepB.set(0)
      return
    }
    const started = Date.now()
    const timer = setInterval(() => {
      const elapsed = Date.now() - started
      sweepA.set(((elapsed % SWEEP_A_MS) / SWEEP_A_MS) * TURN)
      sweepB.set(-((elapsed % SWEEP_B_MS) / SWEEP_B_MS) * TURN)
    }, FRAME_MS)
    return () => clearInterval(timer)
  })

  return (
    <Canvas
      testID={props.testID ?? 'browser-agent-ring'}
      style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, pointerEvents: 'none' }}
      draw={(cx, size) => {
        cx.clearRect(0, 0, size.width, size.height)
        if (size.width <= AGENT_RING_WIDTH * 2 || size.height <= AGENT_RING_WIDTH * 2) return
        const inset = AGENT_RING_WIDTH / 2
        const radius = Math.max(0, RING_RADIUS - inset)
        const width = size.width - AGENT_RING_WIDTH
        const height = size.height - AGENT_RING_WIDTH
        const stroke = (paint: CanvasPaint): void => {
          cx.strokeStyle = paint
          cx.lineWidth = AGENT_RING_WIDTH
          cx.lineJoin = 'round'
          cx.beginPath()
          cx.roundRect(inset, inset, width, height, radius)
          cx.stroke()
        }
        const palette = colors()
        stroke(palette.line)
        const startB = sweepB() - Math.PI / 2
        const glow = cx.createConicGradient(startB, size.width / 2, size.height / 2)
        glow.addColorStop(0, palette.line)
        glow.addColorStop(0.1, palette.glow)
        glow.addColorStop(0.24, palette.line)
        glow.addColorStop(0.68, palette.line)
        glow.addColorStop(0.8, palette.glow)
        glow.addColorStop(1, palette.line)
        stroke(glow)
        const startA = sweepA() - Math.PI / 2
        const hi = cx.createConicGradient(startA, size.width / 2, size.height / 2)
        hi.addColorStop(0, palette.line)
        hi.addColorStop(0.42, palette.line)
        hi.addColorStop(0.52, palette.hi)
        hi.addColorStop(0.62, palette.line)
        hi.addColorStop(1, palette.line)
        stroke(hi)
      }}
    />
  )
}
