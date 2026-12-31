export const RAIL_PITCH_PX = 12
export const RAIL_VISIBLE_TURNS = 12
const FALLOFF_PX = RAIL_PITCH_PX * 2
export const RAIL_REACH_PX = FALLOFF_PX * 3

const RAIL_INSET_PX = 2
const RAIL_LEFT_PX = 6
const RAIL_REACH_OUTWARD_PX = 16
const RAIL_REACH_INWARD_PX = 28
const RAIL_GAIN_PX = 25
const RAIL_RUN_IN_PX = 3
const RAIL_LEN_PX = 9

export interface RailPoint {
  readonly x: number
  readonly y: number
}

export function railCentre(index: number): number {
  return index * RAIL_PITCH_PX + RAIL_PITCH_PX / 2
}

export function railWeight(distance: number): number {
  const ratio = distance / FALLOFF_PX
  return Math.exp(-(ratio * ratio))
}

export function railWindow(anchor: number, count: number): { readonly from: number; readonly to: number } {
  const half = RAIL_PITCH_PX / 2
  return {
    from: Math.max(0, Math.ceil((anchor - RAIL_REACH_PX - half) / RAIL_PITCH_PX)),
    to: Math.min(count - 1, Math.floor((anchor + RAIL_REACH_PX - half) / RAIL_PITCH_PX)),
  }
}

export function railWeightOf(index: number, anchor: number): number {
  const distance = railCentre(index) - anchor
  return Math.abs(distance) > RAIL_REACH_PX ? 0 : railWeight(distance)
}

export function railRunIn(pixelRatio: number): number {
  return RAIL_RUN_IN_PX / pixelRatio
}

export function railLen(pixelRatio: number): number {
  return RAIL_LEN_PX / pixelRatio
}

export function railWidth(pixelRatio: number): number {
  return railLen(pixelRatio) + RAIL_GAIN_PX
}

export function railBarScale(weight: number, pixelRatio: number): number {
  return (railLen(pixelRatio) + weight * RAIL_GAIN_PX) / railWidth(pixelRatio)
}

export function railViewportHeight(count: number): number {
  return Math.min(count * RAIL_PITCH_PX, RAIL_VISIBLE_TURNS * RAIL_PITCH_PX)
}

export function railScrollTop(index: number, count: number): number {
  const height = railViewportHeight(count)
  const max = Math.max(0, count * RAIL_PITCH_PX - height)
  return Math.min(max, Math.max(0, railCentre(index) - height / 2))
}

export function railTop(outerHeight: number, count: number): number {
  return Math.max(RAIL_INSET_PX, (outerHeight - railViewportHeight(count)) / 2)
}

function railBandTop(point: RailPoint, outerHeight: number, count: number, pixelRatio: number): number | null {
  if (count < 2) return null
  if (point.x < RAIL_LEFT_PX - RAIL_REACH_OUTWARD_PX) return null
  if (point.x > RAIL_LEFT_PX + railWidth(pixelRatio) + RAIL_REACH_INWARD_PX) return null
  const top = railTop(outerHeight, count)
  return point.y >= top && point.y <= top + railViewportHeight(count) ? top : null
}

export function railHoldsPointer(point: RailPoint, outerHeight: number, count: number, pixelRatio: number): boolean {
  return railBandTop(point, outerHeight, count, pixelRatio) !== null
}

export function railPointerAnchor(
  point: RailPoint,
  outerHeight: number,
  count: number,
  scrollY: number,
  pixelRatio: number,
): number | null {
  const top = railBandTop(point, outerHeight, count, pixelRatio)
  if (top === null) return null
  const anchor = point.y - top + scrollY
  const index = Math.floor(anchor / RAIL_PITCH_PX)
  if (index < 0 || index >= count) return null
  return anchor
}
