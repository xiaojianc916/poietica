import type { z } from 'zod'
import { agentTranscriptSnapshotSchema, transcriptOperationSchema as operationSchema } from './contract/schema'
import type { TurnId } from './model/ids'
import { itemId } from './model/item'
import { type AgentState, applyOperation, EMPTY_AGENT_STATE } from './ops/apply'
import type { AgentTranscriptSnapshot, AppendTarget, TranscriptOperation } from './ops/operation'

export type TranscriptPage = AgentTranscriptSnapshot
export type TimelineState = AgentState

export const transcriptPageSchema: z.ZodType<TranscriptPage> =
  agentTranscriptSnapshotSchema as unknown as z.ZodType<TranscriptPage>
export const transcriptOperationSchema: z.ZodType<TranscriptOperation> =
  operationSchema as unknown as z.ZodType<TranscriptOperation>

export class TranscriptGapError extends Error {
  override readonly name = 'TranscriptGapError'
  constructor(
    readonly target: AppendTarget | null,
    readonly expected: number,
    readonly got: number,
  ) {
    super(`时间线增量出现缺口：期望偏移 ${expected}，收到 ${got}`)
  }
}

export function emptyTimeline(): TimelineState {
  return EMPTY_AGENT_STATE
}

export function stateFromPage(page: TranscriptPage): TimelineState {
  return applyOperation(EMPTY_AGENT_STATE, { op: 'reset', agentId: 'local', snapshot: page }).state
}

export function pageFromState(state: TimelineState): TranscriptPage {
  return {
    items: state.items,
    tasks: [...state.tasks.values()],
    interactions: [...state.interactions.values()],
    attachments: [...state.attachments.values()],
    todos: [...state.todos.values()],
    prompts: [...state.prompts.values()],
    meta: state.meta,
    hasMoreOlder: state.hasMoreOlder,
  }
}

export function applyOps(state: TimelineState, ops: readonly TranscriptOperation[]): TimelineState {
  let next = state
  for (const op of ops) {
    const result = applyOperation(next, op)
    if (result.gap !== undefined) {
      throw new TranscriptGapError(op.op === 'append' ? op.target : null, result.gap.expected, result.gap.got)
    }
    if (result.changed) next = result.state
  }
  return next
}

export function prependOlder<P extends TranscriptPage>(current: P, older: TranscriptPage): P {
  const mergeBy = <T>(earlier: readonly T[], present: readonly T[], key: (value: T) => string): T[] => {
    const prefix = new Map(earlier.map((value) => [key(value), value]))
    for (const value of present) prefix.delete(key(value))
    return [...prefix.values(), ...present]
  }
  return {
    ...current,
    items: mergeBy(older.items, current.items, itemId),
    tasks: mergeBy(older.tasks, current.tasks, (t) => t.taskId),
    interactions: mergeBy(older.interactions, current.interactions, (i) => i.interactionId),
    attachments: mergeBy(older.attachments, current.attachments, (a) => a.attachmentId),
    todos: mergeBy(older.todos, current.todos, (t) => t.todoId),
    prompts: mergeBy(older.prompts, current.prompts, (p) => p.promptId),
    hasMoreOlder: older.hasMoreOlder ?? false,
  }
}

export function oldestTurnId(state: TimelineState): TurnId | null {
  for (const item of state.items) if (item.kind === 'turn') return item.turnId
  return null
}
