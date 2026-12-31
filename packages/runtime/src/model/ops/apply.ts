import type { TranscriptAttachment } from '../model/attachment'
import type { TranscriptFrame } from '../model/frame'
import type { AttachmentId, InteractionId, PromptId, StepId, TaskId, TodoId, TurnId } from '../model/ids'
import { turnOrdinal } from '../model/ids'
import type { TranscriptInteraction } from '../model/interaction'
import { itemId, type TranscriptItem } from '../model/item'
import type { AgentPhaseMeta, AgentStatusMeta, TranscriptMeta, TranscriptMetaMerge } from '../model/meta'
import type { TranscriptPrompt } from '../model/prompt'
import type { TranscriptTask } from '../model/task'
import type { TranscriptTodo } from '../model/todo'
import type { TranscriptStep, TranscriptTurn, TurnOrigin } from '../model/turn'
import type { AppendOp, StepHeader, TranscriptOperation, TurnHeader } from './operation'

export interface AgentState {
  readonly items: readonly TranscriptItem[]
  readonly turnIndex: ReadonlyMap<TurnId, number>
  readonly tasks: ReadonlyMap<TaskId, TranscriptTask>
  readonly interactions: ReadonlyMap<InteractionId, TranscriptInteraction>
  readonly attachments: ReadonlyMap<AttachmentId, TranscriptAttachment>
  readonly todos: ReadonlyMap<TodoId, TranscriptTodo>
  readonly prompts: ReadonlyMap<PromptId, TranscriptPrompt>
  readonly meta: TranscriptMeta
  readonly pendingInteractions: ReadonlySet<InteractionId>
  readonly hasMoreOlder: boolean
}

export const EMPTY_AGENT_STATE: AgentState = {
  items: [],
  turnIndex: new Map(),
  tasks: new Map(),
  interactions: new Map(),
  attachments: new Map(),
  todos: new Map(),
  prompts: new Map(),
  meta: {},
  pendingInteractions: new Set(),
  hasMoreOlder: false,
}

export interface ApplyResult {
  readonly state: AgentState
  readonly changed: boolean
  readonly gap?: { readonly expected: number; readonly got: number }
}

export function applyOperation(state: AgentState, op: TranscriptOperation): ApplyResult {
  switch (op.op) {
    case 'reset':
      return applyReset(state, op)
    case 'turn.upsert':
      return applyTurnUpsert(state, op.turn)
    case 'step.upsert':
      return applyStepUpsert(state, op.turnId, op.step)
    case 'frame.upsert':
      return applyFrameUpsert(state, op.turnId, op.stepId, op.frame)
    case 'append':
      return applyAppend(state, op)
    case 'marker.upsert':
      return applyItemUpsert(state, op.item, op.item.markerId, op.beforeTurn)
    case 'taskref.upsert':
      return applyItemUpsert(state, op.item, op.item.refId, op.beforeTurn)
    case 'task.upsert':
      return applyTaskUpsert(state, op.task)
    case 'interaction.upsert':
      return applyInteractionUpsert(state, op.interaction)
    case 'attachment.upsert':
      return applyAttachmentUpsert(state, op.attachment)
    case 'todo.upsert':
      return applyTodoUpsert(state, op.todo)
    case 'prompt.upsert':
      return applyPromptUpsert(state, op.prompt)
    case 'meta.merge':
      return applyMetaMerge(state, op.meta)
    case 'items.remove':
      return applyItemsRemove(state, op.ids)
  }
}

function applyReset(_state: AgentState, op: Extract<TranscriptOperation, { op: 'reset' }>): ApplyResult {
  const items = op.snapshot.items
  const pending = new Set<InteractionId>()
  for (const interaction of op.snapshot.interactions) {
    if (interaction.state === 'pending') pending.add(interaction.interactionId)
  }
  return {
    state: {
      items,
      turnIndex: turnIndexIn(items),
      tasks: new Map(op.snapshot.tasks.map((task) => [task.taskId, task])),
      interactions: new Map(op.snapshot.interactions.map((interaction) => [interaction.interactionId, interaction])),
      attachments: new Map(op.snapshot.attachments.map((attachment) => [attachment.attachmentId, attachment])),
      todos: new Map(op.snapshot.todos.map((todo) => [todo.todoId, todo])),
      prompts: new Map(op.snapshot.prompts.map((prompt) => [prompt.promptId, prompt])),
      meta: op.snapshot.meta,
      pendingInteractions: pending,
      hasMoreOlder: op.snapshot.hasMoreOlder ?? false,
    },
    changed: true,
  }
}

