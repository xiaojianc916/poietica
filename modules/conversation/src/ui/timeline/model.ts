export interface AgentRefJSON {
  readonly agentId: string
  readonly role?: 'child' | 'member'
}

export interface TranscriptSkillActivationJSON {
  readonly skillName: string
  readonly skillArgs?: string
}

export interface TurnOriginJSON {
  readonly kind: string
  readonly skillActivations?: readonly TranscriptSkillActivationJSON[]
}

export function skillNamesOf(origin: TurnOriginJSON | undefined): readonly string[] {
  return origin?.skillActivations?.map((activation) => activation.skillName) ?? []
}

export function automationPromptOf(text: string): string {
  let body = text.replaceAll('\r\n', '\n').trim()
  if (body.startsWith('【定时任务】')) {
    const head = body.indexOf('\n\n')
    if (head !== -1) body = body.slice(head + 2)
  }
  const tail = body.lastIndexOf('\n\n')
  if (tail !== -1) {
    const last = body.slice(tail + 2).trim()
    if (last.startsWith('（') && last.includes('automation_report') && last.endsWith('）')) body = body.slice(0, tail)
  }
  const trimmed = body.trim()
  return trimmed === '' ? text.trim() : trimmed
}

export interface ToolFrame {
  readonly kind: 'tool'
  readonly frameId: string
  readonly toolCallId: string
  readonly name: string
  readonly state: 'running' | 'done' | 'error'
  readonly input?: unknown
  readonly inputPending?: true
  readonly intent?: string
  readonly output?: unknown
  readonly error?: string
  readonly progress?: { readonly kind: string; readonly text?: string; readonly percent?: number }
  readonly agentRefs?: readonly AgentRefJSON[]
}

interface TextFrame {
  readonly kind: 'text'
  readonly frameId: string
  readonly role: 'user' | 'assistant'
  readonly text: string
  readonly attachmentIds?: readonly string[]
  readonly origin?: TurnOriginJSON
}

interface ThinkingFrame {
  readonly kind: 'thinking'
  readonly frameId: string
  readonly text: string
}

interface NoticeFrame {
  readonly kind: 'notice'
  readonly frameId: string
  readonly level: 'error' | 'warning' | 'info'
  readonly source?: string
  readonly message: string
  readonly detail?: unknown
}
export interface SessionLinkJSON {
  readonly state: 'retrying' | 'recovered' | 'severed'
  readonly reason: string
  readonly attempt?: number
  readonly of?: number
  readonly retryAt?: number
  readonly attempts?: number
}

export interface LinkRow {
  readonly kind: 'link'
  readonly key: string
  readonly turn: number
  readonly link: SessionLinkJSON
}

export interface LinkFrame {
  readonly kind: 'link'
  readonly frameId: string
  readonly link: SessionLinkJSON
}

export type Frame = TextFrame | ThinkingFrame | ToolFrame | NoticeFrame | LinkFrame

export interface TranscriptUsageJSON {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cachedTokens?: number
  readonly cost?: number
}

export type TurnState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export interface TurnJSON {
  readonly kind: 'turn'
  readonly turnId: string
  readonly ordinal: number
  readonly state: TurnState
  readonly origin: TurnOriginJSON
  readonly prompt?: string
  readonly triggerPromptId?: string
  readonly clientTurnId?: string
  readonly attachmentIds?: readonly string[]
  readonly startedAt?: string
  readonly endedAt?: string
  readonly durationMs?: number
  readonly usage?: TranscriptUsageJSON
  readonly steps: readonly {
    readonly stepId: string
    readonly state: string
    readonly startedAt?: string
    readonly endedAt?: string
    readonly frames: readonly Frame[]
  }[]
  readonly error?: string
}

export interface MarkerJSON {
  readonly kind: 'marker'
  readonly markerId: string
  readonly marker: string
  readonly payload?: unknown
  readonly at?: string
}

