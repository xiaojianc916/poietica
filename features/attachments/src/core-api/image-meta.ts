export interface ImageInfo {
  readonly mime: string
  readonly width?: number
  readonly height?: number
}

export const IMAGE_HEADER_BYTES = 256 * 1024

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const SVG_PROLOG_STEPS = 64
const SVG_TEXT_BYTES = 64 * 1024

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = ''
  const end = Math.min(bytes.length, start + length)
  for (let at = start; at < end; at += 1) out += String.fromCharCode(bytes[at] ?? 0)
  return out
}

function u16be(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0)
}

function u16le(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8)
}

function u32be(bytes: Uint8Array, at: number): number {
  return (
    ((bytes[at] ?? 0) * 0x1000000 +
      ((bytes[at + 1] ?? 0) << 16) +
      ((bytes[at + 2] ?? 0) << 8) +
      (bytes[at + 3] ?? 0)) >>>
    0
  )
}

function u32le(bytes: Uint8Array, at: number): number {
  return (
    ((bytes[at] ?? 0) +
      ((bytes[at + 1] ?? 0) << 8) +
      ((bytes[at + 2] ?? 0) << 16) +
      (bytes[at + 3] ?? 0) * 0x1000000) >>>
    0
  )
}

function i32le(bytes: Uint8Array, at: number): number {
  return u32le(bytes, at) | 0
}

function pngInfo(bytes: Uint8Array): ImageInfo | null {
  if (bytes.length < PNG_MAGIC.length) return null
  for (let at = 0; at < PNG_MAGIC.length; at += 1) {
    if (bytes[at] !== PNG_MAGIC[at]) return null
  }
  if (bytes.length < 24 || ascii(bytes, 12, 4) !== 'IHDR') return { mime: 'image/png' }
  const width = u32be(bytes, 16)
  const height = u32be(bytes, 20)
  return width > 0 && height > 0 ? { mime: 'image/png', width, height } : { mime: 'image/png' }
}

function jpegExifOrientation(bytes: Uint8Array, start: number, end: number): number | undefined {
  if (end - start < 14 || ascii(bytes, start, 6) !== 'Exif\0\0') return undefined
  const tiff = start + 6
  const order = ascii(bytes, tiff, 2)
  const little = order === 'II'
  if (!little && order !== 'MM') return undefined
  const read16 = (at: number): number => (little ? u16le(bytes, at) : u16be(bytes, at))
  const read32 = (at: number): number => (little ? u32le(bytes, at) : u32be(bytes, at))
  if (read16(tiff + 2) !== 42) return undefined
  const ifd = tiff + read32(tiff + 4)
  if (ifd + 2 > end) return undefined
  const count = read16(ifd)
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12
    if (entry + 12 > end) break
    if (read16(entry) !== 0x0112) continue
    const value = read16(entry + 8)
    return value >= 1 && value <= 8 ? value : undefined
  }
  return undefined
}

function isJpegStandalone(marker: number): boolean {
  return marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)
}

function isJpegSof(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
}

function nextJpegMarker(
  bytes: Uint8Array,
  from: number,
): { readonly markerAt: number; readonly marker: number } | null {
  let at = from
  while (at + 1 < bytes.length) {
    if (bytes[at] === 0xff) {
      let markerAt = at + 1
      while (markerAt < bytes.length && bytes[markerAt] === 0xff) markerAt += 1
      if (markerAt < bytes.length) return { markerAt, marker: bytes[markerAt] ?? 0 }
    }
    at += 1
  }
  return null
}

function jpegFrameSize(
  bytes: Uint8Array,
  markerAt: number,
): { readonly width: number; readonly height: number } | null {
  if (markerAt + 8 > bytes.length) return null
  const height = u16be(bytes, markerAt + 4)
  const width = u16be(bytes, markerAt + 6)
  return width > 0 && height > 0 ? { width, height } : null
}

function jpegFrameInfo(
  size: { readonly width: number; readonly height: number },
  orientation: number | undefined,
): ImageInfo {
  const rotated = orientation !== undefined && orientation >= 5
  return rotated
    ? { mime: 'image/jpeg', width: size.height, height: size.width }
    : { mime: 'image/jpeg', width: size.width, height: size.height }
}

interface JpegSegment {
  readonly marker: number
  readonly markerAt: number
  readonly length: number
}

function jpegSegmentAt(bytes: Uint8Array, from: number): JpegSegment | null {
  const found = nextJpegMarker(bytes, from)
  if (found === null) return null
  const { markerAt, marker } = found
  if (isJpegStandalone(marker)) return { marker, markerAt, length: 0 }
  if (marker === 0xd9 || marker === 0xda || markerAt + 2 >= bytes.length) return null
  const length = u16be(bytes, markerAt + 1)
  return length < 2 ? null : { marker, markerAt, length }
}

function jpegInfo(bytes: Uint8Array): ImageInfo | null {
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null
  let orientation: number | undefined
  let at = 2
  for (;;) {
    const segment = jpegSegmentAt(bytes, at)
    if (segment === null) return { mime: 'image/jpeg' }
    if (segment.length === 0) {
      at = segment.markerAt + 1
      continue
    }
    const end = Math.min(bytes.length, segment.markerAt + 1 + segment.length)
    if (segment.marker === 0xe1) orientation ??= jpegExifOrientation(bytes, segment.markerAt + 3, end)
    if (isJpegSof(segment.marker)) {
      const size = jpegFrameSize(bytes, segment.markerAt)
      return size === null ? { mime: 'image/jpeg' } : jpegFrameInfo(size, orientation)
    }
    at = end
  }
}

