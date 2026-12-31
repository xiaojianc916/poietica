import { agentTypeIn, delegateRowsOf, isDelegateCall } from './delegate'
import type { BackgroundTaskView, Row, SubagentView, TaskState, ToolRow } from './model'

export interface AgentRow {
  readonly key: string
  readonly title: string
  readonly startedAt: number
  readonly endedAt?: number
  readonly agentId?: string
  readonly type?: string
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

export interface StatusChipTodo {
  readonly kind: 'todo'
  readonly done: number
  readonly total: number
}

export interface StatusChipGit {
  readonly kind: 'git'
  readonly files: number
  readonly added: number
  readonly removed: number
}

export interface StatusChipActivity {
  readonly kind: 'activity'
  readonly runningAgents: readonly AgentRow[]
  readonly runningTasks: readonly BackgroundTaskView[]
  readonly endedAgents: readonly AgentRow[]
  readonly endedTasks: readonly BackgroundTaskView[]
}

export type StatusChip = StatusChipTodo | StatusChipGit | StatusChipActivity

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
      kind: 'todo',
      done: input.todos.filter((item) => item.status === 'done').length,
      total: input.todos.length,
    })
  }

  if (input.git !== undefined && input.git.added + input.git.removed > 0) {
    chips.push(input.git)
  }

  const runningTasks = input.backgroundTasks.filter((task) => task.status === 'running')
  const endedTasks = input.backgroundTasks.filter((task) => task.status !== 'running')
  if (input.runningAgents.length + runningTasks.length + input.endedAgents.length + endedTasks.length > 0) {
    chips.push({
      kind: 'activity',
      runningAgents: input.runningAgents,
      runningTasks,
      endedAgents: input.endedAgents,
      endedTasks,
    })
  }

  return chips
}