interface TaskRefJSON {
  readonly kind: 'taskref'
  readonly refId: string
  readonly taskId: string
}

export type ItemJSON = TurnJSON | MarkerJSON | TaskRefJSON

export interface InteractionJSON {
  readonly interactionId: string
  readonly interactionKind: 'approval' | 'plan' | 'question' | 'confirm' | 'select' | 'input'
  readonly state: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'answered' | 'dismissed'
  readonly request?: unknown
  readonly toolCallId?: string
}

export type TaskKind = 'shell' | 'subagent' | 'tool' | 'other'
export type TaskState = 'running' | 'completed' | 'failed' | 'timed_out' | 'killed' | 'lost'

export interface TodoItemJSON {
  readonly title: string
  readonly status: 'pending' | 'in_progress' | 'done'
}

export interface TodoJSON {
  readonly todoId: string
  readonly items: readonly TodoItemJSON[]
  readonly updatedAt?: string
}

export interface TaskJSON {
  readonly taskId: string
  readonly kind: TaskKind
  readonly state: TaskState
  readonly detached: boolean
  readonly description?: string
  readonly agentId?: string
  readonly outputTail?: string
  readonly startedAt?: string
  readonly endedAt?: string
  readonly resultSummary?: string
  readonly error?: string
  readonly stateReason?: string
}

export interface SubagentView {
  readonly agentId: string
  readonly description: string
  readonly status: TaskState
  readonly startedAt?: number
  readonly endedAt?: number
}

function timeOf(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const at = Date.parse(value)
  return Number.isFinite(at) ? at : undefined
}

const ASSIGNMENT_PREAMBLE = /^\s*Complete\s+assignment\s+thoroughly\s*:\s*/i

function taskSummary(value: string | undefined): string {
  return (value ?? '').replace(ASSIGNMENT_PREAMBLE, '').replace(/\s+/g, ' ').trim()
}

export function subagentsOf(tasks: ReadonlyMap<string, TaskJSON>): readonly SubagentView[] {
  const out: SubagentView[] = []
  for (const task of tasks.values()) {
    if (task.kind !== 'subagent') continue
    const startedAt = timeOf(task.startedAt)
    const endedAt = timeOf(task.endedAt)
    out.push({
      agentId: task.agentId ?? task.taskId,
      description: taskSummary(task.description) || task.taskId,
      status: task.state,
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(endedAt === undefined ? {} : { endedAt }),
    })
  }
  return out
}

export interface BackgroundTaskView {
  readonly taskId: string
  readonly description: string
  readonly status: TaskState
  readonly startedAt?: number
  readonly endedAt?: number
  readonly resultSummary?: string
}

export function backgroundTaskOf(task: TaskJSON): BackgroundTaskView | null {
  if (!task.detached || task.kind === 'subagent') return null
  const startedAt = timeOf(task.startedAt)
  const endedAt = timeOf(task.endedAt)
  return {
    taskId: task.taskId,
    description: task.description ?? task.taskId,
    status: task.state,
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(task.resultSummary === undefined || task.resultSummary === '' ? {} : { resultSummary: task.resultSummary }),
  }
}

export function backgroundTasksOf(tasks: ReadonlyMap<string, TaskJSON>): readonly BackgroundTaskView[] {
  const out: BackgroundTaskView[] = []
  for (const task of tasks.values()) {
    const view = backgroundTaskOf(task)
    if (view !== null) out.push(view)
  }
  return out
}

export function latestTodoItemsOf(todos: ReadonlyMap<string, TodoJSON>): readonly TodoItemJSON[] {
  let latest: TodoJSON | undefined
  for (const todo of todos.values()) {
    if (latest === undefined || (todo.updatedAt ?? '') >= (latest.updatedAt ?? '')) latest = todo
  }
  return latest === undefined || latest.items.length === 0 ? [] : latest.items
}

export interface AttachmentJSON {
  readonly attachmentId: string
  readonly mediaType: string
  readonly name?: string
  readonly size?: number
  readonly source?: { readonly kind: 'blob'; readonly sha256: string }
  readonly placeholder?: string
}

