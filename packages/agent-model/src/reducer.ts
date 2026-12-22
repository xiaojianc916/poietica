import type { OmpToolInputOf } from '@poietica/omp-types'
import type { AgentEvent, CommittedAgentEvent, EphemeralAgentEvent, ThreadSnapshot } from './events'
import type { ToolFrameProgress, TranscriptFrame } from './model/frame'
import type { TranscriptInteraction } from './model/interaction'
import type { TranscriptItem } from './model/item'
import type { TranscriptTask } from './model/task'
import type { TranscriptTurn } from './model/turn'
import type { AgentState } from './ops/apply'
import {
  type ApplyResult,
  appendAtOffset,
  applyAttachmentUpsert,
  applyFrameUpsert,
  applyInteractionUpsert,
  applyItemsRemove,
  applyItemUpsert,
  applyMetaMerge,
  applyOperation,
  applyPromptUpsert,
  applyStepUpsert,
  applyTaskUpsert,
  applyTodoUpsert,
  applyTurnUpsert,
  EMPTY_AGENT_STATE,
  getTurn,
} from './ops/apply'
import type { StepHeader, TurnHeader } from './ops/operation'

export interface FrameOverlay {
  readonly text?: string
  readonly input?: unknown
  readonly output?: string
  readonly progress?: ToolFrameProgress
}

export interface ThreadOverlay {
  readonly frames: ReadonlyMap<string, FrameOverlay>
  readonly tasks: ReadonlyMap<string, string>
}

export interface ThreadState {
  readonly committed: AgentState
  readonly overlay: ThreadOverlay
  readonly completedItems: ReadonlySet<string>
}

export const EMPTY_THREAD_STATE: ThreadState = {
  committed: EMPTY_AGENT_STATE,
  overlay: { frames: new Map(), tasks: new Map() },
  completedItems: new Set(),
}

export function reduce(state: ThreadState, event: AgentEvent): ThreadState {
  if (event.durability === 'ephemeral') return applyEphemeral(state, event)
  return applyCommitted(state, event)
}

export function reduceAll(state: ThreadState, events: readonly AgentEvent[]): ThreadState {
  let next = state
  for (const event of events) next = reduce(next, event)
  return next
}

export interface ReduceGap {
  readonly expected: number
  readonly got: number
}

export function reduceAllChecked(
  state: ThreadState,
  events: readonly AgentEvent[],
): { readonly state: ThreadState; readonly gap?: ReduceGap } {
  let next = state
  for (const event of events) {
    if (event.durability === 'ephemeral') {
      const gap = gapOf(next, event)
      if (gap !== undefined) return { state, gap }
    }
    next = reduce(next, event)
  }
  return { state: next }
}

function gapOf(state: ThreadState, event: EphemeralAgentEvent): ReduceGap | undefined {
  if (event.type === 'task.output') {
    if (event.offset === undefined || event.text === undefined) return undefined
    const current = state.overlay.tasks.get(event.taskId) ?? state.committed.tasks.get(event.taskId)?.outputTail ?? ''
    return appendAtOffset(current, event.offset, event.text).gap
  }
  if (event.type === 'item.delta' && event.channel !== 'tool_input' && event.channel !== 'progress') {
    if (event.offset === undefined || event.text === undefined) return undefined
    const current = overlayTextOf(state, event.frameId) ?? frameTextOf(state, event.frameId) ?? ''
    return appendAtOffset(current, event.offset, event.text).gap
  }
  return undefined
}

function overlayTextOf(state: ThreadState, frameId: string): string | undefined {
  const overlay = state.overlay.frames.get(frameId)
  if (overlay === undefined) return undefined
  return overlay.output !== undefined && overlay.text === undefined ? overlay.output : overlay.text
}

function frameTextOf(state: ThreadState, frameId: string): string | undefined {
  const frame = allFrames(state.committed).find((entry) => entry.frameId === frameId)
  if (frame === undefined) return undefined
  if (frame.kind === 'text' || frame.kind === 'thinking') return frame.text
  return frame.kind === 'tool' && typeof frame.output === 'string' ? frame.output : undefined
}

