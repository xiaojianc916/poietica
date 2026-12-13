/*
 * Lucide 图标资产生成（biome.json 认知复杂度例外：源码解析与批处理是线性流程）：从现有 UI 的 lucide-react 导入清单出发，用 Chromium 按 DPR 栅格化成 PNG。
 *
 *   bun run tooling/nsh/icons.ts [--port 9333]
 *
 * 产物：packages/design-system/src/nsh/icons/index.ts（名称 → 三档 data URI）。
 *
 * 为什么不用 SVG 直绘：nsh 的 resvg 在 16pt/DPR 1.5 下边缘明显发虚；Chromium 预栅格化与现有
 * Electron 的覆盖完全一致，M0 已在 chrome 图标上验证（0 像素差）。生成物入库，运行期不依赖 Electron。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const OUT_DIR = path.join(ROOT, 'packages/design-system/src/nsh/icons')
const TMP = path.join(ROOT, '.artifacts/icons')
const PORT = (() => {
  const index = Bun.argv.indexOf('--port')
  return index === -1 ? 9333 : Number(Bun.argv[index + 1])
})()

const SCAN = ['packages/*/src/**/*.{ts,tsx}', 'features/*/src/**/*.{ts,tsx}']
const SKIP = /(^|\/)(__tests__|\.tsbuild|node_modules)\//

function iconNames(): string[] {
  const names = new Set<string>()
  for (const pattern of SCAN) {
    for (const file of new Bun.Glob(pattern).scanSync({ cwd: ROOT, onlyFiles: true })) {
      if (SKIP.test(file)) continue
      const text = readFileSync(path.join(ROOT, file), 'utf8')
      /* 两种写法都收：`import { X } from 'lucide-react'` 与 `export { X as Y } from 'lucide-react'`
       * （语义图标表用的是后者 —— 只认 import 会漏掉那整张表里的字形）。 */
      const fromLucide = text.matchAll(/(?:import|export)\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]lucide-react['"]/g)
      for (const match of fromLucide) {
        for (const part of match[1]!.split(',')) {
          const cleaned = part.trim().replace(/^type\s+/, '')
          if (cleaned === '' || cleaned === 'LucideIcon') continue
          const name = cleaned.split(/\s+as\s+/)[0]!.trim()
          if (/^[A-Z]/.test(name)) names.add(name)
        }
      }
    }
  }
  return [...names].sort()
}

function lucideDir(): string {
  const base = path.join(ROOT, 'node_modules/.bun')
  for (const entry of readdirSync(base)) {
    if (!entry.startsWith('lucide-react@1.84.0+')) continue
    const dir = path.join(base, entry, 'node_modules/lucide-react/dist/esm/icons')
    if (existsSync(dir)) return dir
  }
  throw new Error('lucide-react@1.84.0 未安装（bun install）')
}

function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .replace(/([A-Za-z])(\d)/g, '$1-$2')
    .replace(/(\d)([A-Za-z])/g, '$1-$2')
    .toLowerCase()
}

function balanced(text: string, start: number): string {
  const open = text.indexOf('[', start)
  if (open === -1) throw new Error('node array not found')
  let depth = 0
  let quote: string | null = null
  for (let i = open; i < text.length; i += 1) {
    const char = text[i]
    if (quote !== null) {
      if (char === '\\') i += 1
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '[') depth += 1
    else if (char === ']') {
      depth -= 1
      if (depth === 0) return text.slice(open, i + 1)
    }
  }
  throw new Error('unbalanced node array')
}

type Node = [string, Record<string, string>]

function iconNodes(dir: string, name: string): Node[] {
  let file = path.join(dir, `${kebab(name)}.mjs`)
  for (let hop = 0; hop < 6; hop += 1) {
    if (!existsSync(file)) throw new Error(`icon source not found: ${name} (${file})`)
    const text = readFileSync(file, 'utf8')
    const alias = /export\s*\{\s*default\s*\}\s*from\s*['"]\.\/([^'"]+)\.mjs['"]/.exec(text)
    if (alias) {
      file = path.join(dir, `${alias[1]}.mjs`)
      continue
    }
    const at = text.indexOf('node:')
    if (at === -1) throw new Error(`node missing in ${name}`)
    const array = balanced(text, at)
    try {
      /* 源码里的对象键不带引号，按 JS 字面量求值（只读本机 node_modules 的 lucide 源码）。 */
      return new Function(`return (${array})`)() as Node[]
    } catch (error) {
      throw new Error(`${name}: ${String(error)}\n${array.slice(0, 400)}`)
    }
  }
  throw new Error(`alias chain too deep: ${name}`)
}

function svgBody(nodes: readonly Node[]): string {
  return nodes
    .map(([tag, attrs]) => {
      const attributes = Object.entries(attrs)
        .map(([key, value]) => `${key}="${String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`)
        .join(' ')
      return `<${tag} ${attributes}/>`
    })
    .join('')
}

const names = iconNames()
const dir = lucideDir()
const records = names.map((name) => ({ name, body: svgBody(iconNodes(dir, name)) }))
console.log(`icons: ${names.length}`)

mkdirSync(OUT_DIR, { recursive: true })
mkdirSync(TMP, { recursive: true })

const VARIANTS = [
  ['', 16],
  ['@1.5x', 24],
  ['@2x', 32],
] as const

const urls = new Map<string, string>()
const BATCH = 40
for (let start = 0; start < records.length; start += BATCH) {
  const batch = records.slice(start, start + BATCH)
  const evalFile = path.join(TMP, `batch-${start}.js`)
  const evalOut = path.join(TMP, `batch-${start}.json`)
  writeFileSync(
    evalFile,
    `(async () => {
  const icons = ${JSON.stringify(batch)}
  const variants = ${JSON.stringify(VARIANTS)}
  const out = {}
  for (const icon of icons) {
    out[icon.name] = {}
    for (const [suffix, size] of variants) {
      const svg = \`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">\${icon.body}</svg>\`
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
      out[icon.name][suffix] = canvas.toDataURL('image/png')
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
    throw new Error(`render batch ${start} failed`)
  }

  const rendered = JSON.parse(readFileSync(evalOut, 'utf8')) as Record<string, Record<string, string>>
  for (const [name, variants] of Object.entries(rendered)) {
    for (const [suffix] of VARIANTS) {
      const url = variants[suffix]
      if (url === undefined) throw new Error(`${name}${suffix} missing`)
      urls.set(`${name}${suffix}`, url)
    }
  }
  console.log(`rendered ${Math.min(start + BATCH, records.length)}/${records.length}`)
}

const entries = names
  .map((name) => {
    const base = urls.get(name)
    const x15 = urls.get(`${name}@1.5x`)
    const x2 = urls.get(`${name}@2x`)
    if (base === undefined || x15 === undefined || x2 === undefined) throw new Error(`${name}: missing variant`)
    return `  ${name}: { base: '${base}', x15: '${x15}', x2: '${x2}' },`
  })
  .join('\n')
writeFileSync(
  path.join(OUT_DIR, 'index.ts'),
  `// 由 tooling/nsh/icons.ts 生成；不要手改。
//
// 资产内嵌为 data URI：nsh 只打包应用目录内的文件，图标又要给 design-system 共用，
// 所以不落 PNG，按 1x / 1.5x / 2x 三档各存一份，由 Icon 按 pixelRatio 选。

export const ICONS = {
${entries}
} as const

export type IconName = keyof typeof ICONS
export interface IconVariants {
  readonly base: string
  readonly x15: string
  readonly x2: string
}
`,
)
console.log(`wrote ${OUT_DIR}/index.ts`)
