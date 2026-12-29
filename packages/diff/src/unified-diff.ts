import { createPatch, diffWordsWithSpace, parsePatch, type StructuredPatch, structuredPatch } from 'diff'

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

type Hunk = StructuredPatch['hunks'][number]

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

function computeFileUncached(path: string, oldText: string, newText: string): DiffFile {
  const count: Count = { added: 0, removed: 0 }
  const { hunks } = structuredPatch(path, path, oldText, newText, undefined, undefined, { context: KEPT })
  return {
    binary: false,
    path,
    rows: fold(flatten(hunks, count)),
    stat: { added: count.added, removed: count.removed },
  }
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
  const text = createPatch(path, oldText, newText, undefined, undefined, { context: KEPT })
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
    const path = sidePath(parsed?.newFileName) ?? sidePath(parsed?.oldFileName) ?? ''

    files.push(fileOf(path, parsed?.hunks ?? [], parsed?.isBinary === true, emphasis))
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
    if (!part.added) {
      left.push({ at: leftAt, color: null, emphasis: part.removed, text })
      leftAt += text.length
    }

    if (!part.removed) {
      right.push({ at: rightAt, color: null, emphasis: part.added, text })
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
