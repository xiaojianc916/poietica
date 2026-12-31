import { describe, expect, test } from 'bun:test'
import { RAIL_PITCH_PX, railScrollTop, railViewportHeight } from '../minimap-geometry'

describe('轮次导轨起始位置', () => {
  test('短导轨与两端不越界', () => {
    expect(railScrollTop(0, 5)).toBe(0)
    expect(railScrollTop(4, 5)).toBe(0)
    expect(railScrollTop(0, 120)).toBe(0)
    expect(railScrollTop(119, 120)).toBe(120 * RAIL_PITCH_PX - railViewportHeight(120))
  })

  test('中段当前轮居中', () => {
    expect(railScrollTop(60, 120)).toBe(60 * RAIL_PITCH_PX + RAIL_PITCH_PX / 2 - railViewportHeight(120) / 2)
  })
})
