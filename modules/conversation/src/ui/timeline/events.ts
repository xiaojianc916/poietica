import type {
  AttachmentJSON,
  Frame,
  InteractionJSON,
  ItemJSON,
  Row,
  SealRow,
  TaskJSON,
  TodoJSON,
  ToolRow,
  TranscriptUsageJSON,
  TurnJSON,
  TurnOutlineJSON,
  TurnState,
} from './model'
import {
  automationPromptOf,
  compactionRowOf,
  noticeRowOf,
  type PageJSON,
  rowsFromPage,
  sealCanCollapse,
  skillNamesOf,
} from './model'

export interface TimelineEvent {
  readonly type: string
  readonly durability: 'committed' | 'ephemeral'
  readonly turnId?: string
  readonly stepId?: string
  readonly frameId?: string
  readonly channel?: 'text' | 'thinking' | 'tool_input' | 'tool_output' | 'progress'
  readonly offset?: number
  readonly text?: string
  readonly frame?: Frame
  readonly run?: TurnJSON
  readonly interaction?: InteractionJSON
  readonly item?: ItemJSON
  readonly attachment?: AttachmentJSON
  readonly task?: TaskJSON
  readonly taskId?: string
  readonly todo?: TodoJSON
  readonly ids?: readonly string[]
  readonly runId?: string
  readonly outcome?: string
  readonly endedAt?: string
  readonly durationMs?: number
  readonly usage?: TranscriptUsageJSON
  readonly error?: string
}

export interface TranscriptState {
  readonly rows: readonly Row[]
  readonly turns: ReadonlyMap<string, number>
  readonly turnStarts: ReadonlyMap<string, string>
  readonly turnOfFrame: ReadonlyMap<string, string>
  readonly turnStates: ReadonlyMap<string, TurnState>
  readonly turnUsage: ReadonlyMap<string, TranscriptUsageJSON>
  readonly turnOutline: ReadonlyMap<string, TurnOutlineJSON>
  readonly tasks: ReadonlyMap<string, TaskJSON>
  readonly todos: ReadonlyMap<string, TodoJSON>
  readonly attachments: ReadonlyMap<string, AttachmentJSON>
}

export function emptyState(): TranscriptState {
  return {
    rows: [],
    turns: new Map(),
    turnStarts: new Map(),
    turnOfFrame: new Map(),
    turnStates: new Map(),
    turnUsage: new Map(),
    turnOutline: new Map(),
    tasks: new Map(),
    todos: new Map(),
    attachments: new Map(),
  }
}

interface TurnCollections {
  readonly turns: Map<string, number>
  readonly turnStarts: Map<string, string>
  readonly turnOfFrame: Map<string, string>
  readonly turnStates: Map<string, TurnState>
  readonly turnUsage: Map<string, TranscriptUsageJSON>
  readonly turnOutline: Map<string, TurnOutlineJSON>
}

function collectTurns(items: PageJSON['items']): TurnCollections {
  const turns = new Map<string, number>()
  const turnStarts = new Map<string, string>()
  const turnOfFrame = new Map<string, string>()
  const turnStates = new Map<string, TurnState>()
  const turnUsage = new Map<string, TranscriptUsageJSON>()
  const turnOutline = new Map<string, TurnOutlineJSON>()
  for (const item of items) {
    if (item.kind !== 'turn') continue
    turns.set(item.turnId, item.ordinal)
    if (item.startedAt !== undefined) turnStarts.set(item.turnId, item.startedAt)
    turnStates.set(item.turnId, item.state)
    if (item.usage !== undefined) turnUsage.set(item.turnId, item.usage)
    const kind = item.origin.kind
    turnOutline.set(item.turnId, {
      ordinal: item.ordinal,
      prompt: item.prompt ?? '',
      admissionId: item.triggerPromptId ?? item.turnId,
      isUser: kind === 'user' || kind === 'cron',
    })
    for (const step of item.steps) {
      for (const frame of step.frames) turnOfFrame.set(frame.frameId, item.turnId)
    }
  }
  return { turns, turnStarts, turnOfFrame, turnStates, turnUsage, turnOutline }
}

