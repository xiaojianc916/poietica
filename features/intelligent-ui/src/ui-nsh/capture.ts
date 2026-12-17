export interface CaptureRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface CaptureArea {
  readonly rect: CaptureRect
  readonly clipped: boolean
}

function validContent(content: { readonly width: number; readonly height: number }): boolean {
  return Number.isFinite(content.width) && Number.isFinite(content.height) && content.width > 0 && content.height > 0
}

export function captureAreaOf(
  rect: CaptureRect,
  scale: number,
  content: { readonly width: number; readonly height: number },
): CaptureArea | null {
  if (!validContent(content)) return null
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height)
  ) {
    return null
  }
  const ratio = Number.isFinite(scale) && scale > 0 ? scale : 1
  const clipped =
    rect.x < 0 || rect.y < 0 || rect.x + rect.width > content.width || rect.y + rect.height > content.height
  const leftPoint = Math.max(0, Math.min(content.width, rect.x))
  const topPoint = Math.max(0, Math.min(content.height, rect.y))
  const rightPoint = Math.max(leftPoint, Math.min(content.width, rect.x + rect.width))
  const bottomPoint = Math.max(topPoint, Math.min(content.height, rect.y + rect.height))
  const left = Math.floor(leftPoint * ratio)
  const top = Math.floor(topPoint * ratio)
  const right = Math.ceil(rightPoint * ratio)
  const bottom = Math.ceil(bottomPoint * ratio)
  if (right - left < 1 || bottom - top < 1) return null
  return { rect: { x: left, y: top, width: right - left, height: bottom - top }, clipped }
}
