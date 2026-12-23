export type PreviewKind = 'markdown' | 'csv' | 'tsv' | 'html' | 'text'

export const TABLE_MAX_ROWS = 500
export const TABLE_MAX_COLUMNS = 64

export interface DelimitedTable {
  readonly header: readonly string[]
  readonly rows: readonly (readonly string[])[]
  readonly truncated: boolean
}

export type DocumentLink =
  | { readonly kind: 'external'; readonly url: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'ignore' }

function baseNameOf(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}

function extensionOf(path: string): string {
  const base = baseNameOf(path).toLowerCase()
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot + 1)
}

export function previewKindOf(path: string): PreviewKind {
  const extension = extensionOf(path)
  if (extension === 'md' || extension === 'markdown' || extension === 'mdx') return 'markdown'
  if (extension === 'csv') return 'csv'
  if (extension === 'tsv' || extension === 'tab') return 'tsv'
  if (extension === 'html' || extension === 'htm') return 'html'
  return 'text'
}

interface DelimitedState {
  readonly rows: string[][]
  row: string[]
  field: string
  quoted: boolean
  truncated: boolean
  done: boolean
}

function createState(): DelimitedState {
  return { rows: [], row: [], field: '', quoted: false, truncated: false, done: false }
}

function finishField(state: DelimitedState): void {
  if (state.row.length < TABLE_MAX_COLUMNS) state.row.push(state.field)
  else state.truncated = true
  state.field = ''
}

function finishRow(state: DelimitedState): void {
  finishField(state)
  if (state.rows.length >= TABLE_MAX_ROWS) {
    state.truncated = true
    state.done = true
    state.row = []
    return
  }
  state.rows.push(state.row)
  state.row = []
}

function feedQuoted(state: DelimitedState, body: string, at: number): number {
  const char = body[at]!
  if (char !== '"') {
    state.field += char
    return at + 1
  }
  if (body[at + 1] === '"') {
    state.field += '"'
    return at + 2
  }
  state.quoted = false
  return at + 1
}

function feedUnquoted(state: DelimitedState, body: string, at: number, delimiter: string): number {
  const char = body[at]!
  if (char === '"' && state.field === '') {
    state.quoted = true
    return at + 1
  }
  if (char === delimiter) {
    finishField(state)
    return at + 1
  }
  if (char === '\n') {
    finishRow(state)
    return at + 1
  }
  if (char === '\r') {
    finishRow(state)
    return body[at + 1] === '\n' ? at + 2 : at + 1
  }
  state.field += char
  return at + 1
}

export function parseDelimited(text: string, delimiter: string): DelimitedTable {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const state = createState()
  let at = 0
  while (at < body.length && !state.done) {
    at = state.quoted ? feedQuoted(state, body, at) : feedUnquoted(state, body, at, delimiter)
  }
  const leftover = state.field !== '' || state.row.length > 0
  if (leftover && !state.done) finishRow(state)
  else if (leftover) state.truncated = true
  const header = state.rows[0] ?? []
  return { header, rows: state.rows.slice(1), truncated: state.truncated }
}

export function resolveDocumentLink(raw: string, fromPath: string): DocumentLink {
  const text = raw.trim()
  if (text === '' || text.startsWith('#')) return { kind: 'ignore' }
  if (/^(?:https?|mailto):/iu.test(text)) return { kind: 'external', url: text }
  if (/^[a-z][a-z0-9+.-]*:/iu.test(text) && !/^[a-z]:[\\/]/iu.test(text)) return { kind: 'ignore' }
  const clean = text
    .split('#')[0]!
    .replace(/:\d+(?::\d+)?$/u, '')
    .replaceAll('\\', '/')
  if (clean === '') return { kind: 'ignore' }
  if (clean.startsWith('/')) return { kind: 'file', path: clean.replace(/^\/+/u, '') }
  const segments = fromPath.replaceAll('\\', '/').split('/')
  segments.pop()
  for (const part of clean.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') segments.pop()
    else segments.push(part)
  }
  const path = segments.join('/')
  return path === '' ? { kind: 'ignore' } : { kind: 'file', path }
}
