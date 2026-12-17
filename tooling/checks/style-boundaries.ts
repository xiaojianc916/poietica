import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const TOKENS_DIR = 'packages/design-system/src/tokens'
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.bun-cache',
  '.tsbuild',
  '.probe-home',
  'dist',
  'out',
  'release',
  'coverage',
  'docs',
  '.scratch',
  'script',
])

interface Exception {
  readonly rule: string
  readonly path: string
  readonly budget: number
  readonly note: string
}

const EXCEPTIONS: readonly Exception[] = [
  {
    rule: 'S11',
    path: 'packages/design-system/src/tokens/rows.css',
    budget: 1,
    note: '--ui-row-icon-center 由外壳运行时注入，不是令牌源里的静态定义',
  },
]

const S10_BUDGET = { size: 0, strokeWidth: 0 }

const cssFiles: string[] = []
const tsxFiles: string[] = []
for (const entry of new Bun.Glob('**/*.{css,tsx}').scanSync({ cwd: ROOT, onlyFiles: true })) {
  const rel = entry.replace(/\\/g, '/')
  if (rel.split('/').some((part: string) => SKIP_DIRS.has(part))) continue
  if (rel.endsWith('.css')) cssFiles.push(rel)
  else tsxFiles.push(rel)
}

const violations: string[] = []
const exceptionUse = new Map<string, number>()

function report(rule: string, file: string, line: number, text: string): void {
  const exempt = EXCEPTIONS.find((e) => e.rule === rule && (file === e.path || file.startsWith(`${e.path}/`)))
  if (exempt) {
    const key = `${rule}:${exempt.path}`
    exceptionUse.set(key, (exceptionUse.get(key) ?? 0) + 1)
    return
  }
  violations.push(`${rule} ${file}:${line + 1}: ${text.trim()}`)
}

function stripComment(line: string): string {
  const idx = line.indexOf('/*')
  return idx === -1 ? line : line.slice(0, idx)
}

const LITERAL_COLOR = /(#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|\boklch\()/
const MASK_PROPS = /^(?:-webkit-)?mask/

const ROOT_ONLY_BLOCK =
  /^:root[^\s{,]*(?::not\(\[[^\]]+\]\))?\s*\{|^:root[^\s{,]*(?::not\(\[[^\]]+\]\))?\s*,\s*:root[^\s{,]*(?::not\(\[[^\]]+\]\))?\s*\{/

for (const file of cssFiles) {
  const inTokens = file.startsWith(TOKENS_DIR)
  const lines = (await Bun.file(path.join(ROOT, file)).text()).split('\n')
  for (const [index, raw] of lines.entries()) {
    const line = stripComment(raw)
    if (!line.trim()) continue
    const isVarDecl = /^\s*--[a-zA-Z0-9-]+\s*:/.test(line)
    const isDecl = /^\s*[-a-zA-Z]+\s*:/.test(line)

    if (!inTokens && !isVarDecl && isDecl && LITERAL_COLOR.test(line) && !MASK_PROPS.test(line.trim())) {
      report('S1', file, index, line)
    }
    if (!inTokens && line.includes('var(--ui-palette-')) {
      report('S3', file, index, line)
    }
    if (
      line.includes('var(--color-') ||
      line.includes('var(--text-') ||
      line.includes('var(--font-') ||
      line.includes('var(--radius-') ||
      line.includes('var(--ease-')
    ) {
      report('S4', file, index, line)
    }
    const zMatch = /\bz-index:\s*(-?\d+)\s*;/.exec(line)
    const zValue = zMatch === null ? undefined : Number(zMatch[1])
    if (zValue !== undefined && (zValue < -1 || zValue > 4)) {
      report('S6', file, index, line)
    }
    if (!inTokens && ROOT_ONLY_BLOCK.test(line.trim())) {
      report('S7', file, index, line)
    }
    if (/var\(--(?:ui|cp)-[a-zA-Z0-9-]+\s*,/.test(line) && !isVarDecl) {
      report('S9', file, index, line)
    }
  }
}

let s10Size = 0
let s10Stroke = 0
for (const file of tsxFiles) {
  const text = await Bun.file(path.join(ROOT, file)).text()
  if (!text.includes("from 'lucide-react'")) continue
  for (const [index, raw] of text.split('\n').entries()) {
    const line = stripComment(raw)
    if (/\babsoluteStrokeWidth=\{/.test(line) || /\bstrokeWidth=\{/.test(line)) s10Stroke += 1
    if (/\bsize=\{/.test(line)) s10Size += 1
    if ((/\bwidth=\{/.test(line) || /\bheight=\{/.test(line)) && /<svg[\s>]/.test(line)) {
      violations.push(`S10 ${file}:${index + 1}: ${line.trim()}`)
    }
  }
}
if (s10Size > S10_BUDGET.size)
  violations.push(`S10 全仓 lucide size 属性 ${s10Size} 处，超出预算 ${S10_BUDGET.size}（Q53 裁决前不得新增）`)
if (s10Stroke > S10_BUDGET.strokeWidth)
  violations.push(
    `S10 全仓 lucide strokeWidth 属性 ${s10Stroke} 处，超出预算 ${S10_BUDGET.strokeWidth}（Q53 裁决前不得新增）`,
  )

interface TokenReference {
  readonly file: string
  readonly line: number
  readonly name: string
  readonly text: string
}

const TOKEN_DEFINITION = /['"]?--((?:ui|cp)-[a-zA-Z0-9-]+)['"]?\s*:/g
const TOKEN_REFERENCE = /var\(--((?:ui|cp)-[a-zA-Z0-9-]+)/g
const UI_SOURCE_PREFIXES = ['features/', 'packages/design-system/src/', 'packages/workbench/src/'] as const
const definedTokens = new Set<string>()
const tokenReferences: TokenReference[] = []

for (const file of [...cssFiles, ...tsxFiles]) {
  if (!UI_SOURCE_PREFIXES.some((prefix) => file.startsWith(prefix))) continue
  if (file.includes('__tests__')) continue
  const lines = (await Bun.file(path.join(ROOT, file)).text()).split('\n')
  for (const [index, raw] of lines.entries()) {
    if (/^\s*(\/\/|\*)/.test(raw)) continue
    const line = stripComment(raw)
    if (!line.trim()) continue
    for (const match of line.matchAll(TOKEN_DEFINITION)) definedTokens.add(match[1] as string)
    for (const match of line.matchAll(TOKEN_REFERENCE)) {
      tokenReferences.push({ file, line: index, name: match[1] as string, text: line })
    }
  }
}

for (const reference of tokenReferences) {
  if (!definedTokens.has(reference.name)) report('S11', reference.file, reference.line, reference.text)
}

for (const e of EXCEPTIONS) {
  const used = exceptionUse.get(`${e.rule}:${e.path}`) ?? 0
  if (used > e.budget) violations.push(`${e.rule} 例外超预算 ${e.path}：${used} > ${e.budget}（${e.note}）`)
}

if (violations.length > 0) {
  console.error(`style-boundaries：${violations.length} 处越界`)
  for (const v of violations) console.error(`  ${v}`)
  process.exit(1)
}

console.log(`style-boundaries：通过（CSS ${cssFiles.length} 份、TSX ${tsxFiles.length} 份；例外预算未超）`)
