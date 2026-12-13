/*
 * 像素门禁：对比两张 PNG，输出统计与差异热图。
 *
 *   bun run tooling/pixel/diff.ts --base a.png --actual b.png --out diff.png [--json report.json]
 *     [--crop x,y,w,h] [--threshold 8]
 *
 * 差异按通道最大绝对差判定；阈值以内视为抗锯齿差异。几何差（位移）会表现为成片差异，
 * 统计里的 bbox 与 ratio 先于截图给人看。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { type Bitmap, crop as cropBitmap, decodePng, encodePng } from './png'

interface Args {
  base: string
  actual: string
  out: string
  json?: string
  crop?: [number, number, number, number]
  threshold: number
}

function parseArgs(argv: readonly string[]): Args {
  const value = (name: string): string => {
    const index = argv.indexOf(`--${name}`)
    const next = index === -1 ? undefined : argv[index + 1]
    if (next === undefined) throw new Error(`missing --${name}`)
    return next
  }
  const optional = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`)
    return index === -1 ? undefined : argv[index + 1]
  }
  const cropValue = optional('crop')
  return {
    base: value('base'),
    actual: value('actual'),
    out: value('out'),
    json: optional('json'),
    crop: cropValue ? (cropValue.split(',').map(Number) as [number, number, number, number]) : undefined,
    threshold: Number(optional('threshold') ?? '8'),
  }
}

const args = parseArgs(Bun.argv.slice(2))
let base: Bitmap = decodePng(readFileSync(args.base))
let actual: Bitmap = decodePng(readFileSync(args.actual))

if (args.crop) {
  const [x, y, width, height] = args.crop
  base = cropBitmap(base, x, y, width, height)
  actual = cropBitmap(actual, x, y, width, height)
}

if (base.width !== actual.width || base.height !== actual.height) {
  throw new Error(`size mismatch: ${base.width}x${base.height} vs ${actual.width}x${actual.height}`)
}

const heat = new Uint8Array(base.data.length)
let different = 0
let maxDelta = 0
let sumDelta = 0
let minX = base.width
let minY = base.height
let maxX = -1
let maxY = -1

for (let i = 0; i < base.width * base.height; i += 1) {
  const offset = i * 4
  const dr = Math.abs((base.data[offset] ?? 0) - (actual.data[offset] ?? 0))
  const dg = Math.abs((base.data[offset + 1] ?? 0) - (actual.data[offset + 1] ?? 0))
  const db = Math.abs((base.data[offset + 2] ?? 0) - (actual.data[offset + 2] ?? 0))
  const da = Math.abs((base.data[offset + 3] ?? 0) - (actual.data[offset + 3] ?? 0))
  const delta = Math.max(dr, dg, db, da)
  sumDelta += delta
  if (delta > maxDelta) maxDelta = delta

  if (delta > args.threshold) {
    different += 1
    const x = i % base.width
    const y = Math.floor(i / base.width)
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    heat[offset] = 255
    heat[offset + 1] = 0
    heat[offset + 2] = 0
    heat[offset + 3] = 255
  } else {
    const gray = Math.round(
      ((base.data[offset] ?? 0) * 0.3 + (base.data[offset + 1] ?? 0) * 0.59 + (base.data[offset + 2] ?? 0) * 0.11) *
        0.35 +
        160,
    )
    heat[offset] = gray
    heat[offset + 1] = gray
    heat[offset + 2] = gray
    heat[offset + 3] = 255
  }
}

const total = base.width * base.height
const report = {
  width: base.width,
  height: base.height,
  totalPixels: total,
  differentPixels: different,
  ratio: different / total,
  meanDelta: sumDelta / total,
  maxDelta,
  bbox: maxX >= 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
  threshold: args.threshold,
}

writeFileSync(args.out, encodePng({ width: base.width, height: base.height, data: heat }))
if (args.json) writeFileSync(args.json, `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify(report, null, 2))