export function stateFromPage(page: PageJSON): TranscriptState {
  const collected = collectTurns(page.items)
  const tasks = new Map<string, TaskJSON>()
  const todos = new Map<string, TodoJSON>()
  const attachments = new Map<string, AttachmentJSON>()
  for (const task of page.tasks ?? []) tasks.set(task.taskId, task)
  for (const todo of page.todos ?? []) todos.set(todo.todoId, todo)
  for (const attachment of page.attachments ?? []) attachments.set(attachment.attachmentId, attachment)
  return {
    rows: rowsFromPage(page),
    turns: collected.turns,
    turnStarts: collected.turnStarts,
    turnOfFrame: collected.turnOfFrame,
    turnStates: collected.turnStates,
    turnUsage: collected.turnUsage,
    turnOutline: collected.turnOutline,
    tasks,
    todos,
    attachments,
  }
}

export function mergeOlderState(current: TranscriptState, older: TranscriptState): TranscriptState {
  const known = new Set(current.rows.map((row) => row.key))
  return {
    rows: [...older.rows.filter((row) => !known.has(row.key)), ...current.rows],
    turns: new Map([...older.turns, ...current.turns]),
    turnStarts: new Map([...older.turnStarts, ...current.turnStarts]),
    turnOfFrame: new Map([...older.turnOfFrame, ...current.turnOfFrame]),
    turnStates: new Map([...older.turnStates, ...current.turnStates]),
    turnUsage: new Map([...older.turnUsage, ...current.turnUsage]),
    turnOutline: new Map([...older.turnOutline, ...current.turnOutline]),
    tasks: current.tasks,
    todos: current.todos,
    attachments: new Map([...older.attachments, ...current.attachments]),
  }
}

function upsert(rows: readonly Row[], row: Row): Row[] {
  const at = rowIndex(rows, row.key)
  if (at === -1) return [...rows, row]
  const next = rows.slice()
  next[at] = row
  return next
}

function remove(rows: readonly Row[], ids: readonly string[]): Row[] {
  const gone = new Set(ids)
  return rows.filter((row) => !gone.has(row.key))
}

function turnOf(state: TranscriptState, turnId: string | undefined): number {
  if (turnId === undefined) return 0
  return state.turns.get(turnId) ?? 0
}

function userRowOf(run: TurnJSON): Row | undefined {
  if ((run.prompt === undefined || run.prompt === '') && (run.attachmentIds?.length ?? 0) === 0) return undefined
  const prompt = run.prompt ?? ''
  return {
    kind: 'user',
    key: `turn:${run.turnId}`,
    turn: run.ordinal,
    text: run.origin.kind === 'cron' ? automationPromptOf(prompt) : prompt,
    ...(run.clientTurnId === undefined ? {} : { clientTurnId: run.clientTurnId }),
    ...(run.attachmentIds === undefined ? {} : { attachmentIds: run.attachmentIds }),
    skills: skillNamesOf(run.origin),
    files: [],
    images: [],
  }
}

function frameEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const frame = event.frame
  if (frame === undefined) return state
  const turn = turnOf(state, event.turnId)
  const next = applyFrame(turn, frame, event.type === 'item.failed', event.type === 'item.started')
  if (next === undefined) return state
  if (next === null) return { ...state, rows: remove(state.rows, [frame.frameId]) }
  return {
    ...state,
    rows: upsert(state.rows, next),
    turnOfFrame:
      event.turnId === undefined ? state.turnOfFrame : new Map(state.turnOfFrame).set(frame.frameId, event.turnId),
  }
}

