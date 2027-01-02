const BREAK = '\uE000'
const DROPPED_BLOCKS = /<(script|style|head|template)\b[^>]*>[\s\S]*?<\/\1>/gi
const BLOCK_TAGS =
  'p|div|li|h[1-6]|legend|label|tr|thead|tbody|table|pre|fieldset|ul|ol|section|article|blockquote|header|footer|figcaption|figure'
const BLOCK_BREAK = new RegExp(`</?(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi')
const ANY_TAG = /<[^>]*>/g
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi
const SUMMARY_MAX = 60
const SKIPPED_INPUT_TYPES: ReadonlySet<string> = new Set(['hidden', 'submit', 'reset', 'button', 'image', 'file'])
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  middot: '·',
  times: '×',
  rarr: '→',
  larr: '←',
}

export function askFormText(input: unknown): string | null {
  if (typeof input === 'string') return htmlText(input)
  if (input === null || typeof input !== 'object') return null
  const html = Reflect.get(input, 'html')
  if (typeof html === 'string') return htmlText(html)
  const questions = Reflect.get(input, 'questions')
  return Array.isArray(questions) ? legacyQuestionsText(questions) : null
}

export function askFormSummary(input: unknown): string | undefined {
  const text = askFormText(input)
  if (text === null) return undefined
  const first = text.split(/\n+/)[0]?.trim() ?? ''
  if (first === '') return undefined
  return first.length > SUMMARY_MAX ? `${first.slice(0, SUMMARY_MAX - 1)}…` : first
}

function htmlText(html: string): string | null {
  const marked = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(DROPPED_BLOCKS, '')
    .replace(/<br\s*\/?>/gi, BREAK)
    .replace(/<input\b[^>]*>/gi, (tag) => inputText(tag))
    .replace(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi, textareaText)
    .replace(/<option\b[^>]*>/gi, (tag) => optionText(tag))
    .replace(/<\/option\s*>/gi, '')
    .replace(BLOCK_BREAK, BREAK)
    .replace(ANY_TAG, '')
  return linesOf(decodeEntities(marked))
}

function legacyQuestionsText(questions: readonly unknown[]): string | null {
  const lines = questions.flatMap(legacyQuestionLines)
  return lines.length === 0 ? null : lines.join('\n\n')
}

function legacyQuestionLines(raw: unknown): string[] {
  if (raw === null || typeof raw !== 'object') return []
  const question = stringOf(raw, 'question')
  if (question === undefined) return []
  const header = stringOf(raw, 'header')
  const options = Reflect.get(raw, 'options')
  return [
    ...(header === undefined ? [] : [header]),
    question,
    ...(Array.isArray(options) ? legacyOptionLines(options) : []),
  ]
}

function legacyOptionLines(options: readonly unknown[]): string[] {
  return options.flatMap((option) => {
    if (option === null || typeof option !== 'object') return []
    const label = stringOf(option, 'label')
    if (label === undefined) return []
    const description = stringOf(option, 'description')
    return [`○ ${label}${description === undefined ? '' : ` — ${description}`}`]
  })
}

function linesOf(text: string): string | null {
  const lines: string[] = []
  for (const segment of text.split(BREAK)) {
    const line = segment.replace(/\s+/g, ' ').trim()
    if (line !== '') lines.push(line)
  }
  return lines.length === 0 ? null : lines.join('\n\n')
}

function inputText(tag: string): string {
  const type = (attrOf(tag, 'type') ?? 'text').toLowerCase()
  if (type === 'radio') return hasAttr(tag, 'checked') ? '● ' : '○ '
  if (type === 'checkbox') return hasAttr(tag, 'checked') ? '☑ ' : '☐ '
  if (SKIPPED_INPUT_TYPES.has(type)) return ''
  const value = attrOf(tag, 'value')
  if (value !== undefined && value !== '') return `${value} `
  const placeholder = attrOf(tag, 'placeholder')
  return placeholder === undefined || placeholder === '' ? '' : `［${placeholder}］`
}

function optionText(tag: string): string {
  return `${BREAK}${hasAttr(tag, 'selected') ? '● ' : '○ '}`
}

function textareaText(_all: string, attrs: string, body: string): string {
  const text = body.trim()
  if (text !== '') return `${BREAK}${text}${BREAK}`
  const placeholder = attrOf(attrs, 'placeholder')
  return placeholder === undefined || placeholder === '' ? BREAK : `${BREAK}［${placeholder}］${BREAK}`
}

function attrOf(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, 'i').exec(tag)
  if (match === null) return undefined
  const found = match[1] ?? match[2] ?? match[3]
  return found === undefined ? undefined : decodeEntities(found)
}

function hasAttr(tag: string, name: string): boolean {
  return new RegExp(`(?:^|\\s)${name}(?=\\s|=|/|>|$)`, 'i').test(tag)
}

function decodeEntities(text: string): string {
  return text.replace(ENTITY, (all, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? all
  })
}

function stringOf(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const found = Reflect.get(value, key)
  return typeof found === 'string' && found.trim() !== '' ? found.trim() : undefined
}