function turnHeaderToTurn(header: TurnHeader, steps: readonly TranscriptStep[]): TranscriptTurn {
  return { ...header, kind: 'turn', steps: [...steps] }
}

function skeletonTurn(turnId: TurnId): TranscriptTurn {
  return {
    kind: 'turn',
    turnId,
    ordinal: turnOrdinal(turnId),
    state: 'running',
    origin: { kind: 'other' },
    steps: [],
  }
}

function skeletonStep(stepId: string, turnId: TurnId): TranscriptStep {
  const ordinal = Number(stepId.slice(turnId.length + 1)) || 0
  return { kind: 'step', stepId, turnId, ordinal, state: 'running', frames: [] }
}

function turnIndexIn(items: readonly TranscriptItem[]): ReadonlyMap<TurnId, number> {
  const turnIndex = new Map<TurnId, number>()
  for (let at = 0; at < items.length; at += 1) {
    const entry = items[at]
    if (entry?.kind === 'turn') turnIndex.set(entry.turnId, at)
  }
  return turnIndex
}

export function getTurn(state: AgentState, turnId: TurnId): TranscriptTurn | undefined {
  const at = state.turnIndex.get(turnId)
  const item = at === undefined ? undefined : state.items[at]
  return item?.kind === 'turn' ? item : undefined
}

function insertTurn(state: AgentState, turn: TranscriptTurn): Pick<AgentState, 'items' | 'turnIndex'> {
  const last = state.items[state.items.length - 1]

  if (last === undefined || (last.kind === 'turn' && last.ordinal < turn.ordinal)) {
    const items = [...state.items, turn]
    const turnIndex = new Map(state.turnIndex)

    turnIndex.set(turn.turnId, items.length - 1)

    return { items, turnIndex }
  }

  const items = [...state.items]
  let at = items.length
  for (let i = 0; i < items.length; i += 1) {
    const entry = items[i]
    if (entry?.kind === 'turn' && entry.ordinal > turn.ordinal) {
      at = i
      break
    }
  }
  items.splice(at, 0, turn)
  return { items, turnIndex: turnIndexIn(items) }
}

function replaceTurn(state: AgentState, turnId: TurnId, turn: TranscriptTurn): Pick<AgentState, 'items' | 'turnIndex'> {
  const at = state.turnIndex.get(turnId)
  if (at === undefined) return insertTurn(state, turn)
  const items = [...state.items]
  items[at] = turn
  return { items, turnIndex: state.turnIndex }
}

function sealTurn(state: AgentState, turnId: TurnId, turn: TranscriptTurn): AgentState {
  return { ...state, ...replaceTurn(state, turnId, turn) }
}

export function applyTurnUpsert(state: AgentState, header: TurnHeader): ApplyResult {
  const existing = getTurn(state, header.turnId)

  if (existing !== undefined && turnEquals(existing, header)) {
    return { state, changed: false }
  }

  return {
    state: sealTurn(state, header.turnId, turnHeaderToTurn(header, existing === undefined ? [] : existing.steps)),
    changed: true,
  }
}

function turnEquals(turn: TranscriptTurn, header: TurnHeader): boolean {
  return (
    turn.ordinal === header.ordinal &&
    turn.triggerPromptId === header.triggerPromptId &&
    turn.state === header.state &&
    turn.prompt === header.prompt &&
    turn.attachmentIds === header.attachmentIds &&
    turn.startedAt === header.startedAt &&
    turn.endedAt === header.endedAt &&
    originEquals(turn.origin, header.origin) &&
    turn.usage === header.usage &&
    turn.durationMs === header.durationMs &&
    turn.error === header.error
  )
}

