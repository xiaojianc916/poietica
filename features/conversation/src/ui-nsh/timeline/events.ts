/*
 * 增量事件 → 行。只处理界面画得出来的那几类；其余（用量、策略、检查点）由各自的功能页消费。
 * 行按 key 原地改写：同一条消息的流式追加不会换行，气泡不闪。
 */

import type {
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
import { compactionRowOf, noticeRowOf, type PageJSON, rowsFromPage } from './model'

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
  readonly task?: TaskJSON
  readonly taskId?: string
  readonly todo?: TodoJSON
  readonly ids?: readonly string[]
  readonly runId?: string
  readonly outcome?: string
  readonly durationMs?: number
  readonly usage?: TranscriptUsageJSON
  readonly error?: string
}

export interface TranscriptState {
  readonly rows: readonly Row[]
  readonly turns: ReadonlyMap<string, number>
  readonly turnOfFrame: ReadonlyMap<string, string>
  readonly turnStates: ReadonlyMap<string, TurnState>
  readonly turnUsage: ReadonlyMap<string, TranscriptUsageJSON>
  readonly turnOutline: ReadonlyMap<string, TurnOutlineJSON>
  readonly tasks: ReadonlyMap<string, TaskJSON>
  readonly todos: ReadonlyMap<string, TodoJSON>
}

export function emptyState(): TranscriptState {
  return {
    rows: [],
    turns: new Map(),
    turnOfFrame: new Map(),
    turnStates: new Map(),
    turnUsage: new Map(),
    turnOutline: new Map(),
    tasks: new Map(),
    todos: new Map(),
  }
}

interface TurnCollections {
  readonly turns: Map<string, number>
  readonly turnOfFrame: Map<string, string>
  readonly turnStates: Map<string, TurnState>
  readonly turnUsage: Map<string, TranscriptUsageJSON>
  readonly turnOutline: Map<string, TurnOutlineJSON>
}

function collectTurns(items: PageJSON['items']): TurnCollections {
  const turns = new Map<string, number>()
  const turnOfFrame = new Map<string, string>()
  const turnStates = new Map<string, TurnState>()
  const turnUsage = new Map<string, TranscriptUsageJSON>()
  const turnOutline = new Map<string, TurnOutlineJSON>()
  for (const item of items) {
    if (item.kind !== 'turn') continue
    turns.set(item.turnId, item.ordinal)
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
  return { turns, turnOfFrame, turnStates, turnUsage, turnOutline }
}

/** 快照整份替换。 */
export function stateFromPage(page: PageJSON): TranscriptState {
  const collected = collectTurns(page.items)
  const tasks = new Map<string, TaskJSON>()
  const todos = new Map<string, TodoJSON>()
  for (const task of page.tasks ?? []) tasks.set(task.taskId, task)
  for (const todo of page.todos ?? []) todos.set(todo.todoId, todo)
  return {
    rows: rowsFromPage(page),
    turns: collected.turns,
    turnOfFrame: collected.turnOfFrame,
    turnStates: collected.turnStates,
    turnUsage: collected.turnUsage,
    turnOutline: collected.turnOutline,
    tasks,
    todos,
  }
}

/** 往前翻了一页：更早的行接在前面，元数据表按当前优先合并（同键以现在的为准）。 */
export function mergeOlderState(current: TranscriptState, older: TranscriptState): TranscriptState {
  const known = new Set(current.rows.map((row) => row.key))
  return {
    rows: [...older.rows.filter((row) => !known.has(row.key)), ...current.rows],
    turns: new Map([...older.turns, ...current.turns]),
    turnOfFrame: new Map([...older.turnOfFrame, ...current.turnOfFrame]),
    turnStates: new Map([...older.turnStates, ...current.turnStates]),
    turnUsage: new Map([...older.turnUsage, ...current.turnUsage]),
    turnOutline: new Map([...older.turnOutline, ...current.turnOutline]),
    tasks: current.tasks,
    todos: current.todos,
  }
}

function upsert(rows: readonly Row[], row: Row): Row[] {
  const at = rows.findIndex((candidate) => candidate.key === row.key)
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
  if (run.prompt === undefined || run.prompt === '') return undefined
  return {
    kind: 'user',
    key: `turn:${run.turnId}`,
    turn: run.ordinal,
    text: run.prompt,
    ...(run.clientTurnId === undefined ? {} : { clientTurnId: run.clientTurnId }),
    skills: [],
    files: [],
    images: [],
  }
}

/** 一条帧事件（started / completed / failed）落到行上。 */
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
        ? { kind: 'user', key: frame.frameId, turn, text: frame.text, skills: [], files: [], images: [] }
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

/** 流式追加：offset 缺省表示整份替换，否则从该位置续写。 */
function deltaEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  if (event.frameId === undefined) return state
  if (event.channel === 'text' || event.channel === 'thinking') return textDelta(state, event)
  return toolDelta(state, event)
}

