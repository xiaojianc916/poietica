import path from 'node:path'

export type RuleId = 'omp-deep-import' | 'english-ui-text' | 'tool-payload-parsing' | 'platform-branch'

export const RULES: readonly RuleId[] = [
  'omp-deep-import',
  'english-ui-text',
  'tool-payload-parsing',
  'platform-branch',
]

export type Counts = Record<RuleId, Record<string, number>>

const ROOT = path.resolve(import.meta.dir, '../..')
const BASELINE = path.join(import.meta.dir, 'ratchet-baseline.json')
const SCAN_ROOTS = ['packages', 'features', 'apps']
const SKIP_DIRS = new Set([
  'node_modules',
  '.tsbuild',
  'dist',
  'dist-probe',
  'out',
  'release',
  'coverage',
  '__tests__',
  'testing',
  'fixtures',
  'scripts',
])

const PLATFORM_MODULES: readonly string[] = [
  'packages/process/src/windows-job.ts',
  'packages/foundation/src/platform',
  'apps/desktop/src/host/platform.ts',
]

const PLATFORM_DATA = new Set([
  'features/agent/src/core/policy/policy.ts',
  'features/system/src/contract/diagnostics/entities.ts',
  'packages/ui/src/controls/file-type-mark.tsx',
  'packages/ui/src/controls/file-marks.generated.ts',
])