export interface PageJSON {
  readonly items: readonly ItemJSON[]
  readonly interactions?: readonly InteractionJSON[]
  readonly tasks?: readonly TaskJSON[]
  readonly todos?: readonly TodoJSON[]
  readonly attachments?: readonly AttachmentJSON[]
  readonly hasMoreOlder?: boolean
  readonly outline?: readonly OutlineEntryJSON[]
}

export interface OutlineEntryJSON {
  readonly turnId: string
  readonly ordinal: number
  readonly prompt: string
  readonly reply?: string | null
}

export interface TurnOutlineJSON {
  readonly ordinal: number
  readonly prompt: string
  readonly admissionId: string
  readonly isUser: boolean
}

export interface SubmissionJSON {
  readonly clientTurnId: string
  readonly threadId: string
  readonly text: string
  readonly origin: 'user' | 'automation'
  readonly status: 'pending' | 'started' | 'queued' | 'failed'
  readonly deliverAs: 'turn' | 'steer' | 'followUp'
  readonly turnId: string | null
  readonly error: { readonly code: string; readonly message: string } | null
  readonly rev: number
  readonly createdAt: number
  readonly attachments: readonly {
    readonly id: string
    readonly name: string
    readonly mime: string
    readonly kind: 'image' | 'file'
    readonly size: number
    readonly previewUrl: string | null
    readonly previewData?: string
  }[]
  readonly skills: readonly string[]
}

export interface UserRow {
  readonly kind: 'user'
  readonly key: string
  readonly turn: number
  readonly text: string
  readonly clientTurnId?: string
  readonly attachmentIds?: readonly string[]
  readonly undelivered?: boolean
  readonly automation?: string
  readonly skills: readonly string[]
  readonly files: readonly { readonly name: string; readonly meta: string }[]
  readonly images: readonly { readonly name: string; readonly previewData?: string }[]
}

export interface AssistantRow {
  readonly kind: 'assistant'
  readonly key: string
  readonly turn: number
  readonly text: string
  readonly streaming: boolean
}

export interface ThinkingRow {
  readonly kind: 'thinking'
  readonly key: string
  readonly turn: number
  readonly text: string
  readonly streaming: boolean
}

export interface ToolRowImage {
  readonly attachmentId: string
  readonly name: string
  readonly mime: string
  readonly src: string | null
  readonly pending: boolean
  readonly width?: number
  readonly height?: number
  readonly caption?: string
}

export interface ToolRow {
  readonly kind: 'tool'
  readonly key: string
  readonly turn: number
  readonly toolCallId: string
  readonly name: string
  readonly state: 'running' | 'done' | 'error'
  readonly input?: unknown
  readonly inputPending?: boolean
  readonly output?: unknown
  readonly error?: string
  readonly progress?: { readonly kind: string; readonly text?: string; readonly percent?: number }
  readonly agentRefs?: readonly AgentRefJSON[]
  readonly image?: ToolRowImage
}

export interface NoticeRow {
  readonly kind: 'notice'
  readonly key: string
  readonly turn: number
  readonly level: 'error' | 'warning'
  readonly text: string
}

export interface CompactionRow {
  readonly kind: 'compaction'
  readonly key: string
  readonly turn: number
  readonly state: 'running' | 'completed' | 'cancelled' | 'failed'
  readonly handoff: boolean
  readonly tokensBefore?: number
  readonly tokensAfter?: number
  readonly summary?: string
  readonly error?: string
  readonly warning?: string
  readonly superseded?: boolean
}

export interface RetryRow {
  readonly kind: 'retry'
  readonly key: string
  readonly turn: number
  readonly state: 'running' | 'failed' | 'cancelled'
  readonly attempt: number
  readonly maxAttempts: number
  readonly errors: readonly string[]
}

