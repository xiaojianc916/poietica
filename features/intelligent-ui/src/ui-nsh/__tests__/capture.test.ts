import { describe, expect, test } from 'bun:test'
import { captureAreaOf } from '../capture'

describe('复制图片的矩形换算', () => {
  const content = { width: 1200, height: 800 }

  test('按像素比放大并向外取整', () => {
    expect(captureAreaOf({ x: 10.4, y: 20.6, width: 100.2, height: 50 }, 1, content)).toEqual({
      rect: { x: 10, y: 20, width: 101, height: 51 },
      clipped: false,
    })
    expect(captureAreaOf({ x: 100, y: 100, width: 200, height: 100 }, 1.25, content)).toEqual({
      rect: { x: 125, y: 125, width: 250, height: 125 },
      clipped: false,
    })
  })

  test('超出内容区的部分裁掉并记下截断', () => {
    expect(captureAreaOf({ x: -50, y: 700, width: 300, height: 400 }, 1, content)).toEqual({
      rect: { x: 0, y: 700, width: 250, height: 100 },
      clipped: true,
    })
    expect(captureAreaOf({ x: 1100, y: 10, width: 200, height: 100 }, 2, content)).toEqual({
      rect: { x: 2200, y: 20, width: 200, height: 200 },
      clipped: true,
    })
  })

  test('内容区无效、整块在窗口外、矩形无效都交回 null', () => {
    const rect = { x: 10, y: 10, width: 100, height: 50 }
    expect(captureAreaOf(rect, 1, { width: 0, height: 800 })).toBeNull()
    expect(captureAreaOf(rect, 1, { width: 1200, height: 0 })).toBeNull()
    expect(captureAreaOf(rect, 1, { width: Number.NaN, height: 800 })).toBeNull()
    expect(captureAreaOf(rect, 1, { width: 1200, height: Number.POSITIVE_INFINITY })).toBeNull()
    expect(captureAreaOf({ x: 0, y: 900, width: 100, height: 100 }, 1, content)).toBeNull()
    expect(captureAreaOf({ x: 0, y: -200, width: 100, height: 100 }, 1, content)).toBeNull()
    expect(captureAreaOf({ x: 0, y: 0, width: 0, height: 10 }, 1, content)).toBeNull()
    expect(captureAreaOf({ x: Number.NaN, y: 0, width: 10, height: 10 }, 1, content)).toBeNull()
  })

  test('像素比无效时按 1 算', () => {
    expect(captureAreaOf({ x: 1, y: 2, width: 3, height: 4 }, Number.NaN, content)).toEqual({
      rect: { x: 1, y: 2, width: 3, height: 4 },
      clipped: false,
    })
  })
})