function allFrames(state: AgentState): readonly TranscriptFrame[] {
  return state.items.flatMap((item) => (item.kind === 'turn' ? item.steps.flatMap((step) => step.frames) : []))
}

function applyCommitted(state: ThreadState, event: CommittedAgentEvent): ThreadState {
  switch (event.type) {
    case 'thread.titled':
    case 'thread.forked':
    case 'thread.archived':
    case 'usage.recorded':
      return state
    default:
      break
  }
  if (event.type.startsWith('run.') || event.type.startsWith('step.')) {
    return applyRunCommitted(state, event as Extract<CommittedAgentEvent, { type: `run.${string}` | `step.${string}` }>)
  }
  if (
    event.type.startsWith('item.') ||
    event.type === 'context.compacted' ||
    event.type === 'marker.raised' ||
    event.type === 'task.linked'
  ) {
    return applyTimelineCommitted(state, event)
  }
  if (event.type === 'agent.updated' || event.type === 'notice.raised') {
    return applyAgentCommitted(state, event)
  }
  return applySideCommitted(state, event)
}

type RunCommitted = Extract<CommittedAgentEvent, { type: `run.${string}` | `step.${string}` }>

function applyRunCommitted(state: ThreadState, event: RunCommitted): ThreadState {
  switch (event.type) {
    case 'run.queued':
    case 'run.started':
      return startRun(state, event.run)
    case 'run.completed':
      return completeRun(state, event)
    case 'run.input_enqueued':
    case 'run.input_withdrawn':
    case 'run.input_consumed':
    case 'run.input_dropped':
      return withResult(state, applyPromptUpsert(state.committed, event.prompt))
    case 'step.started':
    case 'step.retrying':
      return startStep(state, event.turnId, event.step)
    case 'step.completed':
      return withResult(state, applyStepUpsert(state.committed, event.turnId, event.step))
    default:
      return state
  }
}

function applyTimelineCommitted(state: ThreadState, event: CommittedAgentEvent): ThreadState {
  switch (event.type) {
    case 'item.started':
    case 'item.completed':
    case 'item.failed':
      return upsertFrame(state, event)
    case 'item.removed':
      return withResult(state, applyItemsRemove(state.committed, event.ids))
    case 'context.compacted':
    case 'marker.raised':
      return withResult(state, applyItemUpsert(state.committed, event.item, event.item.markerId, event.beforeTurn))
    case 'task.linked':
      return withResult(state, applyItemUpsert(state.committed, event.item, event.item.refId, event.beforeTurn))
    default:
      return state
  }
}

function applyAgentCommitted(state: ThreadState, event: CommittedAgentEvent): ThreadState {
  if (event.type === 'agent.updated') return withResult(state, applyMetaMerge(state.committed, event.meta))
  if (event.type === 'notice.raised') {
    return withResult(state, applyFrameUpsert(state.committed, event.turnId, event.stepId, event.frame))
  }
  return state
}

function applySideCommitted(state: ThreadState, event: CommittedAgentEvent): ThreadState {
  switch (event.type) {
    case 'interaction.requested':
      return requestInteraction(state, event.interaction)
    case 'interaction.resolved':
      return withResult(state, applyInteractionUpsert(state.committed, event.interaction))
    case 'task.started':
      return startTask(state, event.task)
    case 'task.finished':
      return withResult(state, applyTaskUpsert(state.committed, event.task))
    case 'attachment.added':
      return withResult(state, applyAttachmentUpsert(state.committed, event.attachment))
    case 'todo.updated':
      return withResult(state, applyTodoUpsert(state.committed, event.todo))
    case 'prompt.updated':
      return withResult(state, applyPromptUpsert(state.committed, event.prompt))
    default:
      return state
  }
}

function completeRun(state: ThreadState, event: Extract<CommittedAgentEvent, { type: 'run.completed' }>): ThreadState {
  const turn = getTurn(state.committed, event.runId)
  if (turn === undefined) return state
  const header: TurnHeader = {
    ...turnHeaderOf(turn),
    state: event.outcome === 'interrupted' ? 'cancelled' : event.outcome,
    ...(event.endedAt === undefined ? {} : { endedAt: event.endedAt }),
    ...(event.usage === undefined ? {} : { usage: event.usage }),
    ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
    ...(event.error === undefined ? {} : { error: event.error }),
  }
  return withResult(state, applyTurnUpsert(state.committed, header))
}

