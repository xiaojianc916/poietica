import type { AgentEvent, TranscriptTask } from '@poietica/runtime/model'
import { taskEvent } from './events'

export interface AsyncJobRow {
  readonly id: string
  readonly type: string
  readonly status: string
  readonly label?: string
  readonly command?: string
  readonly startTime?: number
  readonly endTime?: number
}

const JOB_TASK_PREFIX = 'job:'

export function jobTaskId(jobId: string): string {
  return JOB_TASK_PREFIX + jobId
}

export function jobIdOf(taskId: string): string | null {
  return taskId.startsWith(JOB_TASK_PREFIX) && taskId.length > JOB_TASK_PREFIX.length
    ? taskId.slice(JOB_TASK_PREFIX.length)
    : null
}

function kindOf(type: string): TranscriptTask['kind'] | null {
  if (type === 'bash') return 'shell'
  if (type === 'eval') return 'tool'
  return null
}

function stateOf(status: string): TranscriptTask['state'] | null {
  switch (status) {
    case 'running':
      return 'running'
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'cancelled':
      return 'killed'
    default:
      return null
  }
}

export function rowsOf(snapshot: unknown): readonly AsyncJobRow[] {
  if (typeof snapshot !== 'object' || snapshot === null) return []
  const { running, recent } = snapshot as { readonly running?: unknown; readonly recent?: unknown }
  const rows: AsyncJobRow[] = []
  for (const list of [running, recent]) {
    if (!Array.isArray(list)) continue
    for (const entry of list) {
      const row = rowOf(entry)
      if (row !== null) rows.push(row)
    }
  }
  return rows
}

function rowOf(entry: unknown): AsyncJobRow | null {
  if (typeof entry !== 'object' || entry === null) return null
  const raw = entry as Record<string, unknown>
  if (typeof raw.id !== 'string' || raw.id === '' || typeof raw.type !== 'string' || typeof raw.status !== 'string') {
    return null
  }
  return {
    id: raw.id,
    type: raw.type,
    status: raw.status,
    ...(typeof raw.label === 'string' && raw.label !== '' ? { label: raw.label } : {}),
    ...(typeof raw.command === 'string' && raw.command !== '' ? { command: raw.command } : {}),
    ...(typeof raw.startTime === 'number' ? { startTime: raw.startTime } : {}),
    ...(typeof raw.endTime === 'number' ? { endTime: raw.endTime } : {}),
  }
}

export class BackgroundJobLedger {
  private readonly tasksById = new Map<string, TranscriptTask>()

  constructor(private readonly now: () => number = Date.now) {}

  get tasks(): readonly TranscriptTask[] {
    return [...this.tasksById.values()]
  }

  get hasRunning(): boolean {
    for (const task of this.tasksById.values()) if (task.state === 'running') return true
    return false
  }

  reconcile(snapshot: unknown): AgentEvent[] {
    const ops: AgentEvent[] = []
    const seen = new Set<string>()
    for (const row of rowsOf(snapshot)) {
      const task = this.taskOf(row, seen)
      if (task !== null) ops.push(...this.commit(task))
    }
    for (const task of this.tasksById.values()) {
      if (task.state === 'running' && !seen.has(task.taskId)) {
        ops.push(...this.commit({ ...task, state: 'lost', stateReason: 'job_vanished' }))
      }
    }
    return ops
  }

  private taskOf(row: AsyncJobRow, seen: Set<string>): TranscriptTask | null {
    const kind = kindOf(row.type)
    const state = stateOf(row.status)
    if (kind === null || state === null) return null
    const taskId = jobTaskId(row.id)
    if (seen.has(taskId)) return null
    seen.add(taskId)
    const previous = this.tasksById.get(taskId)
    if (previous !== undefined && previous.state !== 'running') return null
    return {
      taskId,
      kind,
      state,
      detached: true,
      description: row.label ?? row.command ?? row.id,
      outputTail: previous?.outputTail ?? '',
      ...(row.startTime === undefined ? {} : { startedAt: new Date(row.startTime).toISOString() }),
      ...(row.endTime === undefined ? {} : { endedAt: new Date(row.endTime).toISOString() }),
    }
  }

  private commit(task: TranscriptTask): AgentEvent[] {
    const previous = this.tasksById.get(task.taskId)
    if (previous !== undefined && sameTask(previous, task)) return []
    this.tasksById.set(task.taskId, task)
    return [taskEvent(task, new Date(this.now()).toISOString())]
  }
}

function sameTask(left: TranscriptTask, right: TranscriptTask): boolean {
  return (
    left.state === right.state &&
    left.kind === right.kind &&
    left.description === right.description &&
    left.startedAt === right.startedAt &&
    left.endedAt === right.endedAt &&
    left.stateReason === right.stateReason
  )
}
