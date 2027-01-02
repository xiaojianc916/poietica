import type { SubagentView, ToolRow } from './model'

export type AgentFaceStatus = 'pending' | 'running' | 'done' | 'failed'

export interface DelegateRow {
  readonly agentId: string
  readonly type: string
  readonly description: string
  readonly status: AgentFaceStatus | undefined
}

export function sayAgentType(name: string): string {
  return name
    .split('-')
    .join(' ')
    .split(' ')
    .map((word) => (word === '' ? word : `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`))
    .join(' ')
}

export function faceStatusOf(status: SubagentView['status'] | undefined): AgentFaceStatus | undefined {
  if (status === undefined) return undefined
  if (status === 'running') return 'running'
  if (status === 'completed') return 'done'
  return 'failed'
}

type Bag = Readonly<Record<string, unknown>>

function bag(value: unknown): Bag {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Bag) : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function taskAt(input: Bag, index: number): Bag | undefined {
  const list = input.tasks
  if (!Array.isArray(list)) return undefined
  const found = list[index]
  return typeof found === 'object' && found !== null ? bag(found) : undefined
}

function typeNameIn(input: Bag, index: number): string | undefined {
  return text(taskAt(input, index)?.agent) ?? text(input.agent)
}

function describedIn(input: Bag, index: number): string | undefined {
  const mine = taskAt(input, index)
  const said = text(mine === undefined ? (input.description ?? input.task) : (mine.description ?? mine.task))
  if (said === undefined) return undefined
  return singleLine(said.split(/\r?\n/, 1)[0])
}

function singleLine(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const line = value.replace(/\s+/g, ' ').trim()
  return line === '' ? undefined : line
}

export function delegateRowsOf(row: ToolRow, subagents: readonly SubagentView[]): readonly DelegateRow[] {
  const refs = row.agentRefs ?? []
  const input = bag(row.input)
  if (refs.length === 0) {
    return [
      {
        agentId: '',
        type: sayAgentType(typeNameIn(input, 0) ?? 'task'),
        description: describedIn(input, 0) ?? 'task',
        status: undefined,
      },
    ]
  }
  return refs.map((ref, index) => {
    const listed = subagents.find((one) => one.agentId === ref.agentId)
    const status = listed === undefined ? undefined : faceStatusOf(listed.status)
    return {
      agentId: ref.agentId,
      type: sayAgentType(typeNameIn(input, index) ?? ref.agentId),
      description: singleLine(listed?.description) ?? describedIn(input, index) ?? ref.agentId,
      status,
    }
  })
}

export function isDelegateCall(row: ToolRow): boolean {
  return (row.agentRefs?.length ?? 0) > 0 || row.name === 'task' || row.name === 'delegate'
}

export function agentTypeIn(rows: readonly { readonly kind: string }[], agentId: string): string | undefined {
  for (const row of rows) {
    if (row.kind !== 'tool') continue
    const hit = delegateRowsOf(row as ToolRow, []).find((one) => one.agentId === agentId)
    if (hit !== undefined && hit.agentId === agentId) return hit.type
  }
  return undefined
}

export function agentTypeOf(
  rows: readonly { readonly kind: string; readonly toolCallId?: string }[],
  agentId: string,
): string {
  return agentTypeIn(rows, agentId) ?? agentId
}