function upsertFrame(
  state: ThreadState,
  event: Extract<CommittedAgentEvent, { type: 'item.started' | 'item.completed' | 'item.failed' }>,
): ThreadState {
  const frameId = event.frame.frameId
  if (event.type === 'item.started' && state.completedItems.has(frameId)) return state
  const overlay = withoutFrame(state.overlay, frameId)
  const next =
    overlay === state.overlay ? state : { committed: state.committed, overlay, completedItems: state.completedItems }
  const changed = withResult(next, applyFrameUpsert(next.committed, event.turnId, event.stepId, event.frame))
  if (event.type === 'item.started' || changed.completedItems.has(frameId)) return changed
  const completedItems = new Set(changed.completedItems)
  completedItems.add(frameId)
  return { committed: changed.committed, overlay: changed.overlay, completedItems }
}

function startRun(state: ThreadState, run: TurnHeader): ThreadState {
  const existing = getTurn(state.committed, run.turnId)
  if (existing !== undefined && existing.state !== 'running' && existing.state !== 'queued') return state
  return withResult(state, applyTurnUpsert(state.committed, run))
}

function startStep(state: ThreadState, turnIdValue: string, step: StepHeader): ThreadState {
  const turn = getTurn(state.committed, turnIdValue)
  const existing = turn?.steps.find((entry) => entry.stepId === step.stepId)
  if (existing !== undefined && existing.state !== 'running') return state
  return withResult(state, applyStepUpsert(state.committed, turnIdValue, step))
}

function requestInteraction(state: ThreadState, interaction: TranscriptInteraction): ThreadState {
  const existing = state.committed.interactions.get(interaction.interactionId)
  if (existing !== undefined && existing.state !== 'pending') return state
  return withResult(state, applyInteractionUpsert(state.committed, interaction))
}

function startTask(state: ThreadState, task: TranscriptTask): ThreadState {
  const existing = state.committed.tasks.get(task.taskId)
  if (existing !== undefined && existing.state !== 'running') return state
  return withResult(state, applyTaskUpsert(state.committed, task))
}

function withResult(state: ThreadState, result: ApplyResult): ThreadState {
  return result.changed
    ? { committed: result.state, overlay: state.overlay, completedItems: state.completedItems }
    : state
}

function applyEphemeral(state: ThreadState, event: EphemeralAgentEvent): ThreadState {
  switch (event.type) {
    case 'item.delta':
      return withFrameOverlay(state, event.frameId, (current) => deltaOverlay(current, event))
    case 'task.output':
      return withTaskOverlay(state, event.taskId, (current) => mergeText(current, event))
    case 'command.output':
      return state
  }
}

function deltaOverlay(
  current: FrameOverlay,
  event: Extract<EphemeralAgentEvent, { type: 'item.delta' }>,
): FrameOverlay {
  switch (event.channel) {
    case 'text':
    case 'thinking':
      return { ...current, text: mergeText(current.text ?? '', event) }
    case 'tool_input':
      return { ...current, input: event.data ?? event.text ?? current.input }
    case 'tool_output':
      return { ...current, output: mergeText(current.output ?? '', event) }
    case 'progress':
      return { ...current, progress: event.data as ToolFrameProgress | undefined }
  }
}

function mergeText(current: string, event: { readonly offset?: number; readonly text?: string }): string {
  if (event.text === undefined) return current
  if (event.offset === undefined) return event.text
  const merged = appendAtOffset(current, event.offset, event.text)
  return merged.gap === undefined ? merged.text : current
}

function withFrameOverlay(
  state: ThreadState,
  frameId: string,
  update: (current: FrameOverlay) => FrameOverlay,
): ThreadState {
  const current = state.overlay.frames.get(frameId) ?? {}
  const nextOverlay = update(current)
  if (sameFrameOverlay(current, nextOverlay)) return state
  const frames = new Map(state.overlay.frames)
  frames.set(frameId, nextOverlay)
  return {
    committed: state.committed,
    overlay: { frames, tasks: state.overlay.tasks },
    completedItems: state.completedItems,
  }
}

