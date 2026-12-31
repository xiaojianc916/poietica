export type AnsiColor =
  { readonly kind: 'basic'; readonly index: number } | { readonly kind: 'rgb'; readonly css: string }

export interface AnsiRun {
  readonly text: string
  readonly color: AnsiColor | null
  readonly bold: boolean
  readonly dim: boolean
  readonly italic: boolean
  readonly underline: boolean
}

export interface AnsiLine {
  readonly runs: readonly AnsiRun[]
}

interface AnsiStyle {
  color: AnsiColor | null
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
}

interface Builder {
  readonly style: AnsiStyle
  readonly lines: AnsiLine[]
  runs: AnsiRun[]
  pending: string
}

const ESC = 0x1b
const BEL = 0x07
const ESC_CHAR = String.fromCharCode(ESC)
const CUBE = [0, 95, 135, 175, 215, 255] as const

function indexedColor(index: number): AnsiColor {
  if (index < 16) return { kind: 'basic', index: Math.max(0, index) }
  if (index < 232) {
    const cube = index - 16
    const red = CUBE[Math.floor(cube / 36)]!
    const green = CUBE[Math.floor((cube % 36) / 6)]!
    const blue = CUBE[cube % 6]!
    return { kind: 'rgb', css: `rgb(${String(red)}, ${String(green)}, ${String(blue)})` }
  }
  const level = 8 + (Math.min(index, 255) - 232) * 10
  return { kind: 'rgb', css: `rgb(${String(level)}, ${String(level)}, ${String(level)})` }
}

function clampByte(value: number): number {
  return Math.min(255, Math.max(0, value))
}

function rgbColor(red: number, green: number, blue: number): AnsiColor {
  return { kind: 'rgb', css: `rgb(${String(clampByte(red))}, ${String(clampByte(green))}, ${String(clampByte(blue))})` }
}

function applySimpleCode(style: AnsiStyle, code: number): void {
  switch (code) {
    case 0:
      style.color = null
      style.bold = false
      style.dim = false
      style.italic = false
      style.underline = false
      return
    case 1:
      style.bold = true
      return
    case 2:
      style.dim = true
      return
    case 3:
      style.italic = true
      return
    case 4:
      style.underline = true
      return
    case 22:
      style.bold = false
      style.dim = false
      return
    case 23:
      style.italic = false
      return
    case 24:
      style.underline = false
      return
    case 39:
      style.color = null
      return
    default:
      break
  }
  if (code >= 30 && code <= 37) style.color = { kind: 'basic', index: code - 30 }
  else if (code >= 90 && code <= 97) style.color = { kind: 'basic', index: code - 90 + 8 }
}

function applyExtendedColor(style: AnsiStyle, params: readonly number[], at: number): number {
  const mode = params[at + 1]
  if (mode === 5) {
    const value = params[at + 2]
    if (value !== undefined) style.color = indexedColor(value)
    return 2
  }
  if (mode === 2) {
    const red = params[at + 2]
    const green = params[at + 3]
    const blue = params[at + 4]
    if (red !== undefined && green !== undefined && blue !== undefined) style.color = rgbColor(red, green, blue)
    return 4
  }
  return 0
}

function applyParam(style: AnsiStyle, params: readonly number[], at: number): number {
  const code = params[at]!
  if (code === 38) return applyExtendedColor(style, params, at)
  applySimpleCode(style, code)
  return 0
}

function applySgr(style: AnsiStyle, params: readonly number[]): void {
  let at = 0
  while (at < params.length) {
    at += applyParam(style, params, at) + 1
  }
}

function parseParams(body: string): number[] {
  if (body === '') return [0]
  return body.split(';').map((part) => {
    const value = Number.parseInt(part, 10)
    return Number.isFinite(value) ? value : 0
  })
}

function sameStyle(run: AnsiRun, style: AnsiStyle): boolean {
  return (
    run.color === style.color &&
    run.bold === style.bold &&
    run.dim === style.dim &&
    run.italic === style.italic &&
    run.underline === style.underline
  )
}

function appendPending(builder: Builder): void {
  const { pending, style, runs } = builder
  if (pending === '') return
  const last = runs.at(-1)
  if (last !== undefined && sameStyle(last, style)) {
    runs[runs.length - 1] = { ...last, text: last.text + pending }
  } else {
    runs.push({
      text: pending,
      color: style.color,
      bold: style.bold,
      dim: style.dim,
      italic: style.italic,
      underline: style.underline,
    })
  }
  builder.pending = ''
}

function endLine(builder: Builder): void {
  appendPending(builder)
  builder.lines.push({ runs: builder.runs })
  builder.runs = []
}

function findCsiEnd(text: string, from: number): number {
  let end = from
  while (end < text.length) {
    const byte = text.charCodeAt(end)
    if (byte >= 0x40 && byte <= 0x7e) return end
    end += 1
  }
  return -1
}

function findOscEnd(text: string, from: number): number {
  let end = from
  while (end < text.length) {
    const code = text.charCodeAt(end)
    if (code === BEL) return end + 1
    if (code === ESC && text[end + 1] === '\\') return end + 2
    end += 1
  }
  return end
}

function consumeEscape(builder: Builder, text: string, at: number): number {
  const next = text[at + 1]
  if (next === '[') {
    const end = findCsiEnd(text, at + 2)
    if (end === -1) return text.length
    if (text[end] === 'm') {
      appendPending(builder)
      applySgr(builder.style, parseParams(text.slice(at + 2, end)))
    }
    return end + 1
  }
  if (next === ']') return findOscEnd(text, at + 2)
  return at + 2
}

function consumePlain(builder: Builder, text: string, at: number, code: number): number {
  if (code === 0x0d || (code < 0x20 && code !== 0x09)) return at + 1
  builder.pending += text[at]!
  return at + 1
}

export function hasAnsi(text: string): boolean {
  return text.includes(`${ESC_CHAR}[`)
}

export function parseAnsi(text: string): readonly AnsiLine[] {
  const builder: Builder = {
    style: { color: null, bold: false, dim: false, italic: false, underline: false },
    lines: [],
    runs: [],
    pending: '',
  }
  let at = 0
  while (at < text.length) {
    const code = text.charCodeAt(at)
    if (code === ESC) at = consumeEscape(builder, text, at)
    else if (code === 0x0a) {
      endLine(builder)
      at += 1
    } else at = consumePlain(builder, text, at, code)
  }
  if (builder.pending !== '' || builder.runs.length > 0) endLine(builder)
  return builder.lines
}
