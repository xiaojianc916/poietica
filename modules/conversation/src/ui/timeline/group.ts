import type { Row, ThinkingRow, ToolRow } from './model'
import { isInlineContentRow } from './visibility'

const LEAST = 2

const THOUGHT = 'thought'
const PROCESS_FAMILY = 'process'

export interface ProcessGroup {
  readonly kind: 'group'
  readonly key: string
  readonly family: string
  readonly tools: readonly ToolRow[]
  readonly live: boolean
  readonly liveThought: ThinkingRow | null
  readonly liveTool: ToolRow | null
}

export type TimelineRow = Row | ProcessGroup

export function isGroup(row: TimelineRow): row is ProcessGroup {
  return row.kind === 'group'
}

const BY_NAME: Readonly<Record<string, string>> = {
  apply_patch: 'edit',
  ast_edit: 'edit',
  edit: 'edit',
  write: 'edit',
  ast_grep: PROCESS_FAMILY,
  find: PROCESS_FAMILY,
  glob: PROCESS_FAMILY,
  grep: PROCESS_FAMILY,
  search: PROCESS_FAMILY,
  bash: PROCESS_FAMILY,
  eval: PROCESS_FAMILY,
  js: PROCESS_FAMILY,
  notebook: PROCESS_FAMILY,
  python: PROCESS_FAMILY,
  read: PROCESS_FAMILY,
  fetch: 'web',
  web_search: 'web',
  browser: 'computer',
  computer: 'computer',
  learn: 'skill',
  manage_skill: 'skill',
  memory_edit: 'memory',
  recall: 'memory',
  reflect: 'memory',
  retain: 'memory',
  rewind: 'checkpoint',
  checkpoint: 'checkpoint',
  todo: 'todo',
}

function familyOfTool(name: string): string {
  const lower = name.toLowerCase()
  if (lower.startsWith('mcp__')) {
    const server = lower.slice('mcp__'.length).split('__')[0] ?? ''
    if (server !== '') return `mcp:${server}`
  }
  if (lower.startsWith('browser_')) return 'computer'
  return BY_NAME[lower] ?? `tool:${lower}`
}

function flavorOf(row: Row): string | undefined {
  if (row.kind === 'thinking') return THOUGHT
  if (row.kind !== 'tool') return undefined
  if (row.name === 'delegate' || row.name === 'task') return undefined
  if (isInlineContentRow(row)) return undefined
  return familyOfTool(row.name)
}

function continuesGroup(next: Row, held: string): boolean {
  const nextFlavor = flavorOf(next)
  if (nextFlavor === undefined) return false
  if (nextFlavor === THOUGHT || held === THOUGHT) return true
  return nextFlavor === held
}

function runEnd(rows: readonly Row[], start: number, flavor: string, turn: number): number {
  let held = flavor
  let end = start + 1
  while (end < rows.length) {
    const next = rows[end]
    if (next === undefined || next.turn !== turn || !continuesGroup(next, held)) break
    if (held === THOUGHT) {
      const adopted = flavorOf(next)
      if (adopted !== undefined && adopted !== THOUGHT) held = adopted
    }
    end += 1
  }
  return end
}

function groupFamily(tools: readonly ToolRow[]): string {
  const head = tools[0]
  return head === undefined ? PROCESS_FAMILY : familyOfTool(head.name)
}

function runTools(rows: readonly Row[], start: number, end: number): ToolRow[] {
  const tools: ToolRow[] = []
  for (let at = start; at < end; at += 1) {
    const member = rows[at]
    if (member?.kind === 'tool') tools.push(member)
  }
  return tools
}

function runLiveMember(rows: readonly Row[], start: number, end: number): Row | undefined {
  for (let at = end - 1; at >= start; at -= 1) {
    const member = rows[at]
    if (member === undefined) continue
    if (member.kind === 'thinking' && member.streaming) return member
    if (member.kind === 'tool' && member.state === 'running') return member
  }
  return undefined
}

function runStreamingThought(rows: readonly Row[], start: number, end: number): boolean {
  for (let at = start; at < end; at += 1) {
    const member = rows[at]
    if (member?.kind === 'thinking' && member.streaming) return true
  }
  return false
}

