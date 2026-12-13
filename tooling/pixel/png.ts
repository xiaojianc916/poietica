/*
 * 最小 PNG 读写（只服务像素门禁）。biome.json 的精确路径例外：PNG 分块/滤波分支集中在一处，拆开只会增加调用链。
 *
 * 只支持 8 位、非隔行的灰度/RGB/RGBA——Chromium 与 nsh 的截图都在这个范围内。
 * 不引第三方依赖：解码用 node:zlib，编码同时供差异热图输出。
 */
import { deflateSync, inflateSync } from 'node:zlib'

export interface Bitmap {
  readonly width: number
  readonly height: number
  /** RGBA，每像素 4 字节。 */
  readonly data: Uint8Array
}

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)

export function decodePng(bytes: Uint8Array): Bitmap {
  for (let i = 0; i < SIGNATURE.length; i += 1) {
    if (bytes[i] !== SIGNATURE[i]) throw new Error('not a PNG')
  }

  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idat: Uint8Array[] = []

  while (offset < bytes.length) {
    const length = readUint32(bytes, offset)
    const type = new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8))
    const body = bytes.subarray(offset + 8, offset + 8 + length)
    offset += 12 + length

    if (type === 'IHDR') {
      width = readUint32(body, 0)
      height = readUint32(body, 4)
      bitDepth = body[8] ?? 0
      colorType = body[9] ?? 0
      interlace = body[12] ?? 0
    } else if (type === 'IDAT') {
      idat.push(body)
    } else if (type === 'IEND') {
      break
    }
  }

  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`)
  if (interlace !== 0) throw new Error('interlaced PNG is not supported')
  if (colorType !== 0 && colorType !== 2 && colorType !== 6) throw new Error(`unsupported PNG color type ${colorType}`)

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 1
  const raw = inflateSync(concat(idat))
  const stride = width * channels
  const pixels = new Uint8Array(height * stride)
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)] ?? 0
    const source = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    unfilter(filter, source, pixels, y * stride, stride, channels)
  }

  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    const source = i * channels
    const target = i * 4
    if (channels === 4) {
      rgba[target] = pixels[source] ?? 0
      rgba[target + 1] = pixels[source + 1] ?? 0
      rgba[target + 2] = pixels[source + 2] ?? 0
      rgba[target + 3] = pixels[source + 3] ?? 0
    } else if (channels === 3) {
      rgba[target] = pixels[source] ?? 0
      rgba[target + 1] = pixels[source + 1] ?? 0
      rgba[target + 2] = pixels[source + 2] ?? 0
      rgba[target + 3] = 255
    } else {
      const gray = pixels[source] ?? 0
      rgba[target] = gray
      rgba[target + 1] = gray
      rgba[target + 2] = gray
      rgba[target + 3] = 255
    }
  }

  return { width, height, data: rgba }
}

export function encodePng(bitmap: Bitmap): Uint8Array {
  const stride = bitmap.width * 4
  const raw = new Uint8Array(bitmap.height * (stride + 1))
  for (let y = 0; y < bitmap.height; y += 1) {
    raw[y * (stride + 1)] = 0
    raw.set(bitmap.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  }

  const ihdr = new Uint8Array(13)
  writeUint32(ihdr, 0, bitmap.width)
  writeUint32(ihdr, 4, bitmap.height)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  return concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array(0)),
  ])
}

export function crop(bitmap: Bitmap, x: number, y: number, width: number, height: number): Bitmap {
  const data = new Uint8Array(width * height * 4)
  for (let row = 0; row < height; row += 1) {
    const source = ((y + row) * bitmap.width + x) * 4
    data.set(bitmap.data.subarray(source, source + width * 4), row * width * 4)
  }
  return { width, height, data }
}

function unfilter(
  filter: number,
  source: Uint8Array,
  target: Uint8Array,
  targetOffset: number,
  stride: number,
  bpp: number,
): void {
  const previous = targetOffset - stride
  for (let i = 0; i < stride; i += 1) {
    const raw = source[i] ?? 0
    const left = i >= bpp ? (target[targetOffset + i - bpp] ?? 0) : 0
    const up = previous >= 0 ? (target[previous + i] ?? 0) : 0
    const upLeft = previous >= 0 && i >= bpp ? (target[previous + i - bpp] ?? 0) : 0
    let value: number
    switch (filter) {
      case 0:
        value = raw
        break
      case 1:
        value = raw + left
        break
      case 2:
        value = raw + up
        break
      case 3:
        value = raw + ((left + up) >> 1)
        break
      case 4:
        value = raw + paeth(left, up, upLeft)
        break
      default:
        throw new Error(`unsupported PNG filter ${filter}`)
    }
    target[targetOffset + i] = value & 0xff
  }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const name = new TextEncoder().encode(type)
  const result = new Uint8Array(12 + body.length)
  writeUint32(result, 0, body.length)
  result.set(name, 4)
  result.set(body, 8)
  writeUint32(result, 8 + body.length, crc32(result.subarray(4, 8 + body.length)))
  return result
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  )
}

function writeUint32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff
  bytes[offset + 1] = (value >>> 16) & 0xff
  bytes[offset + 2] = (value >>> 8) & 0xff
  bytes[offset + 3] = value & 0xff
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
