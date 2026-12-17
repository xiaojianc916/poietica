import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '../..')
const DOC = path.join(ROOT, 'docs/omp-sdk-reference.md')
const write = process.argv.includes('--write')
const LINE_TOLERANCE = 3
const HEADER_PATH_LINE = 3
const HEADER_PACKAGES: Readonly<Record<string, string>> = {
  PKGROOT: 'pi-coding-agent',
  AIROOT: 'pi-ai',
  UTILSROOT: 'pi-utils',
  TUIROOT: 'pi-tui',
  COREROOT: 'pi-agent-core',
}

function catalogVersions(): Record<string, string> {
  const raw = readFileSync(path.join(ROOT, 'package.json'), 'utf8')
  const parsed = JSON.parse(raw) as { workspaces?: { catalog?: Record<string, string> } }
  return parsed.workspaces?.catalog ?? {}
}

function versionOf(name: string, catalog: Record<string, string>, roots: Record<string, string>): string | undefined {
  const direct = catalog[`@oh-my-pi/${name}`]
  if (direct !== undefined) return direct
  for (const root of Object.values(roots)) {
    if (root === '') continue
    const raw = readFileSync(path.join(root, 'package.json'), 'utf8')
    const parsed = JSON.parse(raw) as { dependencies?: Record<string, string> }
    const pinned = parsed.dependencies?.[`@oh-my-pi/${name}`]
    if (pinned !== undefined) return pinned
  }
  return undefined
}

function ompRoots(): Record<string, string> {
  const bunRoot = path.join(ROOT, 'node_modules/.bun')
  const catalog = catalogVersions()
  const find = (name: string, version: string | undefined): string => {
    if (version === undefined) return ''
    const prefix = `@oh-my-pi+${name}@${version}`
    for (const dir of readdirSync(bunRoot)) {
      if (dir !== prefix && !dir.startsWith(`${prefix}+`)) continue
      const candidate = path.join(bunRoot, dir, 'node_modules/@oh-my-pi', name)
      if (existsSync(path.join(candidate, 'package.json'))) return candidate
    }
    return ''
  }
  const roots: Record<string, string> = {}
  for (const [token, pkg] of Object.entries(HEADER_PACKAGES)) {
    roots[token] = find(pkg, versionOf(pkg, catalog, roots))
  }
  return roots
}

interface Block {
  readonly line: number
  readonly header: string
  readonly body: readonly string[]
}

function parseBlocks(doc: readonly string[]): Block[] {
  const blocks: Block[] = []
  for (let i = 0; i < doc.length; i++) {
    const header = doc[i]
    if (header === undefined || !header.startsWith('// from:')) continue
    const body: string[] = []
    for (let j = i + 1; j < doc.length && !(doc[j] ?? '').startsWith('```'); j++) body.push(doc[j] ?? '')
    blocks.push({ line: i + 1, header, body })
  }
  return blocks
}

interface Anchor {
  readonly root: string
  readonly rel: string
  readonly tokenStart: number
  readonly tokenEnd: number
}

function parseHeader(header: string): Anchor | null {
  const m = header.match(/^\/\/ from:\s+([A-Z]*ROOT\/)?([^\s:()]+)/)
  if (m === null || m[2] === undefined) return null
  const root = m[1] === undefined ? 'PKGROOT' : m[1].slice(0, -1)
  const after = header.slice(m[0].length)
  const range = after.match(/:\s*\d+(?:\s*-\s*\d+)?/)
  if (range === null || range.index === undefined) return { root, rel: m[2], tokenStart: -1, tokenEnd: -1 }
  const tokenStart = m[0].length + range.index
  return { root, rel: m[2], tokenStart, tokenEnd: tokenStart + range[0].length }
}

const squash = (line: string): string => line.replace(/\s+/g, ' ').trim()

const isComment = (line: string): boolean => {
  const t = line.trim()
  return t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')
}

interface SourceView {
  readonly lines: readonly string[]
  readonly flat: string
  readonly lineAt: readonly number[]
  readonly tight: string
  readonly tightLineAt: readonly number[]
}

const tighten = (text: string): string => text.replace(/\s*([(),;:{}[\]<>=])\s*/g, '$1')

