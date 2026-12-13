import type { Row, ToolRow } from './model'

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
  /** 这一组还在流：组头借思考句那一闪，或工具正在跑。 */
  readonly live: boolean
  /**
   * 组头要滚动显示的那句思考（最近一条还在流的思考；没有就是空串）。
   * 原版组头在思考流式时显示模型原话并滚动，落定后退回账目。
   */
  readonly thought: string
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
export function groupRows(rows: readonly Row[]): readonly TimelineRow[] {
  const out: TimelineRow[] = []
  let cursor = 0

  while (cursor < rows.length) {
    const row = rows[cursor]
    if (row === undefined) {
      cursor += 1
      continue
    }

    const flavor = flavorOf(row)
    if (flavor === undefined) {
      out.push(row)
      cursor += 1
      continue
    }

    const end = runEnd(rows, cursor, flavor, row.turn)
    const members = rows.slice(cursor, end)
    const tools = members.filter((member): member is ToolRow => member.kind === 'tool')
    const streamingThought = members.some((member) => member.kind === 'thinking' && member.streaming)
    /* 组头显示的那句思考：最近一条还在流的（没有就用最后一条思考）。 */
    const thoughts = members.filter((member) => member.kind === 'thinking')
    const thought = thoughts.at(-1)?.text ?? ''

    /* 纯思考：还在流就留一枚组头（一闪），流完整段丢掉。 */
    if (tools.length === 0) {
      if (streamingThought) {
        out.push({
          kind: 'group',
          key: `group:${row.key}`,
          family: PROCESS_FAMILY,
          tools: [],
          live: true,
          thought,
        })
      }
      cursor = end
      continue
    }

    /* 少于 LEAST 条且思考不在流：不成组，只留工具（落定的思考一并丢掉）。 */
    if (tools.length < LEAST && !streamingThought) {
      out.push(...tools)
      cursor = end
      continue
    }

    out.push({
      kind: 'group',
      key: `group:${row.key}`,
      family: groupFamily(tools),
      tools,
      live: streamingThought || tools.some((tool) => tool.state === 'running'),
      thought,
    })
    cursor = end
  }

  return out
}

/** 组头那一句：还在跑时报现场，落定后报账目（「读取 3 次，搜索 2 次」）。 */
export function groupSummary(group: ProcessGroup): string {
  if (group.tools.length === 0) return '正在思考'
  const counts = new Map<string, number>()
  for (const tool of group.tools) {
    const label = verbOf(tool.name)
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts.entries()].map(([label, count]) => `${label} ${String(count)} 次`).join('，')
}

/* 组头账目里的动词（与 tool-line.ts 的 VERBS 同一批，只取并组会用到的那几个族）。 */
function verbOf(name: string): string {
  if (name === 'write' || name === 'edit' || name === 'apply_patch' || name === 'ast_edit') return '编辑'
  if (name === 'read') return '读取'
  if (name === 'grep' || name === 'search' || name === 'ast_grep' || name === 'web_search') return '搜索'
  if (name === 'glob' || name === 'find') return '查找'
  if (name === 'bash' || name === 'eval' || name === 'python' || name === 'js' || name === 'notebook') return '运行'
  if (name === 'fetch' || name === 'browser') return '访问'
  if (name === 'todo') return '更新任务清单'
  return name
}