function toolRowOf(turn: number, frame: Extract<Frame, { kind: 'tool' }>, failed: boolean): ToolRow {
  return {
    kind: 'tool',
    key: frame.frameId,
    turn,
    toolCallId: frame.toolCallId,
    name: frame.name,
    state: failed ? 'error' : frame.state,
    ...(frame.input === undefined ? {} : { input: frame.input }),
    ...(frame.inputPending === true ? { inputPending: true } : {}),
    ...(frame.output === undefined ? {} : { output: frame.output }),
    ...(frame.error === undefined ? {} : { error: frame.error }),
    ...(frame.progress === undefined ? {} : { progress: frame.progress }),
    ...(frame.agentRefs === undefined ? {} : { agentRefs: frame.agentRefs }),
  }
}

function applyFrame(turn: number, frame: Frame, failed: boolean, started: boolean): Row | null | undefined {
  switch (frame.kind) {
    case 'text':
      return frame.role === 'user'
        ? {
            kind: 'user',
            key: frame.frameId,
            turn,
            text: frame.text,
            ...(frame.attachmentIds === undefined ? {} : { attachmentIds: frame.attachmentIds }),
            skills: skillNamesOf(frame.origin),
            files: [],
            images: [],
          }
        : { kind: 'assistant', key: frame.frameId, turn, text: frame.text, streaming: started }
    case 'thinking':
      return { kind: 'thinking', key: frame.frameId, turn, text: frame.text, streaming: started }
    case 'notice':
      return noticeRowOf(turn, frame)
    case 'tool':
      return toolRowOf(turn, frame, failed)
    case 'link':
      return { kind: 'link', key: frame.frameId, turn, link: frame.link }
  }
}

function deltaEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  if (event.frameId === undefined) return state
  if (event.channel === 'text' || event.channel === 'thinking') return textDelta(state, event)
  return toolDelta(state, event)
}

function textDelta(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const frameId = event.frameId ?? ''
  const text = event.text ?? ''
  const at = rowIndex(state.rows, frameId)
  const kind = event.channel === 'thinking' ? 'thinking' : 'assistant'
  if (at === -1) {
    if (kind === 'thinking') return state
    return {
      ...state,
      rows: [...state.rows, { kind, key: frameId, turn: turnOf(state, event.turnId), text, streaming: true }],
      turnOfFrame:
        event.turnId === undefined ? state.turnOfFrame : new Map(state.turnOfFrame).set(frameId, event.turnId),
    }
  }
  const row = state.rows[at]
  if (row === undefined || (row.kind !== 'assistant' && row.kind !== 'thinking')) return state
  const nextText =
    event.offset === undefined
      ? text
      : event.offset === row.text.length
        ? row.text + text
        : `${row.text.slice(0, event.offset)}${text}`
  const next = state.rows.slice()
  next[at] = { ...row, text: nextText, streaming: true }
  return { ...state, rows: next }
}

function toolDelta(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const at = rowIndex(state.rows, event.frameId ?? '')
  const row = at === -1 ? undefined : state.rows[at]
  if (row === undefined || row.kind !== 'tool') return state
  const text = event.text ?? ''
  const next = state.rows.slice()
  if (event.channel === 'tool_output') {
    const base = typeof row.output === 'string' ? row.output : ''
    const output =
      event.offset === undefined
        ? text
        : event.offset === base.length
          ? base + text
          : `${base.slice(0, event.offset)}${text}`
    next[at] = { ...row, output }
  } else {
    next[at] = { ...row, progress: { kind: event.channel ?? 'progress', text } }
  }
  return { ...state, rows: next }
}

function rowIndex(rows: readonly Row[], key: string): number {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index]?.key === key) return index
  }
  return -1
}

function runCompletedEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const turnId = event.runId
  if (turnId === undefined) return state
  const marked: TranscriptState = {
    ...state,
    turnStates: new Map(state.turnStates).set(turnId, turnStateOfOutcome(event.outcome)),
    turnUsage: event.usage === undefined ? state.turnUsage : new Map(state.turnUsage).set(turnId, event.usage),
  }
  return sealEvent(marked, event)
}

