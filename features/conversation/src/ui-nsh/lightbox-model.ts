/*
 * 图片灯箱的纯模型：正文文档里的图片收集、灯箱几何、缩放与平移换算。
 * 口径照原版 yet-another-react-lightbox（Zoom + Counter 插件）：1 倍为适应窗口、
 * 最大放大到 4 倍源像素、滚轮/双击/按钮围绕指针对准缩放、偏移夹在图片溢出范围内。
 */

export interface LightboxImage {
  readonly src: string
  readonly alt?: string
  readonly caption?: string
}

export interface LightboxSize {
  readonly width: number
  readonly height: number
}

export interface LightboxOffsets {
  readonly x: number
  readonly y: number
}

export interface LightboxZoomState {
  readonly zoom: number
  readonly offsets: LightboxOffsets
}

export interface LightboxRequest {
  readonly images: readonly LightboxImage[]
  readonly index: number
}

export type OpenLightbox = (images: readonly LightboxImage[], index: number) => void

export const MAX_ZOOM_PIXEL_RATIO = 4
export const ZOOM_IN_MULTIPLIER = 2
export const WHEEL_ZOOM_DISTANCE_FACTOR = 100
export const WHEEL_ZOOM_CLAMP = 2
export const KEYBOARD_PAN_DISTANCE = 50
export const SLIDE_PADDING_RATIO = 0.08

const INITIAL_ZOOM: LightboxZoomState = { zoom: 1, offsets: { x: 0, y: 0 } }