function sameMembers(held: ProcessGroup, tools: readonly ToolRow[], liveMember: Row | undefined): boolean {
  if (held.tools.length !== tools.length) return false
  for (let at = 0; at < tools.length; at += 1) {
    if (held.tools[at] !== tools[at]) return false
  }
  const liveThought = liveMember?.kind === 'thinking' ? liveMember : null
  const liveTool = liveMember?.kind === 'tool' ? liveMember : null
  return held.liveThought === liveThought && held.liveTool === liveTool
}

function grouped(
  row: Row,
  tools: readonly ToolRow[],
  liveMember: Row | undefined,
  reuse: Map<string, ProcessGroup> | undefined,
): ProcessGroup {
  const key = `group:${row.key}`
  const held = reuse?.get(key)
  if (held !== undefined && sameMembers(held, tools, liveMember)) return held
  const next: ProcessGroup = {
    kind: 'group',
    key,
    family: tools.length === 0 ? PROCESS_FAMILY : groupFamily(tools),
    tools,
    live: liveMember !== undefined,
    liveThought: liveMember?.kind === 'thinking' ? liveMember : null,
    liveTool: liveMember?.kind === 'tool' ? liveMember : null,
  }
  reuse?.set(key, next)
  return next
}

function foldRun(
  row: Row,
  rows: readonly Row[],
  start: number,
  end: number,
  reuse: Map<string, ProcessGroup> | undefined,
): ProcessGroup | readonly ToolRow[] | null {
  const tools = runTools(rows, start, end)
  const liveMember = runLiveMember(rows, start, end)
  if (tools.length === 0) return liveMember?.kind === 'thinking' ? grouped(row, [], liveMember, reuse) : null
  const streamingThought = runStreamingThought(rows, start, end)
  if (tools.length < LEAST && !streamingThought) return tools
  return grouped(row, tools, liveMember, reuse)
}

export function groupRows(rows: readonly Row[], reuse?: Map<string, ProcessGroup>): readonly TimelineRow[] {
  const out: TimelineRow[] = []
  let cursor = 0
  while (cursor < rows.length) {
    const row = rows[cursor]
    const flavor = row === undefined ? undefined : flavorOf(row)
    if (row === undefined || flavor === undefined) {
      if (row !== undefined) out.push(row)
      cursor += 1
      continue
    }
    const end = runEnd(rows, cursor, flavor, row.turn)
    const folded = foldRun(row, rows, cursor, end, reuse)
    if (folded === null) {
    } else if ('kind' in folded) out.push(folded)
    else out.push(...folded)
    cursor = end
  }
  return out
}

export function groupSummary(group: ProcessGroup): string {
  if (group.tools.length === 0) return '正在思考'
  const counts = new Map<string, { readonly say: string; readonly rank: number; count: number }>()
  for (const tool of group.tools) {
    const { id, say } = facetOf(tool.name)
    const held = counts.get(id)
    if (held !== undefined) held.count += 1
    else counts.set(id, { count: 1, say, rank: FACET_ORDER.indexOf(id) })
  }
  return [...counts.values()]
    .sort((left, right) => left.rank - right.rank)
    .map((entry) => entry.say.replace('{n}', String(entry.count)))
    .join('，')
}

const FACET_ORDER = ['read', 'search', 'execute', 'web_search', 'fetch', 'edit', 'write', 'browser', 'computer', 'todo']

const FACET_COPY: Readonly<Record<string, string>> = {
  read: '读取 {n} 个文件',
  search: '搜索 {n} 次',
  execute: '运行 {n} 条命令',
  web_search: '搜索网络 {n} 次',
  fetch: '抓取 {n} 个网页',
  edit: '编辑 {n} 处',
  write: '写入 {n} 个文件',
  browser: '操作浏览器 {n} 次',
  computer: '操作电脑 {n} 次',
  todo: '更新任务清单 {n} 次',
}

function facetOf(name: string): { readonly id: string; readonly say: string } {
  let id = name.startsWith('browser_') ? 'browser' : name
  if (name === 'grep' || name === 'search' || name === 'ast_grep' || name === 'glob' || name === 'find') id = 'search'
  else if (name === 'bash' || name === 'eval' || name === 'python' || name === 'js' || name === 'notebook')
    id = 'execute'
  else if (name === 'edit' || name === 'apply_patch' || name === 'ast_edit') id = 'edit'
  else if (name === 'fetch') id = 'fetch'
  const say = FACET_COPY[id] ?? `${name} {n} 次`
  return { id, say }
}
