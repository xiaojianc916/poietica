/*
 * 轮次轨道几何（逐字搬自 `features/conversation/src/ui/timeline/minimap/conversation-minimap-geometry.ts`）：
 * 步距 12、可见 12 轮、高斯衰减半宽 24、影响范围 72。
 */

export const RAIL_PITCH_PX = 12
export const RAIL_VISIBLE_TURNS = 12
const FALLOFF_PX = RAIL_PITCH_PX * 2
export const RAIL_REACH_PX = FALLOFF_PX * 3

/** 第 index 格的中线，在轨道自身坐标里。 */
export function railCentre(index: number): number {
  return index * RAIL_PITCH_PX + RAIL_PITCH_PX / 2
}

export function railWeight(distance: number): number {
  const ratio = distance / FALLOFF_PX
  return Math.exp(-(ratio * ratio))
}

/** 落点邻域的闭区间；to < from 表示空。 */
export function railWindow(anchor: number, count: number): { readonly from: number; readonly to: number } {
  const half = RAIL_PITCH_PX / 2
  return {
    from: Math.max(0, Math.ceil((anchor - RAIL_REACH_PX - half) / RAIL_PITCH_PX)),
    to: Math.min(count - 1, Math.floor((anchor + RAIL_REACH_PX - half) / RAIL_PITCH_PX)),
  }
}