function makeSourceView(text: string): SourceView {
  const lines = text.split('\n')
  const lineAt: number[] = []
  const tightLineAt: number[] = []
  let flat = ''
  let tight = ''
  for (const [index, line] of lines.entries()) {
    if (isComment(line)) continue
    const chunk = `${squash(line)} `
    flat += chunk
    for (let i = 0; i < chunk.length; i++) lineAt.push(index + 1)
    const tightChunk = tighten(chunk)
    tight += tightChunk
    for (let i = 0; i < tightChunk.length; i++) tightLineAt.push(index + 1)
  }
  return { lines, flat, lineAt, tight, tightLineAt }
}

function lineOf(view: SourceView, quoted: string): number | null {
  const target = squash(quoted)
  if (target.length === 0 || target.startsWith('//') || target.startsWith('…')) return null
  const cut = target.indexOf('…')
  const probe = (cut > 0 ? target.slice(0, cut).trim() : target).slice(0, 70)
  if (probe.length === 0) return null
  const at = view.flat.indexOf(probe)
  if (at !== -1) return view.lineAt[at] ?? null
  const tight = tighten(probe)
  const tightAt = view.tight.indexOf(tight)
  if (tightAt !== -1) return view.tightLineAt[tightAt] ?? null
  return null
}

function bracketDelta(line: string): number {
  let depth = 0
  for (const ch of line) {
    if ('([{'.includes(ch)) depth++
    else if (')]}'.includes(ch)) depth--
  }
  return depth
}

function statementEnd(lines: readonly string[], start: number): number {
  let depth = 0
  for (let i = start - 1; i < lines.length; i++) {
    depth += bracketDelta(lines[i] ?? '')
    const end = (lines[i] ?? '').trimEnd()
    if (isComment(lines[i] ?? '')) continue
    if (depth <= 0 && /[;}]$/.test(end)) return i + 1
  }
  return start
}

function spanOf(view: SourceView, body: readonly string[]): [number, number] | null {
  const hits = body.map((l) => lineOf(view, l)).filter((n): n is number => n !== null)
  if (hits.length === 0) return null
  const start = Math.min(...hits)
  return [start, Math.max(...hits.map((n) => statementEnd(view.lines, n)))]
}

const rangeToken = (span: readonly [number, number]): string =>
  span[0] === span[1] ? `:${span[0]}` : `:${span[0]}-${span[1]}`

interface Finding {
  readonly at: string
  readonly detail: string
}

interface FileCache {
  readonly get: (root: string, rel: string) => SourceView | null
}

function makeCache(roots: Record<string, string>): FileCache {
  const files = new Map<string, SourceView | null>()
  return {
    get(root, rel) {
      const key = `${root}/${rel}`
      const hit = files.get(key)
      if (hit !== undefined) return hit
      const base = roots[root]
      const abs = base === undefined ? null : path.join(base, rel)
      const view = abs !== null && existsSync(abs) ? makeSourceView(readFileSync(abs, 'utf8')) : null
      files.set(key, view)
      return view
    },
  }
}

interface InlineRef {
  readonly line: number
  readonly name: string
  readonly number: number
  readonly root: string
  readonly rel: string
}

function collectInlineRefs(doc: readonly string[]): InlineRef[] {
  const out: InlineRef[] = []
  let context: { root: string; rel: string } | null = null
  for (const [index, text] of doc.entries()) {
    if (text.startsWith('```')) continue
    const header = parseHeader(text)
    if (header !== null) context = { root: header.root, rel: header.rel }
    for (const m of text.matchAll(/`([A-Za-z_$][\w$]*):(\d+)`/g)) {
      const name = m[1]
      const raw = m[2]
      if (name === undefined || raw === undefined || context === null) continue
      out.push({ line: index + 1, name, number: Number(raw), root: context.root, rel: context.rel })
    }
  }
  return out
}