function gifInfo(bytes: Uint8Array): ImageInfo | null {
  const signature = ascii(bytes, 0, 6)
  if (signature !== 'GIF87a' && signature !== 'GIF89a') return null
  if (bytes.length < 10) return { mime: 'image/gif' }
  const width = u16le(bytes, 6)
  const height = u16le(bytes, 8)
  return width > 0 && height > 0 ? { mime: 'image/gif', width, height } : { mime: 'image/gif' }
}

function webpInfo(bytes: Uint8Array): ImageInfo | null {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null
  const chunk = ascii(bytes, 12, 4)
  if (chunk === 'VP8X' && bytes.length >= 30) {
    const width = (bytes[24] ?? 0) + ((bytes[25] ?? 0) << 8) + ((bytes[26] ?? 0) << 16) + 1
    const height = (bytes[27] ?? 0) + ((bytes[28] ?? 0) << 8) + ((bytes[29] ?? 0) << 16) + 1
    return { mime: 'image/webp', width, height }
  }
  if (chunk === 'VP8L' && bytes.length >= 25) {
    const bits = u32le(bytes, 21)
    return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (chunk === 'VP8 ' && bytes.length >= 30) {
    return { mime: 'image/webp', width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff }
  }
  return { mime: 'image/webp' }
}

function bmpInfo(bytes: Uint8Array): ImageInfo | null {
  if (bytes.length < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null
  const width = i32le(bytes, 18)
  const height = Math.abs(i32le(bytes, 22))
  return width > 0 && height > 0 ? { mime: 'image/bmp', width, height } : { mime: 'image/bmp' }
}

function heifInfo(bytes: Uint8Array): ImageInfo | null {
  if (bytes.length < 12 || ascii(bytes, 4, 4) !== 'ftyp') return null
  const boxSize = u32be(bytes, 0)
  const boxEnd = boxSize === 0 ? bytes.length : Math.min(bytes.length, boxSize)
  const brands: string[] = []
  for (let at = 8; at + 4 <= boxEnd; at += at === 8 ? 8 : 4) brands.push(ascii(bytes, at, 4))
  if (brands.some((brand) => ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(brand))) {
    return { mime: 'image/heic' }
  }
  if (brands.some((brand) => brand === 'avif' || brand === 'avis')) return { mime: 'image/avif' }
  return null
}

function skipSvgProlog(text: string): string {
  if (text.startsWith('<?')) {
    const end = text.indexOf('?>', 2)
    return end < 0 ? '' : text.slice(end + 2)
  }
  if (text.startsWith('<!--')) {
    const end = text.indexOf('-->', 4)
    return end < 0 ? '' : text.slice(end + 3)
  }
  if (text.slice(0, 9).toLowerCase() === '<!doctype') {
    const end = text.indexOf('>', 9)
    return end < 0 ? '' : text.slice(end + 1)
  }
  return text
}

function svgLength(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined
  const match = /^\s*([0-9]+(?:\.[0-9]+)?)\s*(?:px)?\s*$/i.exec(raw)
  if (match === null) return undefined
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 ? Math.round(value) : undefined
}

function svgSizeOf(tag: string): { readonly width?: number; readonly height?: number } {
  const viewBox = /viewBox\s*=\s*["']([^"']+)["']/i.exec(tag)
  if (viewBox !== null) {
    const parts = (viewBox[1] ?? '')
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    const width = parts[2]
    const height = parts[3]
    if (width !== undefined && height !== undefined && Number.isFinite(width) && Number.isFinite(height)) {
      if (width > 0 && height > 0) return { width: Math.round(width), height: Math.round(height) }
    }
  }
  const width = svgLength(/width\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1])
  const height = svgLength(/height\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1])
  return width !== undefined && height !== undefined ? { width, height } : {}
}

function svgInfo(bytes: Uint8Array): ImageInfo | null {
  const text = new TextDecoder()
    .decode(bytes.subarray(0, SVG_TEXT_BYTES))
    .replace(/^\uFEFF/, '')
    .trimStart()
  let rest = text
  let tag: string | null = null
  for (let step = 0; step < SVG_PROLOG_STEPS; step += 1) {
    const next = skipSvgProlog(rest)
    if (next === rest) {
      if (/^<svg[\s/>]/i.test(rest)) {
        const end = rest.indexOf('>')
        tag = end < 0 ? rest : rest.slice(0, end + 1)
      }
      break
    }
    if (next === '') break
    rest = next.trimStart()
  }
  if (tag === null) return null
  return { mime: 'image/svg+xml', ...svgSizeOf(tag) }
}

export function imageInfoOf(bytes: Uint8Array): ImageInfo | null {
  return (
    pngInfo(bytes) ??
    jpegInfo(bytes) ??
    gifInfo(bytes) ??
    webpInfo(bytes) ??
    bmpInfo(bytes) ??
    heifInfo(bytes) ??
    svgInfo(bytes)
  )
}
