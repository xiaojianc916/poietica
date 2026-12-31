export interface ThoughtSentence {
  readonly key: string
  readonly text: string
}

export interface ThoughtSentences {
  readonly current: ThoughtSentence
  readonly previous: ThoughtSentence | null
}

export const MAX_SENTENCE_CHARS = 400

const SOFT_MIN_CHARS = 320

export const BACKSCAN_LIMIT = 4000

const MAX_HOPS = 16

const EMPTY: ThoughtSentence = { key: '', text: '' }

const CLOSERS = new Set(['”', '’', '」', '』', '）', ')', '】', '》', ']', '"', "'"])

const SOFT_BREAKS = new Set(['，', '、', ',', ';', '；', '：', ':'])

const ABBREVIATIONS = new Set(['e.g', 'i.e', 'etc', 'vs', 'mr', 'mrs', 'ms', 'dr', 'no', 'fig', 'cf', 'al'])

const FENCE = /^(?:`{3,}|~{3,})/u
const LINE_MARKER = /^(?:#{1,6}\s+|[-*+•]\s+|\d+[.)]\s+|>\s?)/u
const IMAGE = /!\[([^\]]*)\]\([^)]*\)/gu
const LINK = /\[([^\]]*)\]\([^)]*\)/gu
const STRONG = /\*\*([\s\S]+?)\*\*/gu
const EMPHASIS = /__([\s\S]+?)__/gu
const CODE = /`+([^`]+)`+/gu
const DANGLING_BRACKET = /\[(?![^\]]*\])/gu

function isSpaceCode(code: number): boolean {
  return (
    code === 32 ||
    (code >= 9 && code <= 13) ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  )
}

function lineStartsFence(text: string, from: number, to: number): boolean {
  let at = from
  while (at < to && isSpaceCode(text.charCodeAt(at))) at += 1
  const marker = text.charCodeAt(at)
  if (at >= to || (marker !== 96 && marker !== 126)) return false
  let count = 0
  while (at < to && text.charCodeAt(at) === marker) {
    count += 1
    at += 1
  }
  return count >= 3
}

function insideFence(text: string, at: number): boolean {
  let open = false
  let from = 0

  for (;;) {
    const end = text.indexOf('\n', from)
    const complete = end >= 0 && end < at
    const lineEnd = complete ? end : at

    if (lineStartsFence(text, from, lineEnd)) open = !open

    if (!complete) return open

    from = end + 1
  }
}

function isBoundaryCandidate(code: number): boolean {
  return (
    code === 10 || code === 0x3002 || code === 0xff01 || code === 0xff1f || code === 33 || code === 63 || code === 46
  )
}

const isSpace = (ch: string | undefined): boolean => ch !== undefined && isSpaceCode(ch.charCodeAt(0))

function skipSpace(text: string, from: number): number | null {
  for (let at = from; at < text.length; at += 1) {
    if (!isSpace(text[at])) return at
  }

  return null
}

function swallowClosers(text: string, from: number): number {
  let at = from

  while (at < text.length && CLOSERS.has(text[at] ?? '')) {
    at += 1
  }

  return at
}

function spacedStart(text: string, at: number): number | null {
  const after = swallowClosers(text, at + 1)

  return isSpace(text[after]) ? skipSpace(text, after) : null
}

function wordBefore(text: string, at: number): string {
  let from = at

  while (from > 0 && /[A-Za-z.]/u.test(text[from - 1] ?? '')) {
    from -= 1
  }

  return text.slice(from, at)
}

function isPeriodBoundary(text: string, at: number): boolean {
  if (text[at - 1] === '.') return false

  const word = wordBefore(text, at)

  if (ABBREVIATIONS.has(word.toLowerCase())) return false

  return !(word.length === 1 && /[A-Z]/u.test(word))
}

function boundaryAfter(text: string, at: number): number | null {
  const ch = text[at]

  if (ch === '\n') return skipSpace(text, at + 1)
  if (ch === '。' || ch === '！' || ch === '？') return skipSpace(text, swallowClosers(text, at + 1))
  if (ch === '!' || ch === '?') return spacedStart(text, at)
  if (ch === '.' && isPeriodBoundary(text, at)) return spacedStart(text, at)

  return null
}

function surrogateSafe(text: string, at: number): number {
  const code = text.charCodeAt(at - 1)
  const highSurrogate = code >= 0xd800 && code <= 0xdbff

  return highSurrogate ? at + 1 : at
}

function softCut(text: string, start: number): number {
  const limit = Math.min(start + MAX_SENTENCE_CHARS, text.length)
  const from = start + SOFT_MIN_CHARS

  if (from < limit) {
    const window = text.slice(from, limit)

    for (let at = window.length - 1; at >= 0; at -= 1) {
      const ch = window[at] ?? ''

      if (isSpace(ch) || SOFT_BREAKS.has(ch)) {
        const cut = from + at + 1
        const next = skipSpace(text, cut)

        return next === null ? limit : next
      }
    }
  }

  return surrogateSafe(text, limit)
}

function softStart(text: string, hard: number, end: number): number {
  let start = hard

  while (end - start > MAX_SENTENCE_CHARS) {
    const cut = softCut(text, start)

    if (cut <= start || cut >= end) return start

    start = cut
  }

  return start
}

function lastSentenceStart(text: string, end: number): number {
  const floor = Math.max(0, end - BACKSCAN_LIMIT)
  let hard = -1

  for (let at = end - 1; at >= floor; at -= 1) {
    if (!isBoundaryCandidate(text.charCodeAt(at))) continue
    const start = boundaryAfter(text, at)

    if (start !== null && start < end) {
      hard = start
      break
    }
  }

  if (hard < 0) {
    hard = floor === 0 ? 0 : Math.floor((end - 1) / MAX_SENTENCE_CHARS) * MAX_SENTENCE_CHARS
  }

  return softStart(text, hard, end)
}

interface Step {
  readonly key: string
  readonly text: string
  readonly start: number
}

function walkBack(text: string, cursor: number): Step | null {
  let at = cursor

  for (let hops = 0; hops < MAX_HOPS; hops += 1) {
    const start = lastSentenceStart(text, at)

    if (start >= at) return null

    const said = stripThoughtMarkup(text.slice(start, at))

    if (said !== '' && !insideFence(text, start)) return { key: String(start), text: said, start }

    at = start

    if (at === 0) return null
  }

  return null
}

export function stripThoughtMarkup(sentence: string): string {
  const text = sentence.trim()

  if (FENCE.test(text)) return ''

  return text
    .replace(LINE_MARKER, '')
    .replace(IMAGE, '$1')
    .replace(LINK, '$1')
    .replace(STRONG, '$1')
    .replace(EMPHASIS, '$1')
    .replace(CODE, '$1')
    .replace(DANGLING_BRACKET, '')
    .trim()
}

export function readThoughtSentence(raw: string): ThoughtSentences {
  const text = raw.includes('\r') ? raw.replaceAll(/\r\n?/gu, '\n') : raw

  if (text.trim() === '') return { current: EMPTY, previous: null }

  const head = walkBack(text, text.length)

  if (head === null) return { current: EMPTY, previous: null }

  const before = walkBack(text, head.start)

  return {
    current: { key: head.key, text: head.text },
    previous: before === null ? null : { key: before.key, text: before.text },
  }
}