export interface InteractionRow {
  readonly kind: 'interaction'
  readonly key: string
  readonly turn: number
  readonly interactionKinds: InteractionJSON['interactionKind']
  readonly state: InteractionJSON['state']
  readonly request: unknown
}

export interface SealRow {
  readonly kind: 'seal'
  readonly key: string
  readonly turn: number
  readonly turnId: string
  readonly outcome: 'completed' | 'aborted' | 'error'
  readonly startedAt?: string
  readonly endedAt?: string
  readonly durationMs?: number
  readonly hasProcess: boolean
  readonly canCollapse: boolean
}

export type Row =
  | UserRow
  | AssistantRow
  | ThinkingRow
  | ToolRow
  | NoticeRow
  | CompactionRow
  | RetryRow
  | InteractionRow
  | LinkRow
  | SealRow

const COMPACTION_STATES = new Set(['running', 'completed', 'cancelled', 'failed'])

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

export function compactionRowOf(marker: MarkerJSON, turn: number): CompactionRow {
  const payload = recordOf(marker.payload)
  const state =
    typeof payload.state === 'string' && COMPACTION_STATES.has(payload.state)
      ? (payload.state as CompactionRow['state'])
      : 'running'
  const summary = nonEmpty(payload.shortSummary) ?? nonEmpty(payload.summary)
  const tokensBefore = tokenCount(payload.tokensBefore)
  const tokensAfter = tokenCount(payload.tokensAfter)
  const error = nonEmpty(payload.error)
  const warning = nonEmpty(payload.warning)
  const handoff = payload.method === 'handoff' || payload.action === 'handoff'
  return {
    kind: 'compaction',
    key: marker.markerId,
    turn,
    state,
    handoff,
    ...(tokensBefore === undefined ? {} : { tokensBefore }),
    ...(tokensAfter === undefined ? {} : { tokensAfter }),
    ...(summary === undefined ? {} : { summary }),
    ...(error === undefined ? {} : { error }),
    ...(warning === undefined ? {} : { warning }),
    ...(payload.superseded === true ? { superseded: true } : {}),
  }
}

const RETRY_STATES = new Set(['running', 'failed', 'cancelled', 'recovered'])
const RETRY_SOURCE = 'auto_retry'

function retryRowOf(turn: number, frame: NoticeFrame): RetryRow | null | undefined {
  if (frame.source !== RETRY_SOURCE) return undefined
  const detail = recordOf(frame.detail)
  const raw = detail.retry
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const retry = raw as Record<string, unknown>
  const state = retry.state
  const attempt = retry.attempt
  const maxAttempts = retry.maxAttempts
  const errors = retry.errors
  if (typeof state !== 'string' || !RETRY_STATES.has(state)) return undefined
  if (typeof attempt !== 'number' || !Number.isInteger(attempt) || attempt < 0) return undefined
  if (typeof maxAttempts !== 'number' || !Number.isInteger(maxAttempts) || maxAttempts < 0) return undefined
  if (!Array.isArray(errors) || !errors.every((error) => typeof error === 'string')) return undefined
  if (state === 'recovered') return null
  return {
    kind: 'retry',
    key: frame.frameId,
    turn,
    state: state as RetryRow['state'],
    attempt,
    maxAttempts,
    errors: errors as readonly string[],
  }
}

export function noticeRowOf(turn: number, frame: NoticeFrame): Row | null | undefined {
  if (frame.level === 'info') return undefined
  const retry = retryRowOf(turn, frame)
  if (retry !== undefined) return retry
  return { kind: 'notice', key: frame.frameId, turn, level: frame.level, text: frame.message }
}

function frameRow(turn: number, frame: Frame): Row | null | undefined {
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
        : { kind: 'assistant', key: frame.frameId, turn, text: frame.text, streaming: false }
    case 'thinking':
      return { kind: 'thinking', key: frame.frameId, turn, text: frame.text, streaming: false }
    case 'tool':
      return toolRow(turn, frame)
    case 'notice':
      return noticeRowOf(turn, frame)
    case 'link':
      return { kind: 'link', key: frame.frameId, turn, link: frame.link }
  }
}

