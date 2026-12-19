import { describe, expect, test } from 'bun:test'
import {
  clampOffsets,
  clampSlideIndex,
  clampZoomState,
  doubleClickZoom,
  fitImageRect,
  imagesOfDocument,
  lightboxArea,
  lightboxPadding,
  maxZoomOf,
  panBy,
  slideIndexAfter,
  wheelZoom,
  zoomAtPoint,
  zoomIn,
  zoomOut,
} from '../lightbox-model'

const VIEWPORT = { width: 1000, height: 800 }
const TALL = { width: 1000, height: 600 }
const IMAGE = { width: 800, height: 400 }

describe('文档图片收集', () => {
  test('按阅读顺序收集段落、链接、引用、列表、表格、折叠块与脚注里的图片', () => {
    const doc = {
      blocks: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '开头' },
            { type: 'image', src: 'a.png', alt: '甲' },
          ],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'link',
              url: 'https://example.com',
              content: [{ type: 'strong', content: [{ type: 'image', src: 'b.png', title: '乙标题' }] }],
            },
          ],
        },
        {
          type: 'blockquote',
          children: [{ type: 'paragraph', content: [{ type: 'image', src: 'c.png' }] }],
        },
        {
          type: 'list',
          items: [
            { children: [{ type: 'heading', level: 2, content: [{ type: 'image', src: 'd.png' }] }] },
            { children: [{ type: 'paragraph', content: [{ type: 'image', src: 'e.png' }] }] },
          ],
        },
        {
          type: 'table',
          head: [{ content: [{ type: 'image', src: 'f.png' }] }],
          rows: [[{ content: [{ type: 'image', src: 'g.png' }] }]],
        },
        {
          type: 'details',
          summary: [{ type: 'image', src: 'h.png' }],
          children: [{ type: 'paragraph', content: [{ type: 'image', src: 'i.png' }] }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'image', src: '' },
            { type: 'text', text: '无图' },
          ],
        },
      ],
      footnotes: [
        { label: '1', index: 1, children: [{ type: 'paragraph', content: [{ type: 'image', src: 'j.png' }] }] },
      ],
    }
    expect(imagesOfDocument(doc)).toEqual([
      { src: 'a.png', alt: '甲' },
      { src: 'b.png', caption: '乙标题' },
      { src: 'c.png' },
      { src: 'd.png' },
      { src: 'e.png' },
      { src: 'f.png' },
      { src: 'g.png' },
      { src: 'h.png' },
      { src: 'i.png' },
      { src: 'j.png' },
    ])
  })

  test('空文档与坏形状交回空列表', () => {
    expect(imagesOfDocument(null)).toEqual([])
    expect(imagesOfDocument({})).toEqual([])
    expect(imagesOfDocument({ blocks: [null, 1, { type: 'paragraph', content: 'x' }] })).toEqual([])
  })
})

describe('灯箱几何与倍率', () => {
  test('留白 8% 与 1 倍适应尺寸不放大到源尺寸以上', () => {
    expect(lightboxPadding({ width: 1000, height: 500 })).toBe(80)
    expect(lightboxArea({ width: 1000, height: 500 })).toEqual({ width: 840, height: 340 })
    expect(fitImageRect({ width: 16, height: 16 }, { width: 800, height: 600 })).toEqual({
      width: 16,
      height: 16,
    })
    expect(fitImageRect({ width: 4000, height: 2000 }, { width: 800, height: 600 })).toEqual({
      width: 800,
      height: 400,
    })
    expect(fitImageRect({ width: 1000, height: 4000 }, { width: 800, height: 600 })).toEqual({
      width: 150,
      height: 600,
    })
    expect(fitImageRect(null, { width: 800, height: 600 })).toEqual({ width: 0, height: 0 })
  })

  test('最大倍率最多铺到 4 倍源像素', () => {
    expect(maxZoomOf({ width: 16, height: 16 }, { width: 16, height: 16 })).toBe(4)
    expect(maxZoomOf({ width: 4000, height: 2000 }, { width: 800, height: 400 })).toBe(20)
    expect(maxZoomOf({ width: 100, height: 100 }, { width: 400, height: 400 })).toBe(1)
    expect(maxZoomOf(null, { width: 10, height: 10 })).toBe(1)
  })

  test('翻页在端点停住', () => {
    expect(clampSlideIndex(2, 3)).toBe(2)
    expect(clampSlideIndex(-1, 3)).toBe(0)
    expect(clampSlideIndex(5, 0)).toBe(0)
    expect(slideIndexAfter(0, 3, -1)).toBe(0)
    expect(slideIndexAfter(0, 3, 1)).toBe(1)
    expect(slideIndexAfter(2, 3, 1)).toBe(2)
  })
})