function originEquals(a: TurnOrigin, b: TurnOrigin): boolean {
  if (a.kind === 'user' && b.kind === 'user') {
    const left = a.skillActivations ?? []
    const right = b.skillActivations ?? []
    return (
      left.length === right.length &&
      left.every((skill, at) => skill.skillName === right[at]?.skillName && skill.skillArgs === right[at]?.skillArgs)
    )
  }
  if (a.kind === 'other' && b.kind === 'other') return a.trigger === b.trigger
  if ((a.kind === 'cron' && b.kind === 'cron') || (a.kind === 'task' && b.kind === 'task')) return a.taskId === b.taskId
  return a.kind === b.kind
}

export function applyStepUpsert(state: AgentState, turnId: TurnId, header: StepHeader): ApplyResult {
  const turn = getTurn(state, turnId) ?? skeletonTurn(turnId)
  const stepIndex = turn.steps.findIndex((step) => step.stepId === header.stepId)
  let steps: readonly TranscriptStep[]
  let changed = true
  if (stepIndex >= 0) {
    const current = turn.steps[stepIndex]
    if (current && stepEquals(current, header)) {
      changed = false
      steps = turn.steps
    } else {
      steps = turn.steps.map((step) =>
        step.stepId === header.stepId ? { ...header, kind: 'step' as const, frames: step.frames } : step,
      )
    }
  } else {
    steps = [...turn.steps, { ...header, kind: 'step' as const, frames: [] }].toSorted((a, b) => a.ordinal - b.ordinal)
  }
  if (!changed) return { state, changed: false }
  return { state: sealTurn(state, turnId, { ...turn, steps: [...steps] }), changed: true }
}

function stepEquals(step: TranscriptStep, header: StepHeader): boolean {
  return (
    step.ordinal === header.ordinal &&
    step.state === header.state &&
    step.startedAt === header.startedAt &&
    step.endedAt === header.endedAt &&
    step.usage === header.usage &&
    step.finishReason === header.finishReason &&
    step.timing === header.timing &&
    step.retry === header.retry &&
    step.endReason === header.endReason &&
    step.endMessage === header.endMessage
  )
}

export function applyFrameUpsert(
  state: AgentState,
  turnId: TurnId,
  stepId: StepId,
  frame: TranscriptFrame,
): ApplyResult {
  const turn = getTurn(state, turnId) ?? skeletonTurn(turnId)
  const step = turn.steps.find((entry) => entry.stepId === stepId) ?? skeletonStep(stepId, turnId)
  const existing = step.frames.findIndex((entry) => entry.frameId === frame.frameId)
  let frames: readonly TranscriptFrame[]
  if (existing >= 0) {
    const current = step.frames[existing]
    if (current !== undefined && frameEquals(current, frame)) {
      return { state, changed: false }
    }
    frames = step.frames.map((entry) => (entry.frameId === frame.frameId ? frame : entry))
  } else {
    frames = [...step.frames, frame]
  }
  const nextStep: TranscriptStep = { ...step, frames: [...frames] }
  const steps = turn.steps.some((entry) => entry.stepId === stepId)
    ? turn.steps.map((entry) => (entry.stepId === stepId ? nextStep : entry))
    : [...turn.steps, nextStep].toSorted((a, b) => a.ordinal - b.ordinal)
  return { state: sealTurn(state, turnId, { ...turn, steps }), changed: true }
}

function frameEquals(a: TranscriptFrame, b: TranscriptFrame): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'text' && b.kind === 'text') {
    return a.text === b.text && a.role === b.role && a.attachmentIds === b.attachmentIds && a.taskId === b.taskId
  }
  if (a.kind === 'thinking' && b.kind === 'thinking') return a.text === b.text
  if (a.kind === 'tool' && b.kind === 'tool') {
    return (
      a.state === b.state &&
      a.toolCallId === b.toolCallId &&
      a.name === b.name &&
      a.input === b.input &&
      a.inputPending === b.inputPending &&
      a.intent === b.intent &&
      a.output === b.output &&
      a.error === b.error &&
      a.progress === b.progress &&
      a.taskId === b.taskId &&
      a.approvalId === b.approvalId &&
      a.todoId === b.todoId &&
      a.agentRefs === b.agentRefs
    )
  }
  if (a.kind === 'notice' && b.kind === 'notice') {
    return a.message === b.message && a.level === b.level && a.detail === b.detail
  }
  return false
}