function toolRow(turn: number, frame: ToolFrame): ToolRow {
  return {
    kind: 'tool',
    key: frame.frameId,
    turn,
    toolCallId: frame.toolCallId,
    name: frame.name,
    state: frame.state,
    ...(frame.input === undefined ? {} : { input: frame.input }),
    ...(frame.inputPending === true ? { inputPending: true } : {}),
    ...(frame.output === undefined ? {} : { output: frame.output }),
    ...(frame.error === undefined ? {} : { error: frame.error }),
    ...(frame.progress === undefined ? {} : { progress: frame.progress }),
    ...(frame.agentRefs === undefined ? {} : { agentRefs: frame.agentRefs }),
  }
}

export function rowsFromPage(page: PageJSON): Row[] {
  const turns = page.items.filter((item): item is TurnJSON => item.kind === 'turn')
  const first = turns[0]
  const { leading, byTurn } = markersOf(page, first?.ordinal ?? 0)
  const rows: Row[] = first === undefined ? [] : leading.map((marker) => compactionRowOf(marker, first.ordinal))
  for (const turn of turns) rows.push(...rowsOfTurn(turn, byTurn.get(turn.ordinal) ?? []))
  return rows
}

function markersOf(
  page: PageJSON,
  firstOrdinal: number,
): { readonly leading: readonly MarkerJSON[]; readonly byTurn: ReadonlyMap<number, readonly MarkerJSON[]> } {
  const leading: MarkerJSON[] = []
  const byTurn = new Map<number, MarkerJSON[]>()
  let lastOrdinal = firstOrdinal
  let seenTurn = false
  for (const item of page.items) {
    if (item.kind === 'turn') {
      seenTurn = true
      lastOrdinal = item.ordinal
      continue
    }
    if (item.kind !== 'marker' || item.marker !== 'compaction') continue
    if (!seenTurn) {
      leading.push(item)
      continue
    }
    const held = byTurn.get(lastOrdinal)
    if (held === undefined) byTurn.set(lastOrdinal, [item])
    else held.push(item)
  }
  return { leading, byTurn }
}

function rowsOfTurn(turn: TurnJSON, markers: readonly MarkerJSON[]): Row[] {
  const rows: Row[] = []
  const user = userRowOf(turn)
  if (user !== undefined) rows.push(user)
  const frameRows = frameRowsOf(turn, markers)
  const outcome = outcomeOf(turn.state)
  if (outcome !== undefined) {
    const seal = sealOf(turn, frameRows, outcome)
    if (seal !== undefined) rows.push(seal)
  }
  rows.push(...frameRows)
  if (turn.error !== undefined && turn.error !== '') {
    rows.push({
      kind: 'notice',
      key: `turn-error:${turn.turnId}`,
      turn: turn.ordinal,
      level: 'error',
      text: turn.error,
    })
  }
  return rows
}

function frameRowsOf(turn: TurnJSON, markers: readonly MarkerJSON[]): Row[] {
  const blocks = turn.steps.map((step) => ({
    start: timeOf(step.startedAt) ?? timeOf(step.endedAt),
    rows: step.frames.flatMap((frame): Row[] => {
      const row = frameRow(turn.ordinal, frame)
      return row === undefined || row === null ? [] : [row]
    }),
  }))
  const placed = markers
    .map((marker, order) => ({ row: compactionRowOf(marker, turn.ordinal), at: timeOf(marker.at), order }))
    .toSorted((left, right) => {
      if (left.at === undefined || right.at === undefined) {
        if (left.at === right.at) return left.order - right.order
        return left.at === undefined ? 1 : -1
      }
      return left.at - right.at || left.order - right.order
    })
  const slots = placed.map((marker) => slotOf(blocks, marker.at))
  const out: Row[] = []
  for (let slot = 0; slot <= blocks.length; slot += 1) {
    placed.forEach((marker, index) => {
      if (slots[index] === slot) out.push(marker.row)
    })
    const block = blocks[slot]
    if (block !== undefined) out.push(...block.rows)
  }
  return out
}

