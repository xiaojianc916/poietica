export const RAIL_PITCH_PX = 12
export const RAIL_VISIBLE_TURNS = 12
const FALLOFF_PX = RAIL_PITCH_PX * 2
export const RAIL_REACH_PX = FALLOFF_PX * 3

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