function turnStateOfOutcome(outcome: string | undefined): TurnState {
  if (outcome === 'failed' || outcome === 'error') return 'failed'
  if (outcome === 'interrupted' || outcome === 'aborted' || outcome === 'cancelled') return 'cancelled'
  return 'completed'
}

function sealEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const turnId = event.runId
  if (turnId === undefined) return state
  const turn = state.turns.get(turnId)
  if (turn === undefined) return state
  const turnRows = turnRowsOf(state.rows, turn)
  if (!hasProcessOf(turnRows.rows)) return state
  const key = `seal:${turnId}`
  const outcome = outcomeOfRun(event.outcome)
  const existing = existingSealIndex(turnRows, key)
  const oldSeal = existing === -1 ? undefined : state.rows[existing]
  const elapsedSeal = oldSeal?.kind === 'seal' ? oldSeal : undefined
  const seal = sealRowOf(state, event, turnId, turn, outcome, turnRows.rows, elapsedSeal)
  const settled = settleTurnRows(state.rows, turnRows.indices, outcome)
  if (existing !== -1) {
    settled[existing] = seal
    return { ...state, rows: settled }
  }

  insertSeal(settled, turnRows, turnId, seal)
  return { ...state, rows: settled }
}

interface TurnRows {
  readonly indices: readonly number[]
  readonly rows: readonly Row[]
}

function turnRowsOf(rows: readonly Row[], turn: number): TurnRows {
  const indices: number[] = []
  const found: Row[] = []
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]
    if (row === undefined) continue
    if (row.turn === turn) {
      indices.push(index)
      found.push(row)
    } else if (row.turn > 0 && row.turn < turn) {
      break
    }
  }
  indices.reverse()
  found.reverse()
  return { indices, rows: found }
}

function hasProcessOf(rows: readonly Row[]): boolean {
  return rows.some((row) => row.kind === 'thinking' || row.kind === 'tool')
}

function turnRowIndex(turnRows: TurnRows, relative: number): number {
  return relative === -1 ? -1 : (turnRows.indices[relative] ?? -1)
}

function existingSealIndex(turnRows: TurnRows, key: string): number {
  return turnRowIndex(
    turnRows,
    turnRows.rows.findIndex((row) => row.key === key),
  )
}

function insertSeal(settled: Row[], turnRows: TurnRows, turnId: string, seal: SealRow): void {
  const userAt = turnRowIndex(
    turnRows,
    turnRows.rows.findIndex((row) => row.key === `turn:${turnId}`),
  )
  const firstOfTurn = turnRows.indices[0] ?? settled.length
  const at = userAt === -1 ? firstOfTurn : userAt + 1
  settled.splice(at, 0, seal)
}

function sealRowOf(
  state: TranscriptState,
  event: TimelineEvent,
  turnId: string,
  turn: number,
  outcome: SealRow['outcome'],
  turnRows: readonly Row[],
  elapsed: SealRow | undefined,
): SealRow {
  const durationMs = event.durationMs ?? elapsed?.durationMs
  const startedAt = state.turnStarts.get(turnId) ?? elapsed?.startedAt
  const endedAt = event.endedAt ?? elapsed?.endedAt
  return {
    kind: 'seal',
    key: `seal:${turnId}`,
    turn,
    turnId,
    outcome,
    hasProcess: true,
    canCollapse: sealCanCollapse(outcome, turnRows),
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(durationMs === undefined ? {} : { durationMs }),
  }
}

function settleTurnRows(rows: readonly Row[], indices: readonly number[], outcome: SealRow['outcome']): Row[] {
  const settled = rows.slice()
  for (const index of indices) {
    const row = settled[index]
    if (row !== undefined) settled[index] = settleTurnRow(row, outcome)
  }
  return settled
}