function slotOf(blocks: readonly { readonly start: number | undefined }[], at: number | undefined): number {
  if (at === undefined) return blocks.length
  let slot = 0
  for (let index = 0; index < blocks.length; index += 1) {
    const start = blocks[index]?.start
    if (start === undefined) continue
    if (start > at) break
    slot = index + 1
  }
  return slot
}

function userRowOf(turn: TurnJSON): Row | undefined {
  if ((turn.prompt === undefined || turn.prompt === '') && (turn.attachmentIds?.length ?? 0) === 0) return undefined
  const prompt = turn.prompt ?? ''
  return {
    kind: 'user',
    key: `turn:${turn.turnId}`,
    turn: turn.ordinal,
    text: turn.origin.kind === 'cron' ? automationPromptOf(prompt) : prompt,
    ...(turn.clientTurnId === undefined ? {} : { clientTurnId: turn.clientTurnId }),
    ...(turn.attachmentIds === undefined ? {} : { attachmentIds: turn.attachmentIds }),
    skills: skillNamesOf(turn.origin),
    files: [],
    images: [],
  }
}

function outcomeOf(state: TurnJSON['state']): SealRow['outcome'] | undefined {
  if (state === 'completed') return 'completed'
  if (state === 'cancelled') return 'aborted'
  if (state === 'failed') return 'error'
  return undefined
}

// 中途插话指用户的话出现在本轮已有产出之后；有插话的回合过程里夹着用户的话，不收起
export function interjectedIn(rows: readonly Row[]): boolean {
  let worked = false
  for (const row of rows) {
    if (row.kind === 'assistant' || row.kind === 'thinking' || row.kind === 'tool') {
      worked = true
      continue
    }
    if (worked && row.kind === 'user') return true
  }
  return false
}

export function sealCanCollapse(outcome: SealRow['outcome'], rows: readonly Row[]): boolean {
  return outcome === 'completed' && !interjectedIn(rows)
}

function sealOf(turn: TurnJSON, rows: readonly Row[], outcome: SealRow['outcome']): SealRow | undefined {
  const hasProcess = rows.some((row) => row.kind === 'thinking' || row.kind === 'tool')
  if (!hasProcess) return undefined
  return {
    kind: 'seal',
    key: `seal:${turn.turnId}`,
    turn: turn.ordinal,
    turnId: turn.turnId,
    outcome,
    hasProcess,
    canCollapse: sealCanCollapse(outcome, rows),
    ...(turn.startedAt === undefined ? {} : { startedAt: turn.startedAt }),
    ...(turn.endedAt === undefined ? {} : { endedAt: turn.endedAt }),
    ...(turn.durationMs === undefined ? {} : { durationMs: turn.durationMs }),
  }
}

export function submissionRow(submission: SubmissionJSON): UserRow | undefined {
  const visible = submission.deliverAs === 'turn' ? submission.status !== 'queued' : submission.status === 'failed'
  if (!visible) return undefined
  return {
    kind: 'user',
    key: `submission:${submission.clientTurnId}`,
    turn: 0,
    text: submission.origin === 'automation' ? automationPromptOf(submission.text) : submission.text,
    clientTurnId: submission.clientTurnId,
    undelivered: submission.status === 'failed',
    skills: submission.skills,
    files: submission.attachments
      .filter((attachment) => attachment.kind === 'file')
      .map((attachment) => ({ name: attachment.name, meta: '' })),
    images: submission.attachments
      .filter((attachment) => attachment.kind === 'image')
      .map((attachment) => ({
        name: attachment.name,
        ...(attachment.previewData === undefined ? {} : { previewData: attachment.previewData }),
      })),
  }
}
