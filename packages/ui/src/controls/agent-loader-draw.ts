import type { CanvasRenderingContext2D, CanvasSize } from 'nsh'
import { AGENT_LOADER_CANVAS, type AgentLoaderState, agentLoaderDots } from './agent-loader-orb'

const TAU = Math.PI * 2
const MIN_ALPHA = 0.02

export function drawAgentLoader(
  cx: CanvasRenderingContext2D,
  canvasSize: CanvasSize,
  state: AgentLoaderState,
  time: number,
  ink: string,
): void {
  const side = Math.min(canvasSize.width, canvasSize.height)
  if (side <= 0) return
  cx.clearRect(0, 0, canvasSize.width, canvasSize.height)
  cx.save()
  cx.translate((canvasSize.width - side) / 2, (canvasSize.height - side) / 2)
  cx.scale(side / AGENT_LOADER_CANVAS, side / AGENT_LOADER_CANVAS)
  cx.fillStyle = ink
  const dots = agentLoaderDots(state, time).sort((left, right) => left.z - right.z)
  for (const dot of dots) {
    if (dot.alpha < MIN_ALPHA) continue
    cx.globalAlpha = dot.alpha
    cx.beginPath()
    cx.arc(dot.x, dot.y, dot.radius, 0, TAU)
    cx.fill()
  }
  cx.restore()
}
