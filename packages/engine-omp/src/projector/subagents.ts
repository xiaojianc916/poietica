import type { AgentEvent, TranscriptTask } from '@poietica/runtime/model'
import { taskEvent } from './events'

import { recordOf } from './wire'

export interface SubagentLifecycleFrame {
  readonly id: string
  readonly description?: string
  readonly status?: string
  readonly detached?: boolean
}

export interface SubagentProgressFrame {
  readonly task?: string
  readonly assignment?: string
  readonly detached?: boolean
  readonly progress: {
    readonly id: string
    readonly status?: string
    readonly description?: string
    readonly lastIntent?: string
    readonly recentOutput?: readonly string[]
    readonly resolvedModel?: string
    readonly resolvedThinkingLevel?: string
  }
}

function stringOf(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

const ASSIGNMENT_PREAMBLE = /^\s*Complete\s+assignment\s+thoroughly\s*:\s*/i

function singleLine(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const line = value.replace(/\s+/g, ' ').trim()
  return line === '' ? undefined : line
}

function taskSummary(assignment: string | undefined, task: string | undefined): string | undefined {
  const brief = singleLine(assignment)
  if (brief !== undefined) return brief
  return task === undefined ? undefined : singleLine(task.replace(ASSIGNMENT_PREAMBLE, ''))
}

export function lifecycleFrameOf(data: unknown): SubagentLifecycleFrame | null {
  const frame = recordOf(data)
  const id = frame === null ? undefined : stringOf(frame, 'id')
  if (frame === null || id === undefined) return null
  const description = stringOf(frame, 'description')
  const status = stringOf(frame, 'status')
  return {
    id,
    ...(description === undefined ? {} : { description }),
    ...(status === undefined ? {} : { status }),
    ...(frame.detached === true ? { detached: true } : {}),
  }
}

export function progressFrameOf(data: unknown): SubagentProgressFrame | null {
  const frame = recordOf(data)
  const progress = frame === null ? null : recordOf(frame.progress)
  const id = progress === null ? undefined : stringOf(progress, 'id')
  if (frame === null || progress === null || id === undefined) return null
  const status = stringOf(progress, 'status')
  const description = stringOf(progress, 'description')
  const lastIntent = stringOf(progress, 'lastIntent')
  const resolvedModel = stringOf(progress, 'resolvedModel')
  const resolvedThinkingLevel = stringOf(progress, 'resolvedThinkingLevel')
  const recentOutput = Array.isArray(progress.recentOutput)
    ? progress.recentOutput.filter((line): line is string => typeof line === 'string')
    : undefined
  const task = stringOf(frame, 'task')
  const assignment = stringOf(frame, 'assignment')
  return {
    ...(task === undefined ? {} : { task }),
    ...(assignment === undefined ? {} : { assignment }),
    ...(frame.detached === true ? { detached: true } : {}),
    progress: {
      id,
      ...(status === undefined ? {} : { status }),
      ...(description === undefined ? {} : { description }),
      ...(lastIntent === undefined ? {} : { lastIntent }),
      ...(resolvedModel === undefined ? {} : { resolvedModel }),
      ...(resolvedThinkingLevel === undefined ? {} : { resolvedThinkingLevel }),
      ...(recentOutput === undefined ? {} : { recentOutput }),
    },
  }
}

export function taskStateOf(status: string | undefined): TranscriptTask['state'] | null {
  switch (status) {
    case 'started':
    case 'running':
      return 'running'
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'aborted':
      return 'killed'
    default:
      return null
  }
}

function isTerminal(state: TranscriptTask['state']): boolean {
  return state !== 'running'
}

export interface SubagentLedgerOptions {
  readonly now: () => number
}

export class SubagentLedger {
  private readonly tasksById = new Map<string, TranscriptTask>()

  constructor(private readonly o: SubagentLedgerOptions) {}

  get tasks(): readonly TranscriptTask[] {
    return [...this.tasksById.values()]
  }

  lifecycle(data: unknown): AgentEvent[] {
    const frame = lifecycleFrameOf(data)
    if (frame === null) return []
    const state = taskStateOf(frame.status)
    if (state === null) return []
    const previous = this.tasksById.get(frame.id)
    if (previous !== undefined && isTerminal(previous.state) && !isTerminal(state)) return []
    const stamp = new Date(this.o.now()).toISOString()
    const startedAt = previous?.startedAt ?? stamp
    return this.commit({
      taskId: frame.id,
      kind: 'subagent',
      state,
      detached: frame.detached === true,
      agentId: frame.id,
      description: singleLine(frame.description) ?? previous?.description ?? frame.id,
      outputTail: previous?.outputTail ?? '',
      startedAt,
      ...(isTerminal(state) ? { endedAt: stamp } : {}),
      ...(previous?.model === undefined ? {} : { model: previous.model }),
      ...(previous?.thinkingEffort === undefined ? {} : { thinkingEffort: previous.thinkingEffort }),
    })
  }

  progress(data: unknown): AgentEvent[] {
    const frame = progressFrameOf(data)
    const id = frame?.progress?.id
    if (frame === null || id === undefined) return []
    const previous = this.tasksById.get(id)
    const reported = frame.progress?.status === undefined ? null : taskStateOf(frame.progress.status)
    const state = previous?.state ?? reported ?? 'running'
    if (previous !== undefined && isTerminal(previous.state)) return []
    const output = frame.progress?.recentOutput
    const outputTail = Array.isArray(output) ? output.join('\n') : (previous?.outputTail ?? '')
    const description =
      singleLine(frame.progress?.description) ??
      singleLine(frame.progress?.lastIntent) ??
      taskSummary(frame.assignment, frame.task) ??
      previous?.description
    return this.commit({
      taskId: id,
      kind: 'subagent',
      state,
      detached: frame.detached === true || previous?.detached === true,
      agentId: id,
      description: description ?? previous?.description ?? id,
      outputTail,
      startedAt: previous?.startedAt ?? new Date(this.o.now()).toISOString(),
      ...(previous?.endedAt === undefined ? {} : { endedAt: previous.endedAt }),
      ...carried('model', frame.progress?.resolvedModel, previous?.model),
      ...carried('thinkingEffort', frame.progress?.resolvedThinkingLevel, previous?.thinkingEffort),
    })
  }

  private commit(task: TranscriptTask): AgentEvent[] {
    if (sameTask(this.tasksById.get(task.taskId), task)) return []
    this.tasksById.set(task.taskId, task)
    return [taskEvent(task, new Date(this.o.now()).toISOString())]
  }
}

function sameTask(left: TranscriptTask | undefined, right: TranscriptTask): boolean {
  if (left === undefined) return false
  return (
    left.state === right.state &&
    left.detached === right.detached &&
    left.description === right.description &&
    left.outputTail === right.outputTail &&
    left.startedAt === right.startedAt &&
    left.endedAt === right.endedAt &&
    left.model === right.model &&
    left.thinkingEffort === right.thinkingEffort &&
    left.error === right.error
  )
}

function carried(
  key: 'model' | 'thinkingEffort',
  reported: unknown,
  previous: string | undefined,
): Record<string, string> {
  if (typeof reported === 'string') return { [key]: reported }
  return previous === undefined ? {} : { [key]: previous }
}