function declarationPatterns(name: string): RegExp[] {
  return [
    new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:async\\s+)?function\\s+${name}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?const\\s+${name}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:abstract\\s+)?class\\s+${name}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?interface\\s+${name}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?type\\s+${name}\\b`),
    new RegExp(`^\\s*(?:static\\s+|readonly\\s+|async\\s+|abstract\\s+)*(?:get\\s+|set\\s+)?${name}\\s*[(<:=?]`),
  ]
}

function lineOfName(view: SourceView, name: string, claimed: number): number | null {
  const patterns = declarationPatterns(name)
  const declared: number[] = []
  const mentioned: number[] = []
  for (const [index, line] of view.lines.entries()) {
    if (!line.includes(name)) continue
    if (patterns.some((re) => re.test(line))) declared.push(index + 1)
    else mentioned.push(index + 1)
  }
  const pool = declared.length > 0 ? declared : mentioned
  if (pool.length === 0) return null
  return pool.reduce((best, n) => (Math.abs(n - claimed) < Math.abs(best - claimed) ? n : best), pool[0] ?? 0)
}

const FILE_TOKEN = /(?:[A-Z]*ROOT\/)?((?:src|dist|packages)\/[A-Za-z0-9_./+-]+\.(?:ts|tsx|json|js))/g

function fileForLine(text: string, fallback: string): string {
  const named = [...text.matchAll(FILE_TOKEN)].map((m) => m[1]).filter((f): f is string => f !== undefined)
  return named.find((f) => !f.endsWith(fallback) && !fallback.endsWith(f)) ?? fallback
}

function checkQuotedLines(block: Block, view: SourceView, rel: string, findings: Finding[]): void {
  for (const [offset, quoted] of block.body.entries()) {
    const text = quoted.trim()
    if (text.length === 0 || text.startsWith('//') || text.startsWith('…')) continue
    if (lineOf(view, quoted) !== null) continue
    findings.push({
      at: `docs/omp-sdk-reference.md:${block.line + offset + 1}`,
      detail: `这一行的正文在 ${rel} 里找不到：${text.slice(0, 90)}`,
    })
  }
}

function processBlocks(doc: readonly string[], findings: Finding[], cache: FileCache): Map<number, string> {
  const rewritten = new Map<number, string>()
  const seenMissing = new Set<string>()
  for (const block of parseBlocks(doc)) {
    const at = `docs/omp-sdk-reference.md:${block.line}`
    const anchor = parseHeader(block.header)
    if (anchor === null) {
      findings.push({ at, detail: `认不出这一行引用：${block.header}` })
      continue
    }
    const view = cache.get(anchor.root, anchor.rel)
    if (view === null) {
      const missing = `${anchor.root}/${anchor.rel}`
      if (!seenMissing.has(missing)) {
        seenMissing.add(missing)
        findings.push({ at, detail: `${missing} 在随包的 omp 里不存在` })
      }
      continue
    }
    if (anchor.tokenStart < 0) continue
    checkQuotedLines(block, view, anchor.rel, findings)
    const span = spanOf(view, block.body)
    if (span === null) {
      findings.push({ at, detail: `块内没有一行能在 ${anchor.rel} 里定位到（升级后形状变了？）` })
      continue
    }
    const stated = block.header.slice(anchor.tokenStart, anchor.tokenEnd)
    const fresh = rangeToken(span)
    if (squash(stated) === fresh) continue
    const head = block.header.slice(0, anchor.tokenStart)
    const tail = block.header.slice(anchor.tokenEnd)
    rewritten.set(block.line, `${head}${fresh}${tail}`)
    findings.push({ at, detail: `${anchor.rel} 写的是 ${stated}，实际是 ${fresh}` })
  }
  return rewritten
}

function checkInlineRefs(
  doc: readonly string[],
  findings: Finding[],
  cache: FileCache,
  rewrite: (line: number, edit: (text: string) => string) => void,
): number {
  let checked = 0
  for (const ref of collectInlineRefs(doc)) {
    const text = doc[ref.line - 1] ?? ''
    const rel = fileForLine(text, ref.rel)
    const view = cache.get(ref.root, rel)
    if (view === null) continue
    const actual = lineOfName(view, ref.name, ref.number)
    const at = `docs/omp-sdk-reference.md:${ref.line}`
    if (actual === null) {
      findings.push({ at, detail: `\`${ref.name}\` 在 ${rel} 里找不到` })
      continue
    }
    checked++
    if (Math.abs(actual - ref.number) <= LINE_TOLERANCE) continue
    rewrite(ref.line, (old) => old.replace(new RegExp(`(\`${ref.name}:)${ref.number}(?=\`)`), `$1${actual}`))
    findings.push({ at, detail: `\`${ref.name}:${ref.number}\` 实际在 ${rel}:${actual}` })
  }
  return checked
}

