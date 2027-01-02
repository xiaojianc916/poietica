import { computeFile, diffStatOf, parseUnifiedPatch, patchOf } from '@poietica/git/diff'
import { hasAnsi } from './ansi-text'
import { askFormText } from './ask-form-text'
import type { ToolRow } from './model'

export interface ToolDiffFile {
  readonly path: string
  readonly patch: string
  readonly added: number
  readonly removed: number
}

export interface ToolImage {
  readonly data: string
  readonly mimeType: string
}

export type ToolShape = 'diff' | 'result' | 'flow' | 'tabs'

export interface ToolFacets {
  readonly shape: ToolShape
  readonly request: string | null
  readonly response: string | null
  readonly images: readonly ToolImage[]
  readonly diffs: readonly ToolDiffFile[]
  readonly patch: string | null
}

const RESULT_TOOLS: ReadonlySet<string> = new Set([
  'ast_grep',
  'browser',
  'computer',
  'context_notes',
  'debug',
  'fetch',
  'find',
  'generate_image',
  'glob',
  'grep',
  'intelligent_ui_preview',
  'learn',
  'lsp',
  'manage_skill',
  'memory_edit',
  'new_context',
  'read',
  'recall',
  'reflect',
  'search',
  'wait',
  'web_search',
])

const EDIT_TOOLS: ReadonlySet<string> = new Set(['apply_patch', 'ast_edit', 'edit'])