function applyAppend(state: AgentState, op: AppendOp): ApplyResult {
  if (op.target.type === 'task') return applyTaskAppend(state, op)
  const { turnId, stepId, frameId } = op.target
  const turn = getTurn(state, turnId)
  const step = turn?.steps.find((entry) => entry.stepId === stepId)
  const frame = step?.frames.find((entry) => entry.frameId === frameId)
  if (!turn || !step || !frame || (frame.kind !== 'text' && frame.kind !== 'thinking')) {
    return { state, changed: false, gap: { expected: 0, got: op.offset } }
  }
  const merged = appendAtOffset(frame.text, op.offset, op.text)
  if (merged.gap) return { state, changed: false, gap: merged.gap }
  if (!merged.changed) return { state, changed: false }
  const nextFrame = { ...frame, text: merged.text }
  const nextStep: TranscriptStep = {
    ...step,
    frames: step.frames.map((entry) => (entry.frameId === frameId ? nextFrame : entry)),
  }
  const nextTurn: TranscriptTurn = {
    ...turn,
    steps: turn.steps.map((entry) => (entry.stepId === stepId ? nextStep : entry)),
  }
  return { state: sealTurn(state, turnId, nextTurn), changed: true }
}

function applyTaskAppend(state: AgentState, op: AppendOp): ApplyResult {
  if (op.target.type !== 'task') throw new Error('unreachable')
  const taskId = op.target.taskId
  const task = state.tasks.get(taskId)
  const current = task?.outputTail ?? ''
  const merged = appendAtOffset(current, op.offset, op.text)
  if (merged.gap) return { state, changed: false, gap: merged.gap }
  if (!merged.changed) return { state, changed: false }
  const nextTask: TranscriptTask = task
    ? { ...task, outputTail: merged.text }
    : { taskId, kind: 'other', state: 'running', detached: false, outputTail: merged.text }
  const tasks = new Map(state.tasks)
  tasks.set(taskId, nextTask)
  return { state: { ...state, tasks }, changed: true }
}

export function appendAtOffset(
  local: string,
  offset: number,
  chunk: string,
): { text: string; changed: boolean; gap?: { expected: number; got: number } } {
  if (offset > local.length) return { text: local, changed: false, gap: { expected: local.length, got: offset } }
  if (local.slice(offset, offset + chunk.length) === chunk) {
    return { text: local, changed: false }
  }
  const overlap = local.length - offset
  if (local.slice(offset) !== chunk.slice(0, overlap)) {
    return { text: local, changed: false, gap: { expected: local.length, got: offset } }
  }
  const novel = overlap > 0 ? chunk.slice(overlap) : chunk
  if (novel.length === 0) return { text: local, changed: false }
  return { text: local.slice(0, offset) + chunk, changed: true }
}

export function applyItemUpsert(state: AgentState, item: TranscriptItem, id: string, beforeTurn?: number): ApplyResult {
  const at = state.items.findIndex((entry) => itemId(entry) === id)
  if (at >= 0) {
    if (state.items[at] === item) return { state, changed: false }
    const items = [...state.items]
    items[at] = item
    return { state: { ...state, items }, changed: true }
  }
  if (beforeTurn !== undefined) {
    const items = [...state.items]
    let insertAt = items.length
    for (let i = 0; i < items.length; i += 1) {
      const entry = items[i]
      if (entry?.kind === 'turn' && entry.ordinal >= beforeTurn) {
        insertAt = i
        break
      }
    }
    items.splice(insertAt, 0, item)
    return { state: { ...state, items, turnIndex: turnIndexIn(items) }, changed: true }
  }
  return { state: { ...state, items: [...state.items, item] }, changed: true }
}