function settleTurnRow(row: Row, outcome: SealRow['outcome']): Row {
  if (row.kind === 'tool' && row.state === 'running') {
    return { ...row, state: outcome === 'error' ? 'error' : 'done' }
  }
  if ((row.kind === 'thinking' || row.kind === 'assistant') && row.streaming) {
    return { ...row, streaming: false }
  }
  return row
}

function outcomeOfRun(outcome: string | undefined): SealRow['outcome'] {
  if (outcome === 'failed' || outcome === 'error') return 'error'
  if (outcome === 'interrupted' || outcome === 'aborted' || outcome === 'cancelled') return 'aborted'
  return 'completed'
}

function interactionEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const interaction = event.interaction
  if (interaction === undefined) return state
  const key = interaction.interactionId
  if (interaction.state !== 'pending') {
    const rows = remove(state.rows, [key])
    return rows.length === state.rows.length ? state : { ...state, rows }
  }
  if (state.rows.some((row) => row.key === key)) return state
  const turn = event.turnId === undefined ? 0 : turnOf(state, event.turnId)
  return {
    ...state,
    rows: [
      ...state.rows,
      {
        kind: 'interaction',
        key,
        turn,
        interactionKinds: interaction.interactionKind,
        state: interaction.state,
        request: interaction.request,
      },
    ],
  }
}

function runStartedEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const run = event.run
  if (run === undefined || run.kind !== 'turn') return state
  const turns = new Map(state.turns).set(run.turnId, run.ordinal)
  const turnStarts =
    run.startedAt === undefined ? state.turnStarts : new Map(state.turnStarts).set(run.turnId, run.startedAt)
  const turnStates = new Map(state.turnStates).set(run.turnId, run.state)
  const turnUsage = run.usage === undefined ? state.turnUsage : new Map(state.turnUsage).set(run.turnId, run.usage)
  const kind = run.origin.kind
  const turnOutline = new Map(state.turnOutline).set(run.turnId, {
    ordinal: run.ordinal,
    prompt: run.prompt ?? '',
    admissionId: run.triggerPromptId ?? run.turnId,
    isUser: kind === 'user' || kind === 'cron',
  })
  const row = userRowOf(run)
  return {
    ...state,
    rows: row === undefined ? state.rows : upsert(state.rows, row),
    turns,
    turnStarts,
    turnStates,
    turnUsage,
    turnOutline,
  }
}

function taskEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const task = event.task
  if (task === undefined) return state
  return { ...state, tasks: new Map(state.tasks).set(task.taskId, task) }
}

function taskOutputEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const taskId = event.taskId
  const existing = taskId === undefined ? undefined : state.tasks.get(taskId)
  if (taskId === undefined || existing === undefined) return state
  const text = event.text ?? ''
  const base = existing.outputTail ?? ''
  const outputTail = event.offset === undefined ? text : `${base.slice(0, event.offset)}${text}`
  return { ...state, tasks: new Map(state.tasks).set(taskId, { ...existing, outputTail }) }
}

function todoEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const todo = event.todo
  if (todo === undefined) return state
  return { ...state, todos: new Map(state.todos).set(todo.todoId, todo) }
}

function attachmentEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const attachment = event.attachment
  if (attachment === undefined) return state
  return { ...state, attachments: new Map(state.attachments).set(attachment.attachmentId, attachment) }
}

export function applyEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  switch (event.type) {
    case 'run.started':
    case 'run.queued':
      return runStartedEvent(state, event)
    case 'item.started':
    case 'item.completed':
    case 'item.failed':
    case 'notice.raised':
      return frameEvent(state, event)
    case 'item.delta':
      return deltaEvent(state, event)
    case 'item.removed':
      return event.ids === undefined ? state : { ...state, rows: remove(state.rows, event.ids) }
    case 'run.completed':
      return runCompletedEvent(state, event)
    case 'interaction.requested':
    case 'interaction.resolved':
      return interactionEvent(state, event)
    case 'context.compacted':
    case 'marker.raised':
      return markerEvent(state, event)
    case 'task.started':
    case 'task.finished':
      return taskEvent(state, event)
    case 'task.output':
      return taskOutputEvent(state, event)
    case 'todo.updated':
      return todoEvent(state, event)
    case 'attachment.added':
      return attachmentEvent(state, event)
    default:
      return state
  }
}