function withTaskOverlay(state: ThreadState, taskId: string, update: (current: string) => string): ThreadState {
  const current = state.overlay.tasks.get(taskId) ?? ''
  const nextText = update(current)
  if (nextText === current) return state
  const tasks = new Map(state.overlay.tasks)
  tasks.set(taskId, nextText)
  return {
    committed: state.committed,
    overlay: { frames: state.overlay.frames, tasks },
    completedItems: state.completedItems,
  }
}

function withoutFrame(overlay: ThreadOverlay, frameId: string): ThreadOverlay {
  if (!overlay.frames.has(frameId)) return overlay
  const frames = new Map(overlay.frames)
  frames.delete(frameId)
  return { frames, tasks: overlay.tasks }
}

function sameFrameOverlay(a: FrameOverlay, b: FrameOverlay): boolean {
  return a.text === b.text && a.input === b.input && a.output === b.output && a.progress === b.progress
}

function turnHeaderOf(turn: TranscriptTurn): TurnHeader {
  const { steps: _steps, ...header } = turn
  return header
}

export function materialize(state: ThreadState): AgentState {
  const { frames, tasks } = state.overlay
  if (frames.size === 0 && tasks.size === 0) return state.committed
  const committed = state.committed
  const touched = patchOf(committed, frames)
  const items = touched.size === 0 ? committed.items : patched(committed.items, touched)
  const nextTasks = tasksWithOutput(committed.tasks, tasks)
  if (items === committed.items && nextTasks === committed.tasks) return committed
  return {
    items,
    turnIndex: committed.turnIndex,
    tasks: nextTasks,
    interactions: committed.interactions,
    attachments: committed.attachments,
    todos: committed.todos,
    prompts: committed.prompts,
    meta: committed.meta,
    pendingInteractions: committed.pendingInteractions,
    hasMoreOlder: committed.hasMoreOlder,
  }
}

function tasksWithOutput(tasks: AgentState['tasks'], overlay: ReadonlyMap<string, string>): AgentState['tasks'] {
  let next: Map<string, TranscriptTask> | undefined
  for (const [taskId, text] of overlay) {
    const task = tasks.get(taskId)
    if (task === undefined) continue
    next ??= new Map(tasks)
    next.set(taskId, { ...task, outputTail: text })
  }
  return next ?? tasks
}

function patchOf(
  committed: AgentState,
  frames: ReadonlyMap<string, FrameOverlay>,
): Map<number, Map<number, Map<number, TranscriptFrame>>> {
  const places = placesOf(committed)
  const touched = new Map<number, Map<number, Map<number, TranscriptFrame>>>()
  for (const [frameId, overlay] of frames) {
    const place = places.get(frameId)
    if (place === undefined) continue
    const merged = mergedFrameAt(committed, place, overlay)
    if (merged === undefined) continue
    const steps = touched.get(place.turn) ?? new Map<number, Map<number, TranscriptFrame>>()
    const inStep = steps.get(place.step) ?? new Map<number, TranscriptFrame>()
    inStep.set(place.frame, merged)
    steps.set(place.step, inStep)
    touched.set(place.turn, steps)
  }
  return touched
}

function mergedFrameAt(committed: AgentState, place: FramePlace, overlay: FrameOverlay): TranscriptFrame | undefined {
  const turn = committed.items[place.turn]
  if (turn?.kind !== 'turn') return undefined
  const frame = turn.steps[place.step]?.frames[place.frame]
  if (frame === undefined) return undefined
  const merged = mergeFrame(frame, overlay)
  return merged === frame ? undefined : merged
}

