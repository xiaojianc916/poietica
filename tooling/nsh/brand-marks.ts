import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const GLYPHS = path.join(ROOT, 'packages/design-system/src/mark/local-glyphs.tsx')
const OUT_FILE = path.join(ROOT, 'packages/design-system/src/nsh/brand-marks.generated.ts')
const TMP = path.join(ROOT, '.artifacts/brand-marks')
const PORT = (() => {
  const index = Bun.argv.indexOf('--port')
  return index === -1 ? 9333 : Number(Bun.argv[index + 1])
})()

const VARIANTS = [
  ['', 16],
  ['@1.5x', 24],
  ['@2x', 32],
] as const

const MARKS = [{ id: 'github', exportName: 'GithubMark', viewBox: '0 0 16 16' }] as const

const source = readFileSync(GLYPHS, 'utf8')

function pathOf(exportName: string): string {
  const start = source.indexOf(`export function ${exportName}`)
  if (start === -1) throw new Error(`${exportName} not found in ${GLYPHS}`)
  const next = source.indexOf('export function', start + 1)
  const body = source.slice(start, next === -1 ? source.length : next)
  const d = /<path\s+d="([^"]+)"/.exec(body)
  if (d === null) throw new Error(`${exportName}: no <path d="…"> in its body`)
  return d[1]!
}

const records = MARKS.map((mark) => ({
  id: mark.id,
  viewBox: mark.viewBox,
  d: pathOf(mark.exportName),
}))

mkdirSync(TMP, { recursive: true })

const evalFile = path.join(TMP, 'render.js')
const evalOut = path.join(TMP, 'render.json')
writeFileSync(
  evalFile,
  `(async () => {
  const marks = ${JSON.stringify(records)}
  const variants = ${JSON.stringify(VARIANTS)}
  const out = {}
  for (const mark of marks) {
    out[mark.id] = {}
    for (const [suffix, size] of variants) {
      /* 实心填充：商标标记没有描边概念，与 local-glyphs 的 BrandMark 同一条（fill=currentColor）。 */
      const svg = \`<svg xmlns="http://www.w3.org/2000/svg" viewBox="\${mark.viewBox}" fill="#ffffff"><path d="\${mark.d}"/></svg>\`
      const image = new Image()
      await new Promise((resolve, reject) => {
        image.onload = resolve
        image.onerror = reject
        image.src = 'data:image/svg+xml,' + encodeURIComponent(svg)
      })
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const context = canvas.getContext('2d')
      context.clearRect(0, 0, size, size)
      context.drawImage(image, 0, 0, size, size)
      out[mark.id][suffix] = canvas.toDataURL('image/png')
    }
  }
  return JSON.stringify(out)
})()`,
)

const result = Bun.spawnSync(
  [
    process.execPath,
    'run',
    'tooling/pixel/cdp-capture.ts',
    '--port',
    String(PORT),
    '--out',
    path.join(TMP, '_ignore.png'),
    '--width',
    '200',
    '--height',
    '200',
    '--dpr',
    '1',
    '--skipShot',
    '--evalFile',
    evalFile,
    '--evalOut',
    evalOut,
  ],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
)
if (result.exitCode !== 0) {
  console.error(result.stderr.toString())
  throw new Error('render failed (headless Chrome on the CDP port?)')
}
if (!existsSync(evalOut)) throw new Error(`no output at ${evalOut}`)

const rendered = JSON.parse(readFileSync(evalOut, 'utf8')) as Record<string, Record<string, string>>

const entries = MARKS.map((mark) => {
  const variants = rendered[mark.id]
  if (variants === undefined) throw new Error(`${mark.id}: missing`)
  const base = variants['']
  const x15 = variants['@1.5x']
  const x2 = variants['@2x']
  if (base === undefined || x15 === undefined || x2 === undefined) throw new Error(`${mark.id}: missing variant`)
  return `  ${mark.id}: { base: '${base}', x15: '${x15}', x2: '${x2}' },`
}).join('\n')

writeFileSync(
  OUT_FILE,
  `// 由 tooling/nsh/brand-marks.ts 生成；不要手改。
//
// 商标标记（实心、不可重绘）：形状的唯一产地是 mark/local-glyphs.tsx，这里只存栅格化结果。
// 与 icons 同三档，由 BrandMark 按 pixelRatio 选。

export const BRAND_MARKS = {
${entries}
} as const

export type BrandMarkName = keyof typeof BRAND_MARKS
`,
)
console.log(`wrote ${OUT_FILE}`)