export function applyEvents(state: TranscriptState, events: readonly TimelineEvent[]): TranscriptState {
  let next = state
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]
    if (event === undefined) continue
    if (!isAppendEvent(event)) {
      next = applyEvent(next, event)
      continue
    }
    const merged = mergeAppendRun(events, index, event)
    next = applyEvent(next, merged.event)
    index = merged.end
  }
  return next
}

function mergeAppendRun(
  events: readonly TimelineEvent[],
  start: number,
  first: TimelineEvent,
): { readonly event: TimelineEvent; readonly end: number } {
  let end = start
  let length = first.text?.length ?? 0
  let parts: string[] | undefined
  while (end + 1 < events.length) {
    const following = events[end + 1]
    if (following === undefined || !continuesAppend(first, following, length)) break
    if (parts === undefined) parts = [first.text ?? '']
    parts.push(following.text ?? '')
    length += following.text?.length ?? 0
    end += 1
  }
  const event = parts === undefined ? first : { ...first, text: parts.join('') }
  return { event, end }
}

function isAppendEvent(event: TimelineEvent): boolean {
  if (event.offset === undefined || event.text === undefined) return false
  if (event.type === 'task.output') return true
  return (
    event.type === 'item.delta' &&
    (event.channel === 'text' || event.channel === 'thinking' || event.channel === 'tool_output')
  )
}

function continuesAppend(origin: TimelineEvent, following: TimelineEvent, length: number): boolean {
  if (!isAppendEvent(following) || following.type !== origin.type) return false
  if (origin.type === 'task.output') {
    if (following.taskId !== origin.taskId) return false
  } else if (following.frameId !== origin.frameId || following.channel !== origin.channel) {
    return false
  }
  return (origin.offset ?? 0) + length === following.offset
}

export function replyTurnTouched(event: TimelineEvent, state: TranscriptState): number | 'all' | null {
  switch (event.type) {
    case 'item.started':
    case 'item.completed':
    case 'item.failed':
    case 'notice.raised': {
      const frame = event.frame
      if (frame === undefined || frame.kind === 'thinking') return null
      if (frame.kind === 'text' && frame.role === 'user') return null
      return turnOf(state, event.turnId)
    }
    case 'item.delta': {
      if (event.channel !== 'text') return null
      const turnId = event.turnId ?? (event.frameId === undefined ? undefined : state.turnOfFrame.get(event.frameId))
      return turnOf(state, turnId)
    }
    case 'interaction.requested':
      return turnOf(state, event.turnId)
    case 'interaction.resolved':
      return event.turnId === undefined ? 'all' : turnOf(state, event.turnId)
    case 'item.removed':
      return 'all'
    default:
      return null
  }
}

function markerEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const item = event.item
  if (item === undefined || item.kind !== 'marker' || item.marker !== 'compaction') return state
  let turn = 0
  for (let index = state.rows.length - 1; index >= 0; index -= 1) {
    const candidate = state.rows[index]
    if (candidate !== undefined && candidate.turn > 0) {
      turn = candidate.turn
      break
    }
  }
  return { ...state, rows: upsert(state.rows, compactionRowOf(item, turn)) }
}

export function dropStartedSubmissions(state: TranscriptState, clientTurnIds: readonly string[]): TranscriptState {
  if (clientTurnIds.length === 0) return state
  const gone = new Set(clientTurnIds)
  const rows = state.rows.filter(
    (row) =>
      row.kind !== 'user' ||
      !row.key.startsWith('submission:') ||
      row.clientTurnId === undefined ||
      !gone.has(row.clientTurnId),
  )
  return rows.length === state.rows.length ? state : { ...state, rows }
}