function patched(
  items: readonly TranscriptItem[],
  touched: ReadonlyMap<number, ReadonlyMap<number, ReadonlyMap<number, TranscriptFrame>>>,
): readonly TranscriptItem[] {
  const next = items.slice()
  for (const [turnAt, steps] of touched) {
    const turn = items[turnAt]
    if (turn?.kind !== 'turn') continue
    const nextSteps = turn.steps.slice()
    for (const [stepAt, framesAt] of steps) {
      const step = turn.steps[stepAt]
      if (step === undefined) continue
      const nextFrames = step.frames.slice()
      for (const [frameAt, frame] of framesAt) nextFrames[frameAt] = frame
      nextSteps[stepAt] = { ...step, frames: nextFrames }
    }
    next[turnAt] = { ...turn, steps: nextSteps }
  }
  return next
}

interface FramePlace {
  readonly turn: number
  readonly step: number
  readonly frame: number
}

const PLACES = new WeakMap<AgentState, ReadonlyMap<string, FramePlace>>()

function placesOf(committed: AgentState): ReadonlyMap<string, FramePlace> {
  const held = PLACES.get(committed)
  if (held !== undefined) return held
  const places = new Map<string, FramePlace>()
  for (let turnAt = 0; turnAt < committed.items.length; turnAt += 1) {
    const item = committed.items[turnAt]
    if (item?.kind === 'turn') collectTurnPlaces(item, turnAt, places)
  }
  PLACES.set(committed, places)
  return places
}

function collectTurnPlaces(turn: TranscriptTurn, turnAt: number, into: Map<string, FramePlace>): void {
  for (let stepAt = 0; stepAt < turn.steps.length; stepAt += 1) {
    const step = turn.steps[stepAt]
    if (step === undefined) continue
    for (let frameAt = 0; frameAt < step.frames.length; frameAt += 1) {
      const frame = step.frames[frameAt]
      if (frame !== undefined) into.set(frame.frameId, { turn: turnAt, step: stepAt, frame: frameAt })
    }
  }
}

function mergeFrame(frame: TranscriptFrame, overlay: FrameOverlay): TranscriptFrame {
  if (frame.kind === 'text' || frame.kind === 'thinking') {
    if (overlay.text === undefined || overlay.text === frame.text) return frame
    return { ...frame, text: overlay.text }
  }
  if (frame.kind === 'tool') {
    const input = overlay.input === undefined ? frame.input : (overlay.input as OmpToolInputOf)
    const output = overlay.output === undefined ? frame.output : overlay.output
    const progress = overlay.progress === undefined ? frame.progress : overlay.progress
    if (input === frame.input && output === frame.output && progress === frame.progress) return frame
    return { ...frame, input, output, progress }
  }
  return frame
}

export function snapshotOf(
  state: ThreadState,
  extras?: {
    readonly hasMoreOlder?: boolean
    readonly outline?: ThreadSnapshot['outline']
  },
): ThreadSnapshot {
  const materialized = materialize(state)
  return {
    items: materialized.items,
    tasks: [...materialized.tasks.values()],
    interactions: [...materialized.interactions.values()],
    attachments: [...materialized.attachments.values()],
    todos: [...materialized.todos.values()],
    prompts: [...materialized.prompts.values()],
    meta: materialized.meta,
    hasMoreOlder: extras?.hasMoreOlder ?? materialized.hasMoreOlder,
    ...(extras?.hasMoreOlder === undefined ? {} : { hasMoreOlder: extras.hasMoreOlder }),
    ...(extras?.outline === undefined ? {} : { outline: extras.outline }),
  }
}

export function stateFromSnapshot(snapshot: ThreadSnapshot): ThreadState {
  const committed = applyOperation(EMPTY_AGENT_STATE, {
    op: 'reset',
    agentId: 'local',
    snapshot,
  }).state
  const completedItems = new Set<string>()
  for (const item of snapshot.items) {
    if (item.kind !== 'turn') continue
    for (const step of item.steps) {
      for (const frame of step.frames) {
        if (frame.kind === 'tool' && frame.state === 'running') continue
        completedItems.add(frame.frameId)
      }
    }
  }
  return { committed, overlay: { frames: new Map(), tasks: new Map() }, completedItems }
}

export function committedOnly(events: readonly AgentEvent[]): CommittedAgentEvent[] {
  return events.filter((event): event is CommittedAgentEvent => event.durability === 'committed')
}
