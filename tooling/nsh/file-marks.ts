import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const SRC_DIR = path.join(ROOT, 'packages/design-system/src/mark/file-marks')
const OUT_FILE = path.join(ROOT, 'packages/design-system/src/nsh/file-marks.generated.ts')
const TMP = path.join(ROOT, '.artifacts/file-marks')
const PORT = (() => {
  const index = Bun.argv.indexOf('--port')
  return index === -1 ? 9333 : Number(Bun.argv[index + 1])
})()

const VARIANTS = [
  ['', 16],
  ['@1.5x', 24],
  ['@2x', 32],
] as const

const ids = readdirSync(SRC_DIR)
  .filter((name) => name.endsWith('.svg'))
  .map((name) => name.slice(0, -'.svg'.length))
  .sort()

if (ids.length === 0) throw new Error(`no svg in ${SRC_DIR}`)
console.log(`file marks: ${ids.length}`)

mkdirSync(TMP, { recursive: true })

const records = ids.map((id) => ({ id, svg: readFileSync(path.join(SRC_DIR, `${id}.svg`), 'utf8') }))
const urls = new Map<string, string>()

const BATCH = 40
for (let start = 0; start < records.length; start += BATCH) {
  const batch = records.slice(start, start + BATCH)
  const evalFile = path.join(TMP, `batch-${String(start)}.js`)
  const evalOut = path.join(TMP, `batch-${String(start)}.json`)
  writeFileSync(
    evalFile,
    `(async () => {
  const marks = ${JSON.stringify(batch)}
  const variants = ${JSON.stringify(VARIANTS)}
  const out = {}
  for (const mark of marks) {
    out[mark.id] = {}
    for (const [suffix, size] of variants) {
      const image = new Image()
      await new Promise((resolve, reject) => {
        image.onload = resolve
        image.onerror = reject
        image.src = 'data:image/svg+xml,' + encodeURIComponent(mark.svg)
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
    throw new Error(`render batch ${String(start)} failed`)
  }

  const rendered = JSON.parse(readFileSync(evalOut, 'utf8')) as Record<string, Record<string, string>>
  for (const [id, variants] of Object.entries(rendered)) {
    for (const [suffix] of VARIANTS) {
      const url = variants[suffix]
      if (url === undefined) throw new Error(`${id}${suffix} missing`)
      urls.set(`${id}${suffix}`, url)
    }
  }
  console.log(`rendered ${String(Math.min(start + BATCH, records.length))}/${String(records.length)}`)
}

const entries = ids
  .map((id) => {
    const base = urls.get(id)
    const x15 = urls.get(`${id}@1.5x`)
    const x2 = urls.get(`${id}@2x`)
    if (base === undefined || x15 === undefined || x2 === undefined) throw new Error(`${id}: missing variant`)
    return `  ${JSON.stringify(id)}: { base: '${base}', x15: '${x15}', x2: '${x2}' },`
  })
  .join('\n')

writeFileSync(
  OUT_FILE,
  `// 由 tooling/nsh/file-marks.ts 生成；不要手改。
//
// Material Icon Theme 的字形（MIT，见 packages/design-system/src/mark/file-marks/LICENSE），
// 按 1x / 1.5x / 2x 三档内嵌为 data URI：nsh 只打包应用目录内的文件，跨包资产只能这样带。

export const FILE_MARKS = {
${entries}
} as const

export type FileMarkName = keyof typeof FILE_MARKS
export interface FileMarkVariants {
  readonly base: string
  readonly x15: string
  readonly x2: string
}
`,
)
console.log(`wrote ${OUT_FILE}`)