export function applyItemsRemove(state: AgentState, ids: readonly string[]): ApplyResult {
  const drop = new Set(ids)
  const removedTurns = state.items.filter(
    (entry): entry is TranscriptTurn => entry.kind === 'turn' && drop.has(entry.turnId),
  )
  const items = state.items.filter((entry) => !drop.has(itemId(entry)))
  if (items.length === state.items.length) return { state, changed: false }
  const { interactions, pending } = dropAnchoredInteractions(state, removedTurns)
  return {
    state: {
      ...state,
      items,
      turnIndex: turnIndexIn(items),
      interactions,
      pendingInteractions: pending,
    },
    changed: true,
  }
}

function dropAnchoredInteractions(
  state: AgentState,
  removedTurns: readonly TranscriptTurn[],
): { interactions: AgentState['interactions']; pending: AgentState['pendingInteractions'] } {
  if (removedTurns.length === 0) {
    return { interactions: state.interactions, pending: state.pendingInteractions }
  }
  const anchoredToolCallIds = toolCallIdsOf(removedTurns)
  const pending = new Set(state.pendingInteractions)
  const deadEntityIds = deadInteractionIds(state.interactions, anchoredToolCallIds, pending)
  if (deadEntityIds.size === 0) return { interactions: state.interactions, pending }
  const interactions = new Map(state.interactions)
  for (const id of deadEntityIds) interactions.delete(id)
  return { interactions, pending }
}

function toolCallIdsOf(turns: readonly TranscriptTurn[]): Set<string> {
  const ids = new Set<string>()
  for (const turn of turns) {
    for (const step of turn.steps) {
      for (const frame of step.frames) {
        if (frame.kind === 'tool') ids.add(frame.toolCallId)
      }
    }
  }
  return ids
}

function deadInteractionIds(
  interactions: AgentState['interactions'],
  anchoredToolCallIds: ReadonlySet<string>,
  pending: Set<InteractionId>,
): Set<InteractionId> {
  const dead = new Set<InteractionId>()
  for (const interaction of interactions.values()) {
    const toolCallId = interaction.toolCallId
    if (toolCallId === undefined || !anchoredToolCallIds.has(toolCallId)) continue
    dead.add(interaction.interactionId)
    pending.delete(interaction.interactionId)
  }
  return dead
}

export function applyTaskUpsert(state: AgentState, task: TranscriptTask): ApplyResult {
  const current = state.tasks.get(task.taskId)
  if (current && taskEquals(current, task)) return { state, changed: false }
  const tasks = new Map(state.tasks)
  tasks.set(task.taskId, task)
  return { state: { ...state, tasks }, changed: true }
}

export function applyInteractionUpsert(state: AgentState, interaction: TranscriptInteraction): ApplyResult {
  const current = state.interactions.get(interaction.interactionId)
  if (current && interactionEquals(current, interaction)) return { state, changed: false }
  const interactions = new Map(state.interactions)
  interactions.set(interaction.interactionId, interaction)
  let pending = state.pendingInteractions
  if (interaction.state === 'pending') {
    if (!pending.has(interaction.interactionId)) {
      const next = new Set(pending)
      next.add(interaction.interactionId)
      pending = next
    }
  } else if (pending.has(interaction.interactionId)) {
    const next = new Set(pending)
    next.delete(interaction.interactionId)
    pending = next
  }
  return { state: { ...state, interactions, pendingInteractions: pending }, changed: true }
}

function interactionEquals(a: TranscriptInteraction, b: TranscriptInteraction): boolean {
  return (
    a.interactionKind === b.interactionKind &&
    a.toolCallId === b.toolCallId &&
    a.state === b.state &&
    a.request === b.request &&
    a.response === b.response
  )
}

export function applyAttachmentUpsert(state: AgentState, attachment: TranscriptAttachment): ApplyResult {
  const current = state.attachments.get(attachment.attachmentId)
  if (current && attachmentEquals(current, attachment)) return { state, changed: false }
  const attachments = new Map(state.attachments)
  attachments.set(attachment.attachmentId, attachment)
  return { state: { ...state, attachments }, changed: true }
}

function attachmentEquals(a: TranscriptAttachment, b: TranscriptAttachment): boolean {
  return (
    a.mediaType === b.mediaType &&
    a.name === b.name &&
    a.size === b.size &&
    a.source === b.source &&
    a.placeholder === b.placeholder
  )
}

