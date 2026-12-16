import type { Row, ThinkingRow, ToolRow } from './model'

/*
 * 把行折成「过程组」：思考从不单独上屏，只借过程组的组头一闪；阅读 / 搜索 / 运行命令合成一条 process 组。
 *
 * 照 features/conversation/src/ui/timeline/presentation.ts 的 groupIn / runEnd / continuesGroup 逐条搬过来，
 * 族判定照 conversation-kit 的 tool-family（从字形推族，不从 kind 推）。这里不跨包 import 那一份 ——
 * nsh 侧不依赖 React 依赖链，规则是纯映射，内联一份并注明出处。
 *
 * 三条与原版一致：
 * 1. 一段**纯思考**且还在流：留一枚组头（就是它那一闪）；流完整段消失。
 * 2. 成组只数工具，不数思考。工具少于 LEAST 条且思考不在流时不成组，退回单行。
 * 3. 派发（delegate）不并组：一次调用已摊成「一个子代理一行」，再套组头就是把子代理藏进第二层折叠。
 */

/** 少于这么多条工具不成组（原版的 LEAST）。 */
const LEAST = 2

const THOUGHT = 'thought'
const PROCESS_FAMILY = 'process'

export interface ProcessGroup {
  readonly kind: 'group'
  readonly key: string
  /** 'process' 是阅读 / 搜索 / 运行命令合成的那一条；其余是打头那条工具的族。 */
  readonly family: string
  /** 组里的工具行（不含思考 —— 思考只在组头一闪）。 */
  readonly tools: readonly ToolRow[]
  /** 这一组还有在动的成员。 */
  readonly live: boolean
  /** 倒着找到的最后一条还在动的成员（原版 liveMemberOf）：它在思考就借组头滚动显示，是工具就报那条调用。 */
  readonly liveThought: ThinkingRow | null
  readonly liveTool: ToolRow | null
}

export type TimelineRow = Row | ProcessGroup

export function isGroup(row: TimelineRow): row is ProcessGroup {
  return row.kind === 'group'
}

/*
 * 工具名 → 族 key（照 conversation-kit 的 tool-family 的 BY_GLYPH 表，按名字直接归族）。
 * 阅读 / 搜索 / 运行命令三种并成 process；相关性强的同族；其余只与同一个工具成组。
 */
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
  /* MCP：同一个服务的工具同族。 */
  if (lower.startsWith('mcp__')) {
    const server = lower.slice('mcp__'.length).split('__')[0] ?? ''
    if (server !== '') return `mcp:${server}`
  }
  return BY_NAME[lower] ?? `tool:${lower}`
}

/** 这一行能不能并进组（思考与工具；派发与别的行不成组）。 */
function flavorOf(row: Row): string | undefined {
  if (row.kind === 'thinking') return THOUGHT
  if (row.kind !== 'tool') return undefined
  if (row.name === 'delegate' || row.name === 'task') return undefined
  /* 智能界面自己就是内容（inline）：不并进过程组；失败的那次照常归过程。 */
  if (row.name === 'intelligent_ui' && row.state !== 'error') return undefined
  return familyOfTool(row.name)
}

function continuesGroup(next: Row, held: string): boolean {
  const nextFlavor = flavorOf(next)
  if (nextFlavor === undefined) return false
  if (nextFlavor === THOUGHT || held === THOUGHT) return true
  return nextFlavor === held
}

/** 从 start 开始，同轮同族一直并到哪一行为止（不含）。 */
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

/** 组头的族：打头那条工具定档；没有工具（纯思考）就是 process。 */
function groupFamily(tools: readonly ToolRow[]): string {
  const head = tools[0]
  return head === undefined ? PROCESS_FAMILY : familyOfTool(head.name)
}

/**
 * 行 → 可画的时序。过程组替换掉它那一段成员；落定的纯思考整段丢掉。
 * 封条、人的话、回答、提示原样留下。
 */
function liveMemberOf(members: readonly Row[]): Row | undefined {
  /* 原版 liveMemberOf：倒着找最后一条还在流或在飞的那一格；思考借组头说，工具让组头报它。 */
  for (let index = members.length - 1; index >= 0; index -= 1) {
    const member = members[index]
    if (member === undefined) continue
    if (member.kind === 'thinking' && member.streaming) return member
    if (member.kind === 'tool' && member.state === 'running') return member
  }
  return undefined
}

function grouped(row: Row, tools: readonly ToolRow[], liveMember: Row | undefined): ProcessGroup {
  return {
    kind: 'group',
    key: `group:${row.key}`,
    family: tools.length === 0 ? PROCESS_FAMILY : groupFamily(tools),
    tools,
    live: liveMember !== undefined,
    liveThought: liveMember?.kind === 'thinking' ? liveMember : null,
    liveTool: liveMember?.kind === 'tool' ? liveMember : null,
  }
}

/** 一段同族相邻成员最终画什么：纯思考在流就留组头；不足两条工具且不在思考就退回单条工具；否则成组。 */
function foldRun(row: Row, members: readonly Row[]): ProcessGroup | readonly ToolRow[] | null {
  const tools = members.filter((member): member is ToolRow => member.kind === 'tool')
  const liveMember = liveMemberOf(members)
  if (tools.length === 0) return liveMember?.kind === 'thinking' ? grouped(row, [], liveMember) : null
  const streamingThought = members.some((member) => member.kind === 'thinking' && member.streaming)
  if (tools.length < LEAST && !streamingThought) return tools
  return grouped(row, tools, liveMember)
}

export function groupRows(rows: readonly Row[]): readonly TimelineRow[] {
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
    const folded = foldRun(row, rows.slice(cursor, end))
    if (folded === null) {
      /* 落定的纯思考：整段消失。 */
    } else if ('kind' in folded) out.push(folded)
    else out.push(...folded)
    cursor = end
  }
  return out
}

/** 组头那一句：还在跑时报现场，落定后报账目（「读取 3 次，搜索 2 次」）。 */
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

/* 原版 sayFamilySummary 的账目口径（conversation-kit/tools/tool-intent.ts 的 FACET_COPY）。 */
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
  let id = name
  if (name === 'grep' || name === 'search' || name === 'ast_grep' || name === 'glob' || name === 'find') id = 'search'
  else if (name === 'bash' || name === 'eval' || name === 'python' || name === 'js' || name === 'notebook')
    id = 'execute'
  else if (name === 'edit' || name === 'apply_patch' || name === 'ast_edit') id = 'edit'
  else if (name === 'fetch') id = 'fetch'
  const say = FACET_COPY[id] ?? `${name} {n} 次`
  return { id, say }
}
