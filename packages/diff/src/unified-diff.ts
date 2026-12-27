import { diffLines, diffWordsWithSpace, formatPatch, parsePatch, structuredPatch } from 'diff'

export interface PieceColor {
  readonly light: string
  readonly dark: string
}

export interface DiffPiece {
  readonly at: number
  readonly text: string
  readonly emphasis: boolean
  readonly color: PieceColor | null
}

export type DiffRowKind = 'added' | 'context' | 'gap' | 'removed'

export interface DiffRow {
  readonly at: number
  readonly kind: DiffRowKind
  readonly number: number | null
  readonly text: string
  readonly pieces: readonly DiffPiece[]
  readonly lines: number
  readonly hidden: readonly DiffRow[]
}

export interface DiffStat {
  readonly added: number
  readonly removed: number
}

export interface DiffFile {
  readonly path: string
  readonly binary: boolean
  readonly rows: readonly DiffRow[]
  readonly stat: DiffStat
}

const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/])/

export function toDisplayPath(text: string): string {
  return WINDOWS_PATH.test(text) ? text.replaceAll('\\', '/') : text
}

function cutOf(path: string): number {
  return Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
}

export function basename(path: string): string {
  const tail = path.slice(cutOf(path) + 1)

  return tail === '' ? path : tail
}

const KEPT = 3
const HEADER = 'diff --git '
const NO_ROWS: readonly DiffRow[] = []
const NO_PIECES: readonly DiffPiece[] = []

type Patch = ReturnType<typeof parsePatch>[number]
type Hunk = Patch['hunks'][number]

interface Line {
  readonly kind: Exclude<DiffRowKind, 'gap'>
  readonly number: number
  readonly text: string
}

type Item = Line | { readonly hole: number }

interface Count {
  added: number
  removed: number
}

const COMPUTE_CACHE_ENTRIES = 24
const COMPUTE_CACHE_CHARS = 8_000_000

interface ComputedLine {
  readonly kind: 'added' | 'removed' | 'context'
  readonly text: string
}

interface ComputedHunk {
  readonly oldStart: number
  readonly newStart: number
  readonly lines: readonly ComputedLine[]
}

interface DiffComponent {
  readonly value: string
  readonly added?: boolean
  readonly removed?: boolean
  lines?: readonly string[]
}

interface CachedFile {
  readonly path: string
  readonly oldText: string
  readonly newText: string
  readonly file: DiffFile
  readonly weight: number
}

const fileCache = new Map<string, CachedFile>()
let cachedChars = 0
let lastCached: CachedFile | null = null