const CODE_LANGUAGES: Readonly<Record<string, string>> = {
  '.c': 'c',
  '.cpp': 'cpp',
  '.css': 'css',
  '.go': 'go',
  '.html': 'html',
  '.java': 'java',
  '.js': 'javascript',
  '.json': 'json',
  '.jsx': 'jsx',
  '.md': 'markdown',
  '.py': 'python',
  '.rs': 'rust',
  '.sh': 'bash',
  '.sql': 'sql',
  '.toml': 'toml',
  '.ts': 'typescript',
  '.tsx': 'tsx',
  '.yaml': 'yaml',
  '.yml': 'yaml',
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function given(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function railFor(body: string, floor: number): string {
  const runs = body.match(/`+/g)
  let longest = 0
  if (runs !== null) {
    for (const run of runs) longest = Math.max(longest, run.length)
  }
  return '`'.repeat(Math.max(floor, longest + 1))
}

function fenced(body: string, language: string): string {
  const rail = railFor(body, 3)
  return `${rail}${language}\n${body}\n${rail}`
}

function display(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw
  const head = raw.trim()
  if (!head.startsWith('{') && !head.startsWith('[')) return raw
  try {
    const parsed: unknown = JSON.parse(head)
    return typeof parsed === 'object' && parsed !== null ? parsed : raw
  } catch {
    return raw
  }
}

function prettyJson(value: unknown): string | undefined {
  try {
    return JSON.stringify(value, (_key, raw: unknown) => display(raw), 2)
  } catch {
    return undefined
  }
}

function isEmptyBag(value: object): boolean {
  return Array.isArray(value) ? value.length === 0 : Reflect.ownKeys(value).length === 0
}

function bagOf(bag: unknown): string | null {
  if (bag === undefined || bag === null) return null
  if (typeof bag === 'object' && isEmptyBag(bag)) return null
  const text = typeof bag === 'string' ? bag : prettyJson(bag)
  if (text === undefined || text === '') return null
  if (typeof bag === 'string') return fenced(text, looksJson(text) ? 'json' : 'text')
  return fenced(text, 'json')
}

function looksJson(text: string): boolean {
  const head = text.trim()
  if (!head.startsWith('{') && !head.startsWith('[')) return false
  try {
    JSON.parse(head)
    return true
  } catch {
    return false
  }
}

function languageOf(path: string): string {
  const dot = path.lastIndexOf('.')
  return dot === -1 ? 'text' : (CODE_LANGUAGES[path.slice(dot).toLowerCase()] ?? 'text')
}

function stringField(value: unknown, ...keys: readonly string[]): string | undefined {
  const record = objectOf(value)
  if (record === undefined) return undefined
  for (const key of keys) {
    const found = given(record[key])
    if (found !== undefined) return found
  }
  return undefined
}

function codeRequestOf(row: ToolRow): string | null {
  switch (row.name) {
    case 'ask':
      return askFormText(row.input) ?? bagOf(row.input)
    case 'bash':
      return commandRequestOf(row.input)
    case 'write':
      return writeRequestOf(row.input)
    case 'eval':
    case 'js':
    case 'notebook':
    case 'python':
      return scriptRequestOf(row.name, row.input)
    default:
      return bagOf(row.input)
  }
}

function commandRequestOf(input: unknown): string | null {
  const command = stringField(input, 'command', 'cmd')
  return command === undefined ? null : fenced(command, 'bash')
}

function writeRequestOf(input: unknown): string | null {
  const content = stringField(input, 'content')
  if (content === undefined) return null
  return fenced(content, languageOf(stringField(input, 'path', 'file_path') ?? ''))
}

function scriptRequestOf(name: string, input: unknown): string | null {
  const language = name === 'python' ? 'python' : 'javascript'
  const code = stringField(input, 'code')
  if (code !== undefined) return fenced(code, language)
  const cells = objectOf(input)?.cells
  if (!Array.isArray(cells)) return null
  const first = stringField(cells[0], 'code')
  return first === undefined ? null : fenced(first, language)
}

function outputTextOf(row: ToolRow, language: string): { text: string | null; images: ToolImage[] } {
  const error = given(row.error)
  if (error !== undefined) return { text: fenced(error, 'text'), images: [] }
  const output = row.output
  if (typeof output === 'string') {
    return { text: output === '' ? null : textPiece(output, language), images: [] }
  }
  const record = objectOf(output)
  if (record === undefined) return { text: null, images: [] }
  const blocks = record.content
  if (!Array.isArray(blocks)) return { text: bagOf(record), images: [] }
  return contentOutputOf(blocks, language)
}

function textPiece(text: string, language: string): string {
  return hasAnsi(text) ? text : fenced(text, looksJson(text) ? 'json' : language)
}

interface BlockOutput {
  readonly text?: string
  readonly image?: ToolImage
}

function contentOutputOf(blocks: readonly unknown[], language: string): { text: string | null; images: ToolImage[] } {
  const pieces: string[] = []
  const images: ToolImage[] = []
  for (const block of blocks) {
    const entry = blockOutputOf(block, language)
    if (entry.text !== undefined) pieces.push(entry.text)
    if (entry.image !== undefined) images.push(entry.image)
  }
  return { text: pieces.length === 0 ? null : pieces.join('\n\n'), images }
}

function blockOutputOf(block: unknown, language: string): BlockOutput {
  const entry = objectOf(block)
  if (entry === undefined) return {}
  if (entry.type === 'text') {
    const text = given(entry.text)
    return text === undefined ? {} : { text: textPiece(text, language) }
  }
  if (entry.type !== 'image') return {}
  const image = imageOf(entry)
  return image === undefined ? {} : { image }
}

function imageOf(block: Record<string, unknown>): ToolImage | undefined {
  const data = given(block.data)
  if (data === undefined) return undefined
  return { data, mimeType: given(block.mimeType) ?? 'image/png' }
}

function diffFilesOf(row: ToolRow): { diffs: ToolDiffFile[]; patch: string | null } {
  if (!EDIT_TOOLS.has(row.name)) return { diffs: [], patch: null }
  const details = objectOf(row.output)?.details
  const diffs = perFileDiffsOf(objectOf(details)?.perFileResults)
  if (diffs.length === 0) {
    const single = singleDiffOf(details, row.input)
    if (single !== undefined) diffs.push(single)
  }
  if (diffs.length > 0) return { diffs, patch: null }
  return { diffs: [], patch: stringField(details, 'diff') ?? stringField(row.input, 'input') ?? null }
}

function perFileDiffsOf(many: unknown): ToolDiffFile[] {
  if (!Array.isArray(many)) return []
  const diffs: ToolDiffFile[] = []
  for (const entry of many) {
    const file = diffFileOf(entry)
    if (file !== undefined) diffs.push(file)
  }
  return diffs
}

function diffFileOf(entry: unknown): ToolDiffFile | undefined {
  const path = stringField(entry, 'path')
  if (path === undefined) return undefined
  const oldText = stringField(entry, 'oldText')
  const newText = stringField(entry, 'newText')
  if (oldText !== undefined || newText !== undefined) return diffFileFromTexts(path, oldText ?? '', newText ?? '')
  const raw = stringField(entry, 'diff')
  return raw === undefined ? undefined : diffFileFromRaw(path, raw)
}

function singleDiffOf(details: unknown, input: unknown): ToolDiffFile | undefined {
  const path = stringField(details, 'path') ?? stringField(input, 'path', 'file_path')
  if (path === undefined) return undefined
  const oldText = stringField(details, 'oldText') ?? stringField(input, 'oldText', 'old_string')
  const newText = stringField(details, 'newText') ?? stringField(input, 'newText', 'new_string')
  if (oldText !== undefined || newText !== undefined) return diffFileFromTexts(path, oldText ?? '', newText ?? '')
  const raw = stringField(details, 'diff')
  return raw === undefined ? undefined : diffFileFromRaw(path, raw)
}

function diffFileFromTexts(path: string, oldText: string, newText: string): ToolDiffFile | undefined {
  if (oldText === newText) return undefined
  const stat = computeFile(path, oldText, newText).stat
  return { path, patch: patchOf(path, oldText, newText), added: stat.added, removed: stat.removed }
}

function diffFileFromRaw(path: string, raw: string): ToolDiffFile | undefined {
  if (raw.trim() === '') return undefined
  const headed = hasPatchHeader(raw)
  const patch = headed ? raw : `--- ${path}\n+++ ${path}\n${raw}`
  return { path, patch, ...rawDiffStatOf(raw, headed) }
}

const PATCH_HEADERS = ['diff --git ', 'Index: ', '--- ']

function hasPatchHeader(diff: string): boolean {
  return PATCH_HEADERS.some((header) => diff.startsWith(header))
}

function rawDiffStatOf(diff: string, headed: boolean): { readonly added: number; readonly removed: number } {
  let added = 0
  let removed = 0
  for (const line of diff.split('\n')) {
    if (headed && (line.startsWith('+++') || line.startsWith('---'))) continue
    if (line.startsWith('+')) added += 1
    else if (line.startsWith('-')) removed += 1
  }
  return { added, removed }
}

export function facetsOf(row: ToolRow): ToolFacets {
  const path = stringField(row.input, 'path', 'file_path') ?? ''
  const language = languageOf(path)
  const { diffs, patch } = diffFilesOf(row)
  if (diffs.length > 0 || patch !== null) {
    return { shape: 'diff', request: null, response: null, images: [], diffs, patch }
  }

  const output = outputTextOf(row, language)
  if (EDIT_TOOLS.has(row.name)) {
    return { shape: 'result', request: null, response: output.text, images: output.images, diffs, patch }
  }
  const request = codeRequestOf(row)
  if (request === null) {
    return { shape: 'result', request: null, response: output.text, images: output.images, diffs, patch }
  }
  if (RESULT_TOOLS.has(row.name)) {
    return { shape: 'result', request: null, response: output.text, images: output.images, diffs, patch }
  }
  const shape: ToolShape = isKnownTool(row.name) ? 'flow' : 'tabs'
  return { shape, request, response: output.text, images: output.images, diffs, patch }
}

function isKnownTool(name: string): boolean {
  return RESULT_TOOLS.has(name) || EDIT_TOOLS.has(name) || FLOW_TOOLS.has(name) || name.startsWith('browser_')
}

export function facetsDiffStatOf(facets: ToolFacets): { readonly added: number; readonly removed: number } | null {
  if (facets.diffs.length > 0) {
    let added = 0
    let removed = 0
    for (const file of facets.diffs) {
      added += file.added
      removed += file.removed
    }
    return { added, removed }
  }
  if (facets.patch === null) return null
  return diffStatOf(parseUnifiedPatch(facets.patch, false))
}

export function toolDiffStatOf(row: ToolRow): { readonly added: number; readonly removed: number } | null {
  return facetsDiffStatOf(facetsOf(row))
}

const FLOW_TOOLS: ReadonlySet<string> = new Set([
  'ask',
  'bash',
  'eval',
  'js',
  'notebook',
  'python',
  'todo',
  'task',
  'think',
  'write',
  'show_image',
])