function roundZoom(value: number): number {
  return Math.round(value * 100000) / 100000
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function imageOfNode(node: Record<string, unknown>): LightboxImage | null {
  const src = node.src
  if (typeof src !== 'string' || src === '') return null
  const alt = typeof node.alt === 'string' ? node.alt : undefined
  const caption = typeof node.title === 'string' ? node.title : undefined
  return {
    src,
    ...(alt === undefined ? {} : { alt }),
    ...(caption === undefined ? {} : { caption }),
  }
}

function collectInlineImages(raw: unknown, out: LightboxImage[]): void {
  if (!Array.isArray(raw)) return
  for (const item of raw) {
    const node = recordOf(item)
    if (node === null) continue
    if (node.type === 'image') {
      const image = imageOfNode(node)
      if (image !== null) out.push(image)
      continue
    }
    collectInlineImages(node.content, out)
  }
}

function collectListImages(raw: unknown, out: LightboxImage[]): void {
  if (!Array.isArray(raw)) return
  for (const item of raw) {
    const node = recordOf(item)
    if (node !== null) collectBlockImages(node.children, out)
  }
}

function collectTableImages(table: Record<string, unknown>, out: LightboxImage[]): void {
  if (Array.isArray(table.head)) {
    for (const cell of table.head) {
      const node = recordOf(cell)
      if (node !== null) collectInlineImages(node.content, out)
    }
  }
  if (!Array.isArray(table.rows)) return
  for (const row of table.rows) {
    if (!Array.isArray(row)) continue
    for (const cell of row) {
      const node = recordOf(cell)
      if (node !== null) collectInlineImages(node.content, out)
    }
  }
}

function collectBlockImage(raw: unknown, out: LightboxImage[]): void {
  const block = recordOf(raw)
  if (block === null) return
  if (block.type === 'paragraph' || block.type === 'heading') {
    collectInlineImages(block.content, out)
    return
  }
  if (block.type === 'blockquote' || block.type === 'details') {
    collectInlineImages(block.summary, out)
    collectBlockImages(block.children, out)
    return
  }
  if (block.type === 'list') {
    collectListImages(block.items, out)
    return
  }
  if (block.type === 'table') collectTableImages(block, out)
}

function collectBlockImages(raw: unknown, out: LightboxImage[]): void {
  if (!Array.isArray(raw)) return
  for (const item of raw) collectBlockImage(item, out)
}

function base64Prefix(data: string, maxBytes: number): Uint8Array | null {
  const needed = Math.ceil(maxBytes / 3) * 4
  const chunk = data.slice(0, Math.min(data.length, needed) - (Math.min(data.length, needed) % 4))
  if (chunk === '') return null
  try {
    const binary = atob(chunk)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

function byteAt(bytes: Uint8Array, at: number): number {
  return bytes[at] ?? 0
}

function pngSize(bytes: Uint8Array): LightboxSize | null {
  if (bytes.length < 24) return null
  if (
    byteAt(bytes, 0) !== 0x89 ||
    byteAt(bytes, 1) !== 0x50 ||
    byteAt(bytes, 2) !== 0x4e ||
    byteAt(bytes, 3) !== 0x47
  ) {
    return null
  }
  const width =
    byteAt(bytes, 16) * 0x1000000 + byteAt(bytes, 17) * 0x10000 + byteAt(bytes, 18) * 0x100 + byteAt(bytes, 19)
  const height =
    byteAt(bytes, 20) * 0x1000000 + byteAt(bytes, 21) * 0x10000 + byteAt(bytes, 22) * 0x100 + byteAt(bytes, 23)
  return width > 0 && height > 0 ? { width, height } : null
}

function gifSize(bytes: Uint8Array): LightboxSize | null {
  if (bytes.length < 10) return null
  if (byteAt(bytes, 0) !== 0x47 || byteAt(bytes, 1) !== 0x49 || byteAt(bytes, 2) !== 0x46) return null
  const width = byteAt(bytes, 6) + byteAt(bytes, 7) * 0x100
  const height = byteAt(bytes, 8) + byteAt(bytes, 9) * 0x100
  return width > 0 && height > 0 ? { width, height } : null
}

function jpegSof(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
}

function jpegStandalone(marker: number): boolean {
  return marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)
}

function jpegSofSize(bytes: Uint8Array, at: number): LightboxSize | null {
  const height = byteAt(bytes, at + 5) * 0x100 + byteAt(bytes, at + 6)
  const width = byteAt(bytes, at + 7) * 0x100 + byteAt(bytes, at + 8)
  return width > 0 && height > 0 ? { width, height } : null
}

function jpegSize(bytes: Uint8Array): LightboxSize | null {
  if (bytes.length < 4 || byteAt(bytes, 0) !== 0xff || byteAt(bytes, 1) !== 0xd8) return null
  let at = 2
  while (at + 9 < bytes.length) {
    if (byteAt(bytes, at) !== 0xff) {
      at += 1
      continue
    }
    const marker = byteAt(bytes, at + 1)
    if (jpegStandalone(marker)) {
      at += 2
      continue
    }
    if (marker === 0xda || marker === 0xd9) return null
    const length = byteAt(bytes, at + 2) * 0x100 + byteAt(bytes, at + 3)
    if (length < 2) return null
    if (jpegSof(marker)) return jpegSofSize(bytes, at)
    at += 2 + length
  }
  return null
}

/** 从 data:image 头读出图片像素尺寸（首次解码前的占位与无头测试用；拿不到交回 null，等 Image.onLoad）。 */
export function imageSizeFromSrc(src: string): LightboxSize | null {
  const match = /^data:image\/([a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(src)
  if (match === null) return null
  const type = (match[1] ?? '').toLowerCase()
  const data = match[2] ?? ''
  if (type === 'png') return pngSize(base64Prefix(data, 24) ?? new Uint8Array())
  if (type === 'gif') return gifSize(base64Prefix(data, 10) ?? new Uint8Array())
  if (type === 'jpeg' || type === 'jpg') return jpegSize(base64Prefix(data, 8192) ?? new Uint8Array())
  return null
}

/** 从 `TextView.parse` 的文档树按阅读顺序收集全部图片（含列表、引用、表格与脚注）。 */
export function imagesOfDocument(document: unknown): readonly LightboxImage[] {
  const out: LightboxImage[] = []
  const doc = recordOf(document)
  if (doc === null) return out
  collectBlockImages(doc.blocks, out)
  if (Array.isArray(doc.footnotes)) {
    for (const note of doc.footnotes) {
      const node = recordOf(note)
      if (node !== null) collectBlockImages(node.children, out)
    }
  }
  return out
}

/** 图片在窗口内的留白：原版 carousel.padding = 8%。 */
export function lightboxPadding(viewport: LightboxSize): number {
  return Math.min(viewport.width, viewport.height) * SLIDE_PADDING_RATIO
}

export function lightboxArea(viewport: LightboxSize): LightboxSize {
  const pad = lightboxPadding(viewport)
  return {
    width: Math.max(0, viewport.width - pad * 2),
    height: Math.max(0, viewport.height - pad * 2),
  }
}

/** 1 倍显示尺寸：等比缩进内容区，不放大到源尺寸以上（与原版 max-width/max-height 同口径）。 */
export function fitImageRect(natural: LightboxSize | null, area: LightboxSize): LightboxSize {
  if (natural === null || natural.width <= 0 || natural.height <= 0) return { width: 0, height: 0 }
  if (area.width <= 0 || area.height <= 0) return { width: 0, height: 0 }
  const scale = Math.min(1, area.width / natural.width, area.height / natural.height)
  return { width: natural.width * scale, height: natural.height * scale }
}

/** 最大缩放：源像素最多铺到 4 倍屏幕点（原版 maxZoomPixelRatio = 4）。 */
export function maxZoomOf(natural: LightboxSize | null, fitted: LightboxSize): number {
  if (natural === null || natural.width <= 0 || natural.height <= 0 || fitted.width <= 0 || fitted.height <= 0) {
    return 1
  }
  const ratio = Math.min(
    (natural.width * MAX_ZOOM_PIXEL_RATIO) / fitted.width,
    (natural.height * MAX_ZOOM_PIXEL_RATIO) / fitted.height,
  )
  return Math.max(roundZoom(ratio), 1)
}

export function clampSlideIndex(index: number, total: number): number {
  if (total <= 0) return 0
  return clamp(Math.trunc(index), 0, total - 1)
}

export function slideIndexAfter(index: number, total: number, delta: number): number {
  return clampSlideIndex(clampSlideIndex(index, total) + delta, total)
}

export function initialZoom(): LightboxZoomState {
  return INITIAL_ZOOM
}

export function clampZoomValue(zoom: number, maxZoom: number): number {
  return roundZoom(clamp(zoom, 1, Math.max(1, maxZoom)))
}

function nonZero(value: number): number {
  return value === 0 ? 0 : value
}

/** 偏移夹在「图片放大后的溢出不超过窗口」的范围；偏移存的是缩放前单位，视觉位移要乘 zoom。 */
export function clampOffsets(
  offsets: LightboxOffsets,
  zoom: number,
  image: LightboxSize,
  viewport: LightboxSize,
): LightboxOffsets {
  const maxX = Math.max((image.width * zoom - viewport.width) / 2 / zoom, 0)
  const maxY = Math.max((image.height * zoom - viewport.height) / 2 / zoom, 0)
  return {
    x: nonZero(clamp(offsets.x, -maxX, maxX)),
    y: nonZero(clamp(offsets.y, -maxY, maxY)),
  }
}

/** 以容器中心为原点的指针位置为准缩放：指针下的那一点保持不动（与原版 changeOffsets 公式一致）。 */
export function zoomAtPoint(
  state: LightboxZoomState,
  targetZoom: number,
  pointer: LightboxOffsets,
  image: LightboxSize,
  viewport: LightboxSize,
  maxZoom: number,
): LightboxZoomState {
  if (image.width <= 0 || image.height <= 0) return state
  const zoom = clampZoomValue(targetZoom, maxZoom)
  const scale = 1 / state.zoom - 1 / zoom
  const offsets = clampOffsets(
    { x: state.offsets.x - pointer.x * scale, y: state.offsets.y - pointer.y * scale },
    zoom,
    image,
    viewport,
  )
  return { zoom, offsets }
}

export function zoomIn(
  state: LightboxZoomState,
  image: LightboxSize,
  viewport: LightboxSize,
  maxZoom: number,
): LightboxZoomState {
  return zoomAtPoint(state, state.zoom * ZOOM_IN_MULTIPLIER, { x: 0, y: 0 }, image, viewport, maxZoom)
}

export function zoomOut(
  state: LightboxZoomState,
  image: LightboxSize,
  viewport: LightboxSize,
  maxZoom: number,
): LightboxZoomState {
  const target = Math.max(state.zoom / ZOOM_IN_MULTIPLIER, 1)
  return zoomAtPoint(state, target, { x: 0, y: 0 }, image, viewport, maxZoom)
}

/** 滚轮缩放：每 100 点滚动约 2 倍，单次不超过 2 倍（原版 scaleZoom 公式）。 */
export function wheelZoomFactor(delta: number, factor: number = WHEEL_ZOOM_DISTANCE_FACTOR): number {
  return Math.min(1 + Math.abs(delta / factor), WHEEL_ZOOM_CLAMP) ** Math.sign(delta)
}

export function wheelZoom(
  state: LightboxZoomState,
  deltaY: number,
  deltaMode: 'points' | 'lines',
  pointer: LightboxOffsets,
  image: LightboxSize,
  viewport: LightboxSize,
  maxZoom: number,
): LightboxZoomState {
  const delta = -deltaY * (deltaMode === 'lines' ? 33 : 1)
  if (delta === 0) return state
  return zoomAtPoint(state, state.zoom * wheelZoomFactor(delta), pointer, image, viewport, maxZoom)
}

/** 双击：放大一档；已到最大倍率时回到 1 倍（原版 doubleClickMaxStops 行为）。 */
export function doubleClickZoom(
  state: LightboxZoomState,
  pointer: LightboxOffsets,
  image: LightboxSize,
  viewport: LightboxSize,
  maxZoom: number,
): LightboxZoomState {
  if (state.zoom >= maxZoom - 0.00001) {
    return zoomAtPoint(state, 1, pointer, image, viewport, maxZoom)
  }
  const factor = Math.max(Math.sqrt(Math.max(maxZoom, 1)), 2)
  return zoomAtPoint(state, Math.min(state.zoom * factor, maxZoom), pointer, image, viewport, maxZoom)
}

/** 拖拽平移：视觉位移跟手，偏移按当前缩放折回缩放前单位。 */
export function panBy(
  state: LightboxZoomState,
  dx: number,
  dy: number,
  image: LightboxSize,
  viewport: LightboxSize,
): LightboxZoomState {
  const offsets = clampOffsets(
    { x: state.offsets.x + dx / state.zoom, y: state.offsets.y + dy / state.zoom },
    state.zoom,
    image,
    viewport,
  )
  return { zoom: state.zoom, offsets }
}

export function clampZoomState(
  state: LightboxZoomState,
  maxZoom: number,
  image: LightboxSize,
  viewport: LightboxSize,
): LightboxZoomState {
  const zoom = clampZoomValue(state.zoom, maxZoom)
  return { zoom, offsets: clampOffsets(state.offsets, zoom, image, viewport) }
}
