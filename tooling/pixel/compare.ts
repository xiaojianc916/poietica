/*
 * 局部对照图：把两张 PNG 的同一像素矩形并排放大（左基线、右实际），用于判断差异是位移还是 AA。
 *
 *   bun run tooling/pixel/compare.ts --base a.png --actual b.png --out c.png --rect x,y,w,h [--scale 3]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { crop, decodePng, encodePng } from './png'

function arg(name: string): string {
  const index = Bun.argv.indexOf(`--${name}`)
  const value = index === -1 ? undefined : Bun.argv[index + 1]
  if (value === undefined) throw new Error(`missing --${name}`)
  return value
}

const [x, y, width, height] = arg('rect').split(',').map(Number) as [number, number, number, number]
const scale = Number(Bun.argv.includes('--scale') ? arg('scale') : '3')
const base = crop(decodePng(readFileSync(arg('base'))), x, y, width, height)
const actual = crop(decodePng(readFileSync(arg('actual'))), x, y, width, height)

const gap = 4
const outWidth = (width * scale + gap) * 2
const outHeight = height * scale
const out = new Uint8Array(outWidth * outHeight * 4)
for (let row = 0; row < height * scale; row += 1) {
  for (let column = 0; column < width * scale; column += 1) {
    const sourceX = Math.floor(column / scale)
    const sourceY = Math.floor(row / scale)
    for (const [image, offset] of [
      [base, 0],
      [actual, width * scale + gap],
    ] as const) {
      const source = (sourceY * width + sourceX) * 4
      const target = (row * outWidth + offset + column) * 4
      out[target] = image.data[source] ?? 0
      out[target + 1] = image.data[source + 1] ?? 0
      out[target + 2] = image.data[source + 2] ?? 0
      out[target + 3] = 255
    }
  }
}

writeFileSync(arg('out'), encodePng({ width: outWidth, height: outHeight, data: out }))
