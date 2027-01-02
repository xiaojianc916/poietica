import type { ToolRow } from './model'

export type ToolGlyph =
  | 'browser'
  | 'bug'
  | 'clock'
  | 'code'
  | 'computer'
  | 'delegate'
  | 'device'
  | 'execute'
  | 'fetch'
  | 'github'
  | 'goal'
  | 'image'
  | 'learning'
  | 'memory'
  | 'other'
  | 'plugin'
  | 'question'
  | 'read'
  | 'search'
  | 'skill'
  | 'speech'
  | 'todo'
  | 'wand'
  | 'write'
  | 'yield'

const GLYPHS: Readonly<Record<string, ToolGlyph>> = {
  apply_patch: 'write',
  ask: 'question',
  ast_edit: 'write',
  ast_grep: 'search',
  bash: 'execute',
  browser: 'browser',
  checkpoint: 'github',
  computer: 'computer',
  context_notes: 'other',
  debug: 'bug',
  edit: 'write',
  eval: 'execute',
  fetch: 'fetch',
  find: 'search',
  generate_image: 'image',
  github: 'github',
  glob: 'search',
  goal: 'goal',
  grep: 'search',
  hub: 'delegate',
  ida: 'code',
  intelligent_ui: 'wand',
  intelligent_ui_chart: 'wand',
  intelligent_ui_preview: 'wand',
  js: 'execute',
  learn: 'learning',
  lsp: 'code',
  manage_skill: 'skill',
  memory_edit: 'memory',
  new_context: 'other',
  notebook: 'execute',
  propose: 'device',
  puppeteer: 'computer',
  python: 'execute',
  read: 'read',
  recall: 'memory',
  reflect: 'memory',
  reject: 'device',
  report_issue: 'device',
  report_tool_issue: 'device',
  resolve: 'device',
  retain: 'memory',
  rewind: 'github',
  search: 'search',
  security_scan: 'bug',
  show_image: 'image',
  task: 'delegate',
  think: 'other',
  todo: 'todo',
  tts: 'speech',
  vibe_kill: 'delegate',
  vibe_list: 'delegate',
  vibe_send: 'delegate',
  vibe_spawn: 'delegate',
  vibe_wait: 'delegate',
  wait: 'clock',
  web_search: 'fetch',
  write: 'write',
  yield: 'yield',
}

const SCHEME_GLYPHS: Readonly<Record<string, ToolGlyph>> = {
  agent: 'delegate',
  conflict: 'write',
  http: 'fetch',
  https: 'fetch',
  issue: 'github',
  mcp: 'plugin',
  memory: 'memory',
  pr: 'github',
  proc: 'execute',
  security: 'bug',
  skill: 'skill',
  xd: 'device',
}

const RESOURCE_SCHEMES: ReadonlySet<string> = new Set(['artifact', 'history', 'local', 'omp', 'rule', 'ssh', 'vault'])

const TRANSPORT_TOOLS: ReadonlySet<string> = new Set(['read', 'write'])

export function toolGlyphOf(name: string, scheme = ''): ToolGlyph {
  const lower = name.toLowerCase()

  if (lower.startsWith('browser_')) return 'browser'

  if (scheme === '' || !TRANSPORT_TOOLS.has(lower)) {
    return GLYPHS[lower] ?? 'plugin'
  }

  if (RESOURCE_SCHEMES.has(scheme)) {
    return GLYPHS[lower] ?? 'read'
  }

  return SCHEME_GLYPHS[scheme] ?? GLYPHS[lower] ?? 'plugin'
}

export const TOOL_GLYPH_ICON_NAMES = {
  browser: 'MousePointerClick',
  bug: 'Bug',
  clock: 'History',
  code: 'SquareCode',
  computer: 'Computer',
  delegate: 'ScanSearch',
  device: 'RotateCcw',
  execute: 'SquareTerminal',
  fetch: 'Globe',
  goal: 'Dartboard',
  image: 'Image',
  learning: 'BrainAi',
  memory: 'Brain',
  other: 'Layers',
  plugin: 'Unplug',
  question: 'CircleHelp',
  read: 'BookOpenText',
  search: 'Search',
  skill: 'Zap',
  speech: 'Mic',
  todo: 'ListTodo',
  wand: 'WandSparkles',
  write: 'Pencil',
  yield: 'CircleDotDashed',
} as const satisfies Record<Exclude<ToolGlyph, 'github'>, string>

export type ToolGlyphIconName = (typeof TOOL_GLYPH_ICON_NAMES)[Exclude<ToolGlyph, 'github'>]

function fieldOf(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object') return undefined
  return Reflect.get(value, key)
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function schemeFrom(value: string | undefined): string {
  if (value === undefined) return ''
  const cut = value.indexOf('://')
  return cut <= 0 ? '' : value.slice(0, cut).toLowerCase()
}

function schemeOf(row: Pick<ToolRow, 'input' | 'output'>): string {
  const details = fieldOf(row.output, 'details')
  const source = fieldOf(fieldOf(details, 'meta'), 'source')
  const path = stringOf(fieldOf(row.input, 'path')) ?? stringOf(fieldOf(details, 'resolvedPath'))
  const value = fieldOf(source, 'type') === 'internal' ? stringOf(fieldOf(source, 'value')) : path
  return schemeFrom(value)
}

export function toolGlyphOfRow(row: Pick<ToolRow, 'name' | 'input' | 'output'> | undefined): ToolGlyph {
  return row === undefined ? 'plugin' : toolGlyphOf(row.name, schemeOf(row))
}