export function applyTodoUpsert(state: AgentState, todo: TranscriptTodo): ApplyResult {
  const current = state.todos.get(todo.todoId)
  if (current && todoEquals(current, todo)) return { state, changed: false }
  const todos = new Map(state.todos)
  todos.set(todo.todoId, todo)
  return { state: { ...state, todos }, changed: true }
}

function todoEquals(a: TranscriptTodo, b: TranscriptTodo): boolean {
  return a.items === b.items && a.updatedAt === b.updatedAt
}

export function applyPromptUpsert(state: AgentState, prompt: TranscriptPrompt): ApplyResult {
  const current = state.prompts.get(prompt.promptId)
  if (current && promptEquals(current, prompt)) return { state, changed: false }
  const prompts = new Map(state.prompts)
  prompts.set(prompt.promptId, prompt)
  return { state: { ...state, prompts }, changed: true }
}

function promptEquals(a: TranscriptPrompt, b: TranscriptPrompt): boolean {
  return (
    a.status === b.status &&
    a.userMessageId === b.userMessageId &&
    a.content === b.content &&
    a.createdAt === b.createdAt &&
    a.finishedAt === b.finishedAt &&
    a.steeredAt === b.steeredAt
  )
}

function taskEquals(a: TranscriptTask, b: TranscriptTask): boolean {
  return (
    a.kind === b.kind &&
    a.state === b.state &&
    a.detached === b.detached &&
    a.description === b.description &&
    a.agentId === b.agentId &&
    a.outputTail === b.outputTail &&
    a.startedAt === b.startedAt &&
    a.endedAt === b.endedAt &&
    a.resultSummary === b.resultSummary &&
    a.error === b.error &&
    a.stateReason === b.stateReason &&
    a.usage === b.usage
  )
}

function agentMetaEquals(a: AgentStatusMeta, b: AgentStatusMeta): boolean {
  return (
    a.model === b.model &&
    a.thinkingEffort === b.thinkingEffort &&
    a.usage === b.usage &&
    a.contextTokens === b.contextTokens &&
    a.maxContextTokens === b.maxContextTokens &&
    a.contextUsage === b.contextUsage &&
    a.permission === b.permission &&
    phaseEquals(a.phase, b.phase)
  )
}

function phaseEquals(a: AgentPhaseMeta | undefined, b: AgentPhaseMeta | undefined): boolean {
  if (a === b) {
    return true
  }
  if (a === undefined || b === undefined || a.kind !== b.kind) {
    return false
  }
  return JSON.stringify(a) === JSON.stringify(b)
}

export function applyMetaMerge(state: AgentState, meta: TranscriptMetaMerge): ApplyResult {
  const next: TranscriptMeta = {
    goal: meta.goal === null ? undefined : (meta.goal ?? state.meta.goal),
    activity: meta.activity ?? state.meta.activity,
    modes: mergedModes(state.meta.modes, meta.modes),
    agent: meta.agent !== undefined ? { ...state.meta.agent, ...meta.agent } : state.meta.agent,
  }
  if (!metaChanged(state.meta, next)) return { state, changed: false }
  return { state: { ...state, meta: next }, changed: true }
}

function mergedModes(held: TranscriptMeta['modes'], patch: TranscriptMetaMerge['modes']): TranscriptMeta['modes'] {
  if (patch === undefined) return held
  const modes = {
    plan: patch.plan === null ? undefined : (patch.plan ?? held?.plan),
    swarm: patch.swarm === null ? undefined : (patch.swarm ?? held?.swarm),
    tower: patch.tower === null ? undefined : (patch.tower ?? held?.tower),
  }
  return modes.plan === undefined && modes.swarm === undefined && modes.tower === undefined ? undefined : modes
}

function metaChanged(held: TranscriptMeta, next: TranscriptMeta): boolean {
  if (next.goal !== held.goal || next.activity !== held.activity || next.modes !== held.modes) return true
  return !agentMetaEquals(next.agent ?? {}, held.agent ?? {})
}