const DEEP_OMP = /(['"`])@oh-my-pi\/[\w.-]+\/[^'"`\s]+\1/g

const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/
const DEV_TEXT = /\b(invariant|Error|DOMException|logger|log|console)\b[\w.]*\(|\.(debug|info|warn|error|describe)\(/
const EN = String.raw`[A-Z][a-z]+(?:[ :][A-Za-z0-9…'’/-]*)*[.:!?]?\s?`
const EN_COMPARE = new RegExp(
  String.raw`(?:[!=]==\s*|\b(?:startsWith|endsWith|includes|indexOf|lastIndexOf)\(\s*|\bcase\s+)(['"\`])${EN}\1`,
  'g',
)
const EN_TABLE_KEY = /^\s*(?:\[\s*(['"`])[A-Z][a-z]+ [^'"`\n]*\1\s*,|(['"`])[A-Z][a-z]+ [^'"`\n]*\2\s*:)/g
const EN_TUPLE_HEAD = /^\s*(['"`])[A-Z][a-z]+ [^'"`\n]*\1\s*,/g
const EN_LABEL_CONST = /\bconst\s+[A-Z][A-Z0-9_]*\s*(?::\s*[\w<>[\], ]+)?=\s*(['"`])[A-Z][a-z]+(?: [^'"`]*)?\1/g
const EN_REGEX = /(?:^\s*|[(=,:[!&|?{;]\s*)\/(?![*/])\^?[^/\n<>]*[A-Z][a-z]+ [a-z]+[^/\n<>]*\/[gimsuy]*/g
const KEY_NAME = /\bkey\s*[!=]==|[!=]==\s*\w+\.key\b/
const KEY_NAMES =
  /(['"`])(?:Home|End|Enter|Escape|Tab|Backspace|Delete|Insert|Space|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|Shift|Control|Alt|Meta|F\d{1,2})\1/g

const PAYLOAD_PROBE = /(?<![.\w])(bag|get|pick|numb|flag|list|strings|blocksOf|textOf|detailsOf|imagesOf)\(/g
const RECORD_UNKNOWN = /(?:as|satisfies|:)\s*Record<string,\s*unknown>/g

const PLATFORM =
  /\bprocess\.platform\b|\bos\.platform\(|['"`]win32['"`]|\.exe\b|\bpowershell(?:\.exe)?\b|\bpwsh\b|\bcmd\.exe\b/gi

function countMatches(line: string, re: RegExp): number {
  re.lastIndex = 0
  let n = 0
  while (re.exec(line) !== null) n++
  return n
}

function isUiFile(rel: string): boolean {
  return (
    /^features\/[^/]+\/src\/ui\//.test(rel) ||
    /^packages\/ui-[^/]+\//.test(rel) ||
    /^apps\/desktop\/src\/renderer\//.test(rel)
  )
}

function platformExempt(rel: string): boolean {
  return PLATFORM_MODULES.some((p) => rel === p || rel.startsWith(`${p}/`)) || PLATFORM_DATA.has(rel)
}

export function countFile(source: string, rel: string): Partial<Record<RuleId, number>> {
  const out: Partial<Record<RuleId, number>> = {}
  const add = (rule: RuleId, n: number): void => {
    if (n > 0) out[rule] = (out[rule] ?? 0) + n
  }
  const ui = isUiFile(rel)
  const usesViewKit = ui && /from ['"][^'"]*view-kit['"]/.test(source)
  const platformAllowed = platformExempt(rel)
  const typeBoundary = rel.startsWith('packages/runtime/src/omp-types/')
  let previous = ''
  for (const line of source.split('\n')) {
    const tupleOpened = previous.trim() === '['
    previous = line
    if (!typeBoundary) add('omp-deep-import', countMatches(line, DEEP_OMP))
    if (COMMENT_LINE.test(line)) continue
    if (!DEV_TEXT.test(line)) {
      add('english-ui-text', countEnglish(line, tupleOpened))
    }
    if (ui) {
      add(
        'tool-payload-parsing',
        countMatches(line, RECORD_UNKNOWN) + (usesViewKit ? countMatches(line, PAYLOAD_PROBE) : 0),
      )
    }
    if (!platformAllowed) add('platform-branch', countMatches(line, PLATFORM))
  }
  return out
}

function countEnglish(line: string, tupleOpened: boolean): number {
  return (
    (KEY_NAME.test(line) ? 0 : countMatches(line, EN_COMPARE) - countMatches(line, KEY_NAMES)) +
    countMatches(line, EN_TABLE_KEY) +
    (tupleOpened ? countMatches(line, EN_TUPLE_HEAD) : 0) +
    countMatches(line, EN_LABEL_CONST) +
    countMatches(line, EN_REGEX)
  )
}

export function emptyCounts(): Counts {
  return { 'omp-deep-import': {}, 'english-ui-text': {}, 'tool-payload-parsing': {}, 'platform-branch': {} }
}

export interface Comparison {
  readonly grown: string[]
  readonly shrunk: string[]
}

export function compare(baseline: Counts, current: Counts): Comparison {
  const grown: string[] = []
  const shrunk: string[] = []
  for (const rule of RULES) {
    const base = baseline[rule] ?? {}
    const now = current[rule] ?? {}
    for (const file of new Set([...Object.keys(base), ...Object.keys(now)])) {
      const b = base[file] ?? 0
      const c = now[file] ?? 0
      if (c > b) grown.push(`${rule}  ${file}: ${b} → ${c}`)
      else if (c < b) shrunk.push(`${rule}  ${file}: ${b} → ${c}`)
    }
  }
  return { grown: grown.sort(), shrunk: shrunk.sort() }
}

function sortCounts(counts: Counts): Counts {
  const out = emptyCounts()
  for (const rule of RULES) {
    for (const file of Object.keys(counts[rule]).sort()) out[rule][file] = counts[rule][file] as number
  }
  return out
}

function skipFile(rel: string): boolean {
  return (
    rel.split('/').some((part) => SKIP_DIRS.has(part)) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) ||
    /\.d\.ts$/.test(rel)
  )
}

async function scan(): Promise<Counts> {
  const counts = emptyCounts()
  for (const root of SCAN_ROOTS) {
    for (const entry of new Bun.Glob('**/*.{ts,tsx,js,jsx,mjs,cjs}').scanSync({
      cwd: path.join(ROOT, root),
      onlyFiles: true,
    })) {
      const rel = `${root}/${entry.replace(/\\/g, '/')}`
      if (skipFile(rel)) continue
      const found = countFile(await Bun.file(path.join(ROOT, rel)).text(), rel)
      for (const rule of RULES) {
        const n = found[rule]
        if (n !== undefined) counts[rule][rel] = n
      }
    }
  }
  return sortCounts(counts)
}

function totals(counts: Counts): string {
  return RULES.map((rule) => `${rule} ${Object.values(counts[rule]).reduce((a, b) => a + b, 0)}`).join('，')
}

async function main(): Promise<void> {
  const write = process.argv.includes('--write')
  const current = await scan()
  const file = Bun.file(BASELINE)
  const baseline: Counts = (await file.exists())
    ? { ...emptyCounts(), ...((await file.json()) as Partial<Counts>) }
    : emptyCounts()
  const { grown, shrunk } = compare(baseline, current)
  if (write) {
    if (grown.length > 0 && (await file.exists())) {
      console.error('拒绝写入：下列计数比基线多（只减不增；确需放宽请手改 ratchet-baseline.json 并说明原因）：')
      for (const g of grown) console.error(`  ${g}`)
      process.exit(1)
    }
    await Bun.write(BASELINE, `${JSON.stringify(current, null, 2)}\n`)
    console.log(`✔ 已写入基线（${totals(current)}）`)
    return
  }
  reportComparison(grown, shrunk)
  console.log(`✔ 只减不增闸门通过（${totals(current)}）`)
}

function reportComparison(grown: string[], shrunk: string[]): void {
  if (grown.length > 0) {
    console.error('只减不增闸门：下列计数比基线多 —— 新代码请走正式边界（见 docs/adr）：')
    for (const g of grown) console.error(`  ${g}`)
  }
  if (shrunk.length > 0) {
    console.error('下列计数比基线少，请运行 `bun run check:ratchet --write` 收紧基线：')
    for (const s of shrunk) console.error(`  ${s}`)
  }
  if (grown.length > 0 || shrunk.length > 0) process.exit(1)
}

if (import.meta.main) await main()
