import { describe, expect, test } from 'bun:test'
import { imageInfoOf } from '../image-meta'

function png(width: number, height: number): Uint8Array {
  const bytes = Buffer.alloc(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12, 'ascii')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

function jpeg(width: number, height: number, orientation?: number): Uint8Array {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])]
  if (orientation !== undefined) {
    const tiff = Buffer.alloc(26)
    tiff.write('II', 0, 'ascii')
    tiff.writeUInt16LE(42, 2)
    tiff.writeUInt32LE(8, 4)
    tiff.writeUInt16LE(1, 8)
    tiff.writeUInt16LE(0x0112, 10)
    tiff.writeUInt16LE(3, 12)
    tiff.writeUInt32LE(1, 14)
    tiff.writeUInt16LE(orientation, 18)
    tiff.writeUInt32LE(0, 22)
    const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
    const app1 = Buffer.alloc(4)
    app1[0] = 0xff
    app1[1] = 0xe1
    app1.writeUInt16BE(payload.length + 2, 2)
    parts.push(app1, payload)
  }
  const sof = Buffer.alloc(11)
  sof[0] = 0xff
  sof[1] = 0xc0
  sof.writeUInt16BE(17, 2)
  sof[4] = 8
  sof.writeUInt16BE(height, 5)
  sof.writeUInt16BE(width, 7)
  parts.push(sof)
  return Buffer.concat(parts)
}

function gif(width: number, height: number): Uint8Array {
  const bytes = Buffer.alloc(10)
  bytes.write('GIF89a', 0, 'ascii')
  bytes.writeUInt16LE(width, 6)
  bytes.writeUInt16LE(height, 8)
  return bytes
}

function webp(width: number, height: number): Uint8Array {
  const bytes = Buffer.alloc(30)
  bytes.write('RIFF', 0, 'ascii')
  bytes.write('WEBP', 8, 'ascii')
  bytes.write('VP8X', 12, 'ascii')
  const w = width - 1
  const h = height - 1
  bytes[24] = w & 0xff
  bytes[25] = (w >> 8) & 0xff
  bytes[26] = (w >> 16) & 0xff
  bytes[27] = h & 0xff
  bytes[28] = (h >> 8) & 0xff
  bytes[29] = (h >> 16) & 0xff
  return bytes
}

function heic(): Uint8Array {
  const bytes = Buffer.alloc(20)
  bytes.writeUInt32BE(20, 0)
  bytes.write('ftyp', 4, 'ascii')
  bytes.write('heic', 8, 'ascii')
  bytes.write('mif1', 16, 'ascii')
  return bytes
}

describe('图片内容嗅探', () => {
  test('识别常见位图格式与实际宽高', () => {
    expect(imageInfoOf(png(16, 8))).toEqual({ mime: 'image/png', width: 16, height: 8 })
    expect(imageInfoOf(jpeg(48, 32))).toEqual({ mime: 'image/jpeg', width: 48, height: 32 })
    expect(imageInfoOf(gif(12, 10))).toEqual({ mime: 'image/gif', width: 12, height: 10 })
    expect(imageInfoOf(webp(320, 200))).toEqual({ mime: 'image/webp', width: 320, height: 200 })
    expect(imageInfoOf(heic())).toEqual({ mime: 'image/heic' })
  })

  test('JPEG 的 EXIF 旋转方向 5–8 交换宽高', () => {
    expect(imageInfoOf(jpeg(40, 20, 6))).toEqual({ mime: 'image/jpeg', width: 20, height: 40 })
    expect(imageInfoOf(jpeg(40, 20, 1))).toEqual({ mime: 'image/jpeg', width: 40, height: 20 })
  })

  test('SVG 按根元素识别并读取 viewBox 或数值宽高', () => {
    const viewBox = new TextEncoder().encode('<?xml version="1.0"?><svg viewBox="0 0 120 80"></svg>')
    expect(imageInfoOf(viewBox)).toEqual({ mime: 'image/svg+xml', width: 120, height: 80 })
    const sized = new TextEncoder().encode('<svg width="64" height="32"></svg>')
    expect(imageInfoOf(sized)).toEqual({ mime: 'image/svg+xml', width: 64, height: 32 })
  })

  test('非图片字节与只有前缀的假文件返回 null', () => {
    expect(imageInfoOf(new TextEncoder().encode('plain text'))).toBeNull()
    expect(imageInfoOf(new Uint8Array([0x89, 0x50]))).toBeNull()
    expect(imageInfoOf(new Uint8Array())).toBeNull()
  })
})
