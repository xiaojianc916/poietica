import { agentTypeIn, delegateRowsOf, isDelegateCall } from './delegate'
import type { BackgroundTaskView, Row, SubagentView, TaskState, ToolRow } from './model'

/*
 * 状态条里的子代理行（照 `features/conversation/src/ui/status/agent-rows.ts`）：
 * 有生命周期帧就以它为准，否则退回时间线上的派发调用（老会话没有总线帧也能列出）。
 * 状态条只数它们、取三张脸，并把卡片交给右坞子代理通道打开。
 */

export interface AgentRow {
  readonly key: string
  readonly title: string
  readonly startedAt: number
  readonly endedAt?: number
  /** 通道地址：有它这一行才点得开（右坞子代理标签）。 */
  readonly agentId?: string
  /** 类型名（Scout / General Purpose）：脸的机身色只认它。 */
  readonly type?: string
  /** 终态行才有；运行中的退回调用行没有状态。 */
  readonly status?: TaskState
}

function delegateCallRows(call: ToolRow, status?: TaskState): AgentRow[] {
  const extra = status === undefined ? {} : { status }
  const listed = delegateRowsOf(call, [])
  if (listed.length === 0) return []
  const first = listed[0]
  if (listed.length === 1 && first !== undefined && first.agentId === '') {
    return [{ key: call.toolCallId, title: first.description, type: first.type, startedAt: 0, ...extra }]
  }
  return listed.map((row) => ({
    key: `${call.toolCallId}:${row.agentId}`,
    title: row.description,
    type: row.type,
    ...(row.agentId === '' ? {} : { agentId: row.agentId }),
    startedAt: 0,
    ...extra,
  }))
}

function isDelegateTool(row: Row): row is ToolRow {
  return row.kind === 'tool' && isDelegateCall(row)
}

function statusOfCall(call: ToolRow): TaskState | undefined {
  if (call.state === 'running') return undefined
  return call.state === 'error' ? 'failed' : 'completed'
}

function fallbackAgentRows(rows: readonly Row[]): {
  readonly ended: readonly AgentRow[]
  readonly running: readonly AgentRow[]
} {
  const ended: AgentRow[] = []
  const running: AgentRow[] = []
  for (const row of rows) {
    if (!isDelegateTool(row)) continue
    if (row.state === 'running') running.push(...delegateCallRows(row))
    else ended.push(...delegateCallRows(row, statusOfCall(row)))
  }
  return { ended, running }
}

function subagentRowOf(agent: SubagentView, rows: readonly Row[]): AgentRow {
  const type = agentTypeIn(rows, agent.agentId)
  return {
    key: agent.agentId,
    title: agent.description,
    agentId: agent.agentId,
    startedAt: agent.startedAt ?? 0,
    ...(agent.endedAt === undefined ? {} : { endedAt: agent.endedAt }),
    ...(type === undefined ? {} : { type }),
  }
}

export function agentRowsOf(
  subagents: readonly SubagentView[],
  rows: readonly Row[],
): { readonly ended: readonly AgentRow[]; readonly running: readonly AgentRow[] } {
  if (subagents.length === 0) return fallbackAgentRows(rows)

  const running: AgentRow[] = []
  const ended: AgentRow[] = []
  for (const agent of subagents) {
    const row = subagentRowOf(agent, rows)
    if (agent.status === 'running') running.push(row)
    else ended.push({ ...row, status: agent.status })
  }
  return { ended, running }
}

export interface StatusChipGit {
  readonly kind: 'git'
  readonly files: number
  readonly added: number
  readonly removed: number
}

export interface StatusChipTodos {
  readonly kind: 'todos'
  readonly done: number
  readonly total: number
}

export interface StatusChipRunning {
  readonly kind: 'running'
  readonly agents: readonly AgentRow[]
  readonly tasks: readonly BackgroundTaskView[]
  readonly count: number
}

export interface StatusChipEnded {
  readonly kind: 'ended'
  readonly agents: readonly AgentRow[]
}

export type StatusChip = StatusChipGit | StatusChipTodos | StatusChipRunning | StatusChipEnded

/*
 * 输入框上沿那排状态胶囊的事实：每件有内容的事各出一枚，全部为空就整排不挂载。
 * 顺序照原版：先报还剩多少事（待办），再报这一轮改了什么（Git），然后是在跑的资源，
 * 最后把已经结束的子代理收成一枚带脸的头像胶囊。
 */
export function statusChipsOf(input: {
  readonly git: StatusChipGit | undefined
  readonly todos: readonly { readonly status: string }[]
  readonly runningAgents: readonly AgentRow[]
  readonly endedAgents: readonly AgentRow[]
  readonly backgroundTasks: readonly BackgroundTaskView[]
}): readonly StatusChip[] {
  const chips: StatusChip[] = []

  if (input.todos.length > 0) {
    chips.push({
      kind: 'todos',
      done: input.todos.filter((item) => item.status === 'done').length,
      total: input.todos.length,
    })
  }

  /* 干净仓库不挂 Git 胶囊：与旧面板同一道门，0/0 不是内容。 */
  if (input.git !== undefined && input.git.added + input.git.removed > 0) {
    chips.push(input.git)
  }

  const runningTasks = input.backgroundTasks.filter((task) => task.status === 'running')
  const count = input.runningAgents.length + runningTasks.length
  if (count > 0) {
    chips.push({ kind: 'running', agents: input.runningAgents, tasks: runningTasks, count })
  }

  if (input.endedAgents.length > 0) {
    chips.push({ kind: 'ended', agents: input.endedAgents })
  }

  return chips
}