function textDelta(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const frameId = event.frameId ?? ''
  const text = event.text ?? ''
  const at = state.rows.findIndex((row) => row.key === frameId)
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
  const nextText = event.offset === undefined ? text : `${row.text.slice(0, event.offset)}${text}`
  const next = state.rows.slice()
  next[at] = { ...row, text: nextText, streaming: true }
  return { ...state, rows: next }
}

function toolDelta(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const at = state.rows.findIndex((row) => row.key === event.frameId)
  const row = at === -1 ? undefined : state.rows[at]
  if (row === undefined || row.kind !== 'tool') return state
  const text = event.text ?? ''
  const next = state.rows.slice()
  if (event.channel === 'tool_output') {
    const base = typeof row.output === 'string' ? row.output : ''
    next[at] = { ...row, output: event.offset === undefined ? text : `${base.slice(0, event.offset)}${text}` }
  } else {
    next[at] = { ...row, progress: { kind: event.channel ?? 'progress', text } }
  }
  return { ...state, rows: next }
}

/** 一轮结束：先记下这一轮的状态与用量（没有过程的轮也有终局），再按需插入封条。 */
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

/** 一轮结束：在用户气泡后面插入封条，过程行从此折在它下面（Electron 的 TurnSeal）。 */
function sealEvent(state: TranscriptState, event: TimelineEvent): TranscriptState {
  const turnId = event.runId
  if (turnId === undefined) return state
  const turn = state.turns.get(turnId)
  if (turn === undefined) return state
  const hasProcess = state.rows.some((row) => row.turn === turn && (row.kind === 'thinking' || row.kind === 'tool'))
  if (!hasProcess) return state
  const key = `seal:${turnId}`
  const outcome = outcomeOfRun(event.outcome)
  /* 轮一收口，这轮里还挂着「运行/流式」的行就地落定：封条后不能再闪，组头退回账目（原版 isInFlight 随本轮结束而灭）。 */
  const settled = state.rows.map((row) => {
    if (row.turn !== turn) return row
    if (row.kind === 'tool' && row.state === 'running')
      return { ...row, state: outcome === 'error' ? 'error' : 'done' } as const
    if ((row.kind === 'thinking' || row.kind === 'assistant') && row.streaming)
      return { ...row, streaming: false } as const
    return row
  })
  const existing = settled.findIndex((row) => row.key === key)
  const oldSeal = existing === -1 ? undefined : settled[existing]
  const durationMs = event.durationMs ?? (oldSeal?.kind === 'seal' ? oldSeal.durationMs : undefined)
  const seal: SealRow = {
    kind: 'seal',
    key,
    turn,
    turnId,
    outcome,
    hasProcess,
    ...(durationMs === undefined ? {} : { durationMs }),
  }
  if (existing !== -1) {
    const rows = settled.slice()
    rows[existing] = seal
    return { ...state, rows }
  }

  const userAt = settled.findIndex((row) => row.key === `turn:${turnId}`)
  const firstOfTurn = settled.findIndex((row) => row.turn === turn)
  const at = userAt !== -1 ? userAt + 1 : firstOfTurn !== -1 ? firstOfTurn : settled.length
  return { ...state, rows: [...settled.slice(0, at), seal, ...settled.slice(at)] }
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

/** 应用一条事件；不改变状态时返回同一个对象（界面据此跳过重排）。 */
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
    default:
      return state
  }
}

/** 压缩标记：挂到最近一条有轮号的行上；同一 markerId 原地改写。 */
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

/**
 * 删掉已经被真实轮次接手的提交气泡。
 *
 * 只删 `submission:` 行：`run.started` 写入的真实用户行（`turn:<turnId>`）也带着同一个
 * clientTurnId，按号连它一起删会让界面回退到末尾追加的提交行，气泡就跑到流式回答下面去了。
 */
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
