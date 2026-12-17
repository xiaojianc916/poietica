import { diffWordsWithSpace, parsePatch, structuredPatch } from 'diff'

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
const SECTION = /^(?=diff --git )/m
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

export function computeFile(path: string, oldText: string, newText: string): DiffFile {
  const patch = structuredPatch(path, path, oldText, newText, '', '', { context: KEPT })

  return fileOf(path, patch.hunks, false, false)
}

export function wholeFile(path: string, text: string): DiffFile {
  const lines = text.split(/\r?\n/u)
  if (lines.length > 1 && lines.at(-1) === '') {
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

  for (const section of patch.split(SECTION)) {
    if (!section.startsWith(HEADER)) {
      continue
    }

    const [parsed] = parsePatch(section)
    const binary = section.includes('\nBinary files ')

    files.push(fileOf(pathOf(parsed, section), parsed?.hunks ?? [], binary, emphasis))
  }

  return files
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

  for (const part of diffWordsWithSpace(removed.text, added.text)) {
    if (part.added !== true) {
      push(left, part.value, part.removed === true)
    }

    if (part.removed !== true) {
      push(right, part.value, part.added === true)
    }
  }

  rows[before] = { ...removed, pieces: left }
  rows[after] = { ...added, pieces: right }
}

function push(pieces: DiffPiece[], text: string, emphasis: boolean): void {
  if (text === '') {
    return
  }

  const last = pieces.at(-1)
  const at = last === undefined ? 0 : last.at + last.text.length

  pieces.push({ at, color: null, emphasis, text })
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