function hashOf(text: string): number {
  let hash = 2166136261
  for (let at = 0; at < text.length; at += 1) {
    hash ^= text.charCodeAt(at)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function cacheKeyOf(path: string, oldText: string, newText: string): string {
  return `${hashOf(path).toString(36)}:${hashOf(oldText).toString(36)}:${hashOf(newText).toString(36)}:${oldText.length}:${newText.length}`
}

function splitDiffLines(text: string): readonly string[] {
  const hasTrailingNewline = text.endsWith('\n')
  const lines = text.split('\n').map((line) => `${line}\n`)
  if (hasTrailingNewline) {
    lines.pop()
    return lines
  }
  const last = lines.pop() ?? ''
  lines.push(last.slice(0, -1))
  return lines
}

interface HunkBuilder {
  oldRangeStart: number
  newRangeStart: number
  held: ComputedLine[]
  oldLine: number
  newLine: number
}

function changesOf(oldText: string, newText: string): readonly DiffComponent[] {
  const components: DiffComponent[] = diffLines(oldText, newText).map((change) => ({
    value: change.value,
    ...(change.added === true ? { added: true } : {}),
    ...(change.removed === true ? { removed: true } : {}),
  }))
  components.push({ value: '', lines: [] })
  return components
}

function appendChange(
  builder: HunkBuilder,
  components: readonly DiffComponent[],
  index: number,
  current: DiffComponent,
  lines: readonly string[],
): void {
  if (builder.oldRangeStart === 0) {
    const previous = components[index - 1]
    builder.oldRangeStart = builder.oldLine
    builder.newRangeStart = builder.newLine
    if (previous !== undefined) {
      const kept = (previous.lines ?? []).slice(-KEPT)
      for (const text of kept) builder.held.push({ kind: 'context', text })
      builder.oldRangeStart -= kept.length
      builder.newRangeStart -= kept.length
    }
  }
  const kind = current.added === true ? 'added' : 'removed'
  for (const text of lines) builder.held.push({ kind, text })
  if (current.added === true) builder.newLine += lines.length
  else builder.oldLine += lines.length
}

function appendContext(
  builder: HunkBuilder,
  hunks: ComputedHunk[],
  lines: readonly string[],
  index: number,
  total: number,
): void {
  if (builder.oldRangeStart !== 0) {
    if (lines.length <= KEPT * 2 && index < total - 2) {
      for (const text of lines) builder.held.push({ kind: 'context', text })
    } else {
      const contextSize = Math.min(lines.length, KEPT)
      for (const text of lines.slice(0, contextSize)) builder.held.push({ kind: 'context', text })
      hunks.push({ oldStart: builder.oldRangeStart, newStart: builder.newRangeStart, lines: builder.held })
      builder.oldRangeStart = 0
      builder.newRangeStart = 0
      builder.held = []
    }
  }
  builder.oldLine += lines.length
  builder.newLine += lines.length
}

function buildHunks(oldText: string, newText: string): readonly ComputedHunk[] {
  const components = changesOf(oldText, newText)
  const hunks: ComputedHunk[] = []
  const builder: HunkBuilder = { oldRangeStart: 0, newRangeStart: 0, held: [], oldLine: 1, newLine: 1 }
  for (let index = 0; index < components.length; index += 1) {
    const current = components[index]
    if (current === undefined) continue
    const lines = current.lines ?? splitDiffLines(current.value)
    current.lines = lines
    if (current.added === true || current.removed === true) {
      appendChange(builder, components, index, current, lines)
    } else {
      appendContext(builder, hunks, lines, index, components.length)
    }
  }
  return hunks
}

function stripNewline(text: string): string {
  return text.endsWith('\n') ? text.slice(0, -1) : text
}

function rowsOfHunks(hunks: readonly ComputedHunk[]): {
  readonly rows: readonly DiffRow[]
  readonly added: number
  readonly removed: number
} {
  const rows: DiffRow[] = []
  let added = 0
  let removed = 0
  let next = 1
  for (const hunk of hunks) {
    if (hunk.newStart > next) rows.push(gapOf(rows.length, hunk.newStart - next, []))
    let oldNumber = hunk.oldStart
    let newNumber = hunk.newStart
    for (const line of hunk.lines) {
      const text = stripNewline(line.text)
      if (line.kind === 'added') {
        rows.push(rowOf({ kind: 'added', number: newNumber, text }, rows.length))
        newNumber += 1
        added += 1
      } else if (line.kind === 'removed') {
        rows.push(rowOf({ kind: 'removed', number: oldNumber, text }, rows.length))
        oldNumber += 1
        removed += 1
      } else {
        rows.push(rowOf({ kind: 'context', number: newNumber, text }, rows.length))
        newNumber += 1
        oldNumber += 1
      }
    }
    next = newNumber
  }
  return { rows, added, removed }
}

function computeFileUncached(path: string, oldText: string, newText: string): DiffFile {
  const { rows, added, removed } = rowsOfHunks(buildHunks(oldText, newText))
  return { binary: false, path, rows, stat: { added, removed } }
}

export function computeFile(path: string, oldText: string, newText: string): DiffFile {
  if (
    lastCached !== null &&
    lastCached.path === path &&
    lastCached.oldText === oldText &&
    lastCached.newText === newText
  ) {
    return lastCached.file
  }
  const key = cacheKeyOf(path, oldText, newText)
  const cached = fileCache.get(key)
  if (cached !== undefined && cached.path === path && cached.oldText === oldText && cached.newText === newText) {
    fileCache.delete(key)
    fileCache.set(key, cached)
    lastCached = cached
    return cached.file
  }
  const file = computeFileUncached(path, oldText, newText)
  if (cached !== undefined) {
    cachedChars -= cached.weight
    fileCache.delete(key)
  }
  const weight = path.length + oldText.length + newText.length
  const entry: CachedFile = { path, oldText, newText, file, weight }
  fileCache.set(key, entry)
  cachedChars += weight
  while (fileCache.size > COMPUTE_CACHE_ENTRIES || cachedChars > COMPUTE_CACHE_CHARS) {
    let removed = false
    for (const [key, entry] of fileCache.entries()) {
      fileCache.delete(key)
      cachedChars -= entry.weight
      removed = true
      break
    }
    if (!removed) break
  }
  lastCached = fileCache.has(key) ? entry : null
  return file
}

interface CachedPatch {
  readonly path: string
  readonly oldText: string
  readonly newText: string
  readonly text: string
}

const patchCache = new Map<string, CachedPatch>()
const PATCH_CACHE_ENTRIES = 32

/** 一处改动的统一 diff（上下文三行）：只含改动与上下各三行，行号按原文件。 */
export function patchOf(path: string, oldText: string, newText: string): string {
  const key = cacheKeyOf(path, oldText, newText)
  const cached = patchCache.get(key)
  if (cached !== undefined && cached.path === path && cached.oldText === oldText && cached.newText === newText) {
    return cached.text
  }
  const text = formatPatch(structuredPatch(path, path, oldText, newText, '', '', { context: KEPT }))
  if (patchCache.size >= PATCH_CACHE_ENTRIES) {
    const oldest = patchCache.keys().next().value
    if (oldest !== undefined) patchCache.delete(oldest)
  }
  patchCache.set(key, { path, oldText, newText, text })
  return text
}

export function wholeFile(path: string, text: string): DiffFile {
  const lines = text.split('\n')
  const last = lines.length - 1
  for (let index = 0; index < last; index += 1) {
    const line = lines[index]
    if (line !== undefined && line.endsWith('\r')) lines[index] = line.slice(0, -1)
  }
  if (lines.length > 1 && lines[last] === '') {
    lines.pop()
  }

  return {
    binary: false,
    path,
    rows: lines.map((line, at) => rowOf({ kind: 'context', number: at + 1, text: line }, at)),
    stat: { added: 0, removed: 0 },
  }
}

export function parseUnifiedPatch(patch: string, emphasis: boolean): readonly DiffFile[] {
  const files: DiffFile[] = []

  for (const section of sectionsOf(patch)) {
    const [parsed] = parsePatch(section)
    const binary = section.includes('\nBinary files ')

    files.push(fileOf(pathOf(parsed, section), parsed?.hunks ?? [], binary, emphasis))
  }

  return files
}

function isLineBreak(code: number): boolean {
  return code === 10 || code === 13 || code === 0x2028 || code === 0x2029
}

function sectionsOf(patch: string): readonly string[] {
  const sections: string[] = []
  let start = -1
  let at = 0
  while (at <= patch.length) {
    const found = patch.indexOf(HEADER, at)
    if (found === -1) break
    if (found === 0 || isLineBreak(patch.charCodeAt(found - 1))) {
      if (start !== -1) sections.push(patch.slice(start, found))
      start = found
    }
    at = found + 1
  }
  if (start !== -1) sections.push(patch.slice(start))
  return sections
}

export function diffStatOf(files: readonly DiffFile[]): DiffStat | null {
  if (files.length === 0) {
    return null
  }

  let added = 0
  let removed = 0

  for (const file of files) {
    added += file.stat.added
    removed += file.stat.removed
  }

  return { added, removed }
}

function fileOf(path: string, hunks: readonly Hunk[], binary: boolean, emphasis: boolean): DiffFile {
  const count: Count = { added: 0, removed: 0 }
  const rows = fold(flatten(hunks, count))

  return {
    binary,
    path,
    rows: emphasis ? emphasised(rows) : rows,
    stat: { added: count.added, removed: count.removed },
  }
}

function flatten(hunks: readonly Hunk[], count: Count): readonly Item[] {
  const items: Item[] = []
  let next = 1

  for (const hunk of hunks) {
    if (hunk.newStart > next) {
      items.push({ hole: hunk.newStart - next })
    }

    let oldLine = hunk.oldStart
    let newLine = hunk.newStart

    for (const line of hunk.lines) {
      const mark = line.slice(0, 1)
      const text = line.slice(1)

      if (mark === '\\') {
        continue
      }

      if (mark === '+') {
        items.push({ kind: 'added', number: newLine, text })
        newLine += 1
        count.added += 1
        continue
      }

      if (mark === '-') {
        items.push({ kind: 'removed', number: oldLine, text })
        oldLine += 1
        count.removed += 1
        continue
      }

      items.push({ kind: 'context', number: newLine, text })
      newLine += 1
      oldLine += 1
    }

    next = newLine
  }

  return items
}

function fold(items: readonly Item[]): readonly DiffRow[] {
  const rows: DiffRow[] = []
  let context: Line[] = []

  const flush = (last: boolean): void => {
    const front = rows.length === 0 ? 0 : KEPT
    const back = last ? 0 : KEPT

    if (context.length <= front + back) {
      for (const line of context) {
        rows.push(rowOf(line, rows.length))
      }

      context = []

      return
    }

    for (const line of context.slice(0, front)) {
      rows.push(rowOf(line, rows.length))
    }

    const edge = context.length - back

    rows.push(gapOf(rows.length, edge - front, context.slice(front, edge)))

    for (const line of context.slice(edge)) {
      rows.push(rowOf(line, rows.length))
    }

    context = []
  }

  for (const item of items) {
    if ('hole' in item) {
      flush(false)
      rows.push(gapOf(rows.length, item.hole, []))
      continue
    }

    if (item.kind === 'context') {
      context.push(item)
      continue
    }

    flush(false)
    rows.push(rowOf(item, rows.length))
  }

  flush(true)

  return rows
}

function emphasised(rows: readonly DiffRow[]): readonly DiffRow[] {
  const held = [...rows]
  let index = 0

  while (index < held.length) {
    const removed = streak(held, index, 'removed')
    const added = streak(held, index + removed, 'added')

    if (removed > 0 && removed === added) {
      for (let offset = 0; offset < removed; offset += 1) {
        pair(held, index + offset, index + removed + offset)
      }
    }

    const span = removed + added

    index += span > 0 ? span : 1
  }

  return held
}

function streak(rows: readonly DiffRow[], from: number, kind: DiffRowKind): number {
  let length = 0

  while (rows[from + length]?.kind === kind) {
    length += 1
  }

  return length
}

function pair(rows: DiffRow[], before: number, after: number): void {
  const removed = rows[before]
  const added = rows[after]

  if (removed === undefined || added === undefined) {
    return
  }

  const left: DiffPiece[] = []
  const right: DiffPiece[] = []
  let leftAt = 0
  let rightAt = 0

  for (const part of diffWordsWithSpace(removed.text, added.text)) {
    const text = part.value
    if (text === '') continue
    if (part.added !== true) {
      left.push({ at: leftAt, color: null, emphasis: part.removed === true, text })
      leftAt += text.length
    }

    if (part.removed !== true) {
      right.push({ at: rightAt, color: null, emphasis: part.added === true, text })
      rightAt += text.length
    }
  }

  rows[before] = { ...removed, pieces: left }
  rows[after] = { ...added, pieces: right }
}

function wholePieces(text: string): readonly DiffPiece[] {
  return [{ at: 0, color: null, emphasis: false, text }]
}

function rowOf(line: Line, at: number): DiffRow {
  return {
    at,
    hidden: NO_ROWS,
    kind: line.kind,
    lines: 0,
    number: line.number,
    pieces: wholePieces(line.text),
    text: line.text,
  }
}

function gapOf(at: number, lines: number, hidden: readonly Line[]): DiffRow {
  return {
    at,
    hidden: hidden.map((line, index) => rowOf(line, index)),
    kind: 'gap',
    lines,
    number: null,
    pieces: NO_PIECES,
    text: '',
  }
}

function pathOf(parsed: Patch | undefined, section: string): string {
  return sidePath(parsed?.newFileName) ?? sidePath(parsed?.oldFileName) ?? headerPath(section)
}

function sidePath(value: string | undefined): string | null {
  if (value === undefined) {
    return null
  }

  const held = value.trim()

  if (held === '' || held === '/dev/null') {
    return null
  }

  return held.startsWith('a/') || held.startsWith('b/') ? held.slice(2) : held
}

function headerPath(section: string): string {
  const [header = ''] = section.split('\n')
  const cut = header.lastIndexOf(' b/')

  return cut < 0 ? header.slice(HEADER.length) : header.slice(cut + 3)
}