describe('缩放与平移', () => {
  test('按钮缩放按 2 倍步进并在 1 与最大倍率处收住', () => {
    let state = { zoom: 1, offsets: { x: 0, y: 0 } }
    state = zoomIn(state, IMAGE, VIEWPORT, 4)
    expect(state.zoom).toBe(2)
    state = zoomIn(state, IMAGE, VIEWPORT, 4)
    expect(state.zoom).toBe(4)
    state = zoomIn(state, IMAGE, VIEWPORT, 4)
    expect(state.zoom).toBe(4)
    state = zoomOut(state, IMAGE, VIEWPORT, 4)
    expect(state.zoom).toBe(2)
    state = zoomOut(state, IMAGE, VIEWPORT, 4)
    expect(state.zoom).toBe(1)
    state = zoomOut(state, IMAGE, VIEWPORT, 4)
    expect(state.zoom).toBe(1)
  })

  test('围绕指针对准缩放并夹住偏移', () => {
    const start = { zoom: 1, offsets: { x: 0, y: 0 } }
    const zoomed = zoomAtPoint(start, 2, { x: 100, y: 50 }, IMAGE, TALL, 4)
    expect(zoomed).toEqual({ zoom: 2, offsets: { x: -50, y: -25 } })
    const out = zoomAtPoint({ zoom: 10, offsets: { x: 500, y: 500 } }, 1, { x: 0, y: 0 }, IMAGE, VIEWPORT, 4)
    expect(out).toEqual({ zoom: 1, offsets: { x: 0, y: 0 } })
    expect(clampOffsets({ x: 999, y: -999 }, 2, IMAGE, TALL)).toEqual({ x: 150, y: -50 })
  })

  test('滚轮每 100 点约 2 倍且单次封顶 2 倍', () => {
    const start = { zoom: 1, offsets: { x: 0, y: 0 } }
    expect(wheelZoom(start, -100, 'points', { x: 0, y: 0 }, IMAGE, VIEWPORT, 8).zoom).toBe(2)
    expect(wheelZoom(start, -1000, 'points', { x: 0, y: 0 }, IMAGE, VIEWPORT, 8).zoom).toBe(2)
    expect(
      wheelZoom({ zoom: 2, offsets: { x: 0, y: 0 } }, 100, 'points', { x: 0, y: 0 }, IMAGE, VIEWPORT, 8).zoom,
    ).toBe(1)
    expect(wheelZoom(start, 0, 'points', { x: 0, y: 0 }, IMAGE, VIEWPORT, 8).zoom).toBe(1)
  })

  test('双击逐档放大，到顶回 1 倍', () => {
    let state = { zoom: 1, offsets: { x: 0, y: 0 } }
    state = doubleClickZoom(state, { x: 0, y: 0 }, IMAGE, VIEWPORT, 4)
    expect(state.zoom).toBe(2)
    state = doubleClickZoom(state, { x: 0, y: 0 }, IMAGE, VIEWPORT, 4)
    expect(state.zoom).toBe(4)
    state = doubleClickZoom(state, { x: 0, y: 0 }, IMAGE, VIEWPORT, 4)
    expect(state.zoom).toBe(1)
    expect(state.offsets).toEqual({ x: 0, y: 0 })
  })

  test('拖拽平移跟手并按溢出范围夹住', () => {
    const start = { zoom: 2, offsets: { x: 0, y: 0 } }
    expect(panBy(start, 100, 20, IMAGE, TALL)).toEqual({ zoom: 2, offsets: { x: 50, y: 10 } })
    expect(panBy(start, 100000, 0, IMAGE, TALL).offsets.x).toBe(150)
    expect(panBy({ zoom: 1, offsets: { x: 0, y: 0 } }, 100, 100, IMAGE, VIEWPORT).offsets).toEqual({
      x: 0,
      y: 0,
    })
  })

  test('窗口变化时把倍率与偏移收进新范围', () => {
    const clamped = clampZoomState({ zoom: 4, offsets: { x: 999, y: 999 } }, 2, IMAGE, TALL)
    expect(clamped).toEqual({ zoom: 2, offsets: { x: 150, y: 50 } })
  })
})
