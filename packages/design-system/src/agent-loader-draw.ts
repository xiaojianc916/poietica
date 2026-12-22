import type { CanvasRenderingContext2D, CanvasSize } from 'nsh'
import type { AgentLoaderMark, AgentLoaderView } from './agent-loader-moon'

const TAU = Math.PI * 2
const VIEW = 64
const RING_RADIUS = 24
const GUIDE_WIDTH = 2.8
const GUIDE_TONE = 0.16
const FILL_RADIUS = RING_RADIUS + GUIDE_WIDTH / 2
const MARK_WIDTH = 4.8
const TICK_STROKES: readonly (readonly [Point, Point])[] = [
  [
    [17, 33],
    [27, 43],
  ],
  [
    [27, 43],
    [47, 22],
  ],
]
const CROSS_STROKES = [
  [
    [21, 21],
    [43, 43],
  ],
  [
    [43, 21],
    [21, 43],
  ],
] as const

type Point = readonly [number, number]

function mixColor(ink: string, surface: string, fraction: number): string | null {
  if (fraction <= 0) return null
  if (fraction >= 1) return ink
  return `color-mix(in srgb, ${ink} ${(fraction * 100).toFixed(2)}%, ${surface})`
}

function strokeSegment(
  cx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  progress: number,
  offsetX: number,
  offsetY: number,
): void {
  if (progress <= 0) return
  const x = from[0] + (to[0] - from[0]) * progress + offsetX
  const y = from[1] + (to[1] - from[1]) * progress + offsetY
  cx.beginPath()
  cx.moveTo(from[0] + offsetX, from[1] + offsetY)
  cx.lineTo(x, y)
  cx.stroke()
}

function drawTick(cx: CanvasRenderingContext2D, progress: number, offsetX: number, offsetY: number): void {
  if (progress <= 0) return
  const lengths = TICK_STROKES.map(([from, to]) => Math.hypot(to[0] - from[0], to[1] - from[1]))
  const total = lengths.reduce((sum, length) => sum + length, 0)
  cx.beginPath()
  const start = TICK_STROKES[0]?.[0]
  if (start === undefined) return
  cx.moveTo(start[0] + offsetX, start[1] + offsetY)
  let remaining = progress * total
  for (let index = 0; index < TICK_STROKES.length; index += 1) {
    const stroke = TICK_STROKES[index]
    const length = lengths[index] ?? 0
    if (stroke === undefined || length <= 0) continue
    const [from, to] = stroke
    if (remaining >= length) {
      cx.lineTo(to[0] + offsetX, to[1] + offsetY)
      remaining -= length
      continue
    }
    const t = remaining / length
    cx.lineTo(from[0] + (to[0] - from[0]) * t + offsetX, from[1] + (to[1] - from[1]) * t + offsetY)
    break
  }
  cx.stroke()
}

function drawCross(cx: CanvasRenderingContext2D, progress: number, offsetX: number, offsetY: number): void {
  const first = Math.min(1, progress * 2)
  const second = Math.min(1, Math.max(0, progress * 2 - 1))
  const stroke = CROSS_STROKES[0]
  const other = CROSS_STROKES[1]
  strokeSegment(cx, stroke[0], stroke[1], first, offsetX, offsetY)
  strokeSegment(cx, other[0], other[1], second, offsetX, offsetY)
}

function drawMark(
  cx: CanvasRenderingContext2D,
  kind: Exclude<AgentLoaderMark, null>,
  progress: number,
  color: string,
  shakeX: number,
): void {
  cx.save()
  cx.strokeStyle = color
  cx.lineWidth = MARK_WIDTH
  cx.lineCap = 'round'
  cx.lineJoin = 'round'
  const offsetX = shakeX - VIEW / 2
  const offsetY = -VIEW / 2
  if (kind === 'tick') drawTick(cx, progress, offsetX, offsetY)
  else drawCross(cx, progress, offsetX, offsetY)
  cx.restore()
}

function drawMoonFill(
  cx: CanvasRenderingContext2D,
  radius: number,
  litFraction: number,
  side: number,
  rotation: number,
): void {
  if (litFraction <= 0.0005) return
  cx.save()
  cx.rotate(rotation)
  if (side < 0) cx.scale(-1, 1)
  if (litFraction >= 0.9995) {
    cx.beginPath()
    cx.arc(0, 0, radius, 0, TAU)
    cx.fill()
    cx.restore()
    return
  }
  if (Math.abs(litFraction - 0.5) < 0.0005) {
    cx.beginPath()
    cx.arc(0, 0, radius, -Math.PI / 2, Math.PI / 2, false)
    cx.closePath()
    cx.fill()
    cx.restore()
    return
  }
  const rx = radius * Math.abs(1 - 2 * litFraction)
  cx.beginPath()
  cx.arc(0, 0, radius, -Math.PI / 2, Math.PI / 2, false)
  if (litFraction < 0.5) cx.ellipse(0, 0, rx, radius, 0, Math.PI / 2, -Math.PI / 2, true)
  else cx.ellipse(0, 0, rx, radius, 0, Math.PI / 2, Math.PI * 1.5, false)
  cx.closePath()
  cx.fill()
  cx.restore()
}

function drawMoon(cx: CanvasRenderingContext2D, view: AgentLoaderView, ink: string, surface: string): void {
  if (view.loaderOpacity > 0) {
    const ring = mixColor(ink, surface, GUIDE_TONE * view.guideStrength * view.loaderOpacity)
    if (ring !== null) {
      cx.strokeStyle = ring
      cx.lineWidth = GUIDE_WIDTH
      cx.beginPath()
      cx.arc(0, 0, RING_RADIUS, 0, TAU)
      cx.stroke()
    }
    const fill = mixColor(ink, surface, view.loaderOpacity)
    if (fill !== null) {
      cx.fillStyle = fill
      const litFraction = (1 - Math.cos(view.phaseAngle)) / 2
      const side = Math.sin(view.phaseAngle) >= 0 ? 1 : -1
      drawMoonFill(cx, FILL_RADIUS, litFraction, side, view.lightAngle)
    }
  }
  if (view.markKind !== null && view.markOpacity > 0) {
    const color = mixColor(ink, surface, view.markOpacity)
    if (color !== null) drawMark(cx, view.markKind, view.markProgress, color, view.shakeX)
  }
}

export function drawAgentLoader(
  cx: CanvasRenderingContext2D,
  canvasSize: CanvasSize,
  view: AgentLoaderView,
  ink: string,
  surface: string,
): void {
  const side = Math.min(canvasSize.width, canvasSize.height)
  if (side <= 0) return
  const scale = side / VIEW
  cx.clearRect(0, 0, canvasSize.width, canvasSize.height)
  cx.save()
  cx.translate(canvasSize.width / 2, canvasSize.height / 2)
  cx.scale(scale, scale)
  drawMoon(cx, view, ink, surface)
  cx.restore()
}