function headerLines(doc: readonly string[], roots: Record<string, string>, version: string): Map<number, string> {
  const fresh = new Map<number, string>()
  const first = doc[0] ?? ''
  const freshFirst = first.replace(/^(# @oh-my-pi\/pi-coding-agent )\S+( —)/, `$1${version}$2`)
  if (freshFirst !== first) fresh.set(1, freshFirst)
  const pathLine = doc[HEADER_PATH_LINE - 1] ?? ''
  const versionedDir = (pkgRoot: string): string => path.basename(path.dirname(path.dirname(path.dirname(pkgRoot))))
  const versionSegment = (dir: string): string => dir.replace(/^@oh-my-pi\+[^@]+@/, '')
  let freshPath = pathLine
  for (const [token, pkg] of Object.entries(HEADER_PACKAGES)) {
    const base = roots[token]
    if (base === undefined) continue
    const at = freshPath.indexOf(token)
    if (at === -1) continue
    const before = freshPath.slice(0, at + token.length)
    const after = freshPath.slice(at + token.length)
    const replaced = after.replace(
      new RegExp(`(= \`[^\`]*?@oh-my-pi\\+${pkg}@)[^/\\\\]+`),
      `$1${versionSegment(versionedDir(base))}`,
    )
    freshPath = before + replaced
  }
  if (freshPath !== pathLine) fresh.set(HEADER_PATH_LINE, freshPath)
  return fresh
}

function readPackageVersion(pkgRoot: string): string {
  const raw = readFileSync(path.join(pkgRoot, 'package.json'), 'utf8')
  const parsed = JSON.parse(raw) as { version?: unknown }
  return typeof parsed.version === 'string' ? parsed.version : ''
}

const roots = ompRoots()
const missingRoots = Object.entries(roots).filter(([, dir]) => dir === '')
if (missingRoots.length > 0) {
  console.error(
    `[omp-sdk-doc] ❌ 随包安装的 @oh-my-pi/* 找不全（先 bun install）：${missingRoots.map(([k]) => k).join(', ')}`,
  )
  process.exit(1)
}
const packageRoot = roots.PKGROOT ?? ''

const original = readFileSync(DOC, 'utf8')
const lines = original.split('\n')
const installed = readPackageVersion(packageRoot)
const findings: Finding[] = []
const updated = new Map<number, string>()
const cache = makeCache(roots)
const rewritten = processBlocks(lines, findings, cache)
for (const [line, text] of rewritten) updated.set(line, text)
const inlineChecked = checkInlineRefs(lines, findings, cache, (line, edit) => {
  const base = updated.get(line) ?? lines[line - 1] ?? ''
  updated.set(line, edit(base))
})
for (const [line, text] of headerLines(lines, roots, installed)) updated.set(line, text)

const finalLines = lines.map((text, index) => updated.get(index + 1) ?? text)
const headerTouched = updated.has(1) || updated.has(HEADER_PATH_LINE)

if (write) {
  writeFileSync(DOC, finalLines.join('\n'))
  console.log(
    `[omp-sdk-doc] ✍️ 刷新了 ${rewritten.size} 个行号区间与 ${updated.size - rewritten.size} 处锚点；` +
      '下面这些要人按 AGENTS.md §11 逐项核对：',
  )
  for (const f of findings) console.log(`  - ${f.at} ${f.detail}`)
  process.exit(0)
}

if (headerTouched) {
  findings.push({
    at: 'docs/omp-sdk-reference.md:1',
    detail: `文档头与随包的 omp ${installed} 对不上（头一行与包根路径都按随包那份现填，不许写死）`,
  })
}
if (findings.length > 0) {
  console.error('[omp-sdk-doc] ❌ docs/omp-sdk-reference.md 与随包的 omp 对不上：')
  for (const f of findings.slice(0, 40)) console.error(`  - ${f.at} ${f.detail}`)
  if (findings.length > 40) console.error(`  … 另有 ${findings.length - 40} 条`)
  console.error('  修法：bun run tooling/checks/omp-sdk-doc.ts --write（行号）＋ 按 AGENTS.md §11 核对内容')
  process.exit(1)
}
console.log(
  `[omp-sdk-doc] ✅ 头、${parseBlocks(lines).length} 个引用块与 ${inlineChecked} 处 \`名字:N\` 都对得上随包的 omp`,
)
