import { describe, expect, test } from 'bun:test'
import { clampZoom, zoomFactor, zoomPercent, zoomScript } from '../zoom'

/* 浏览器缩放档位：-3…5、1.2^level 百分比、根元素 zoom 脚本与原始值恢复。 */

describe('缩放档位', () => {
  test('百分比与档位按 1.2^level 计算；越界/NaN 夹住', () => {
    expect(zoomPercent(0)).toBe(100)
    expect(zoomPercent(1)).toBe(120)
    expect(zoomPercent(-1)).toBe(83)
    expect(zoomPercent(5)).toBe(249)
    expect(zoomPercent(-3)).toBe(58)
    expect(clampZoom(99)).toBe(5)
    expect(clampZoom(-99)).toBe(-3)
    expect(clampZoom(Number.NaN)).toBe(0)
    expect(zoomFactor(2)).toBeCloseTo(1.44, 5)
  })
})

describe('页面 zoom 脚本', () => {
  test('档位 0 恢复根元素原 zoom，非 0 写入带 important 的 CSS zoom 并缓存原值', () => {
    const reset = zoomScript(0)
    expect(reset).toContain('__poieticaZoomOriginal')
    expect(reset).toContain("root.style.removeProperty('zoom')")
    expect(reset).toContain("root.style.setProperty('zoom', original.value, original.priority)")
    expect(reset).toContain('return true;')
    const zoomed = zoomScript(2)
    expect(zoomed).toContain("root.style.setProperty('zoom', '1.44', 'important')")
  })
})
