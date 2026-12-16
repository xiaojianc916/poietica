/*
 * 时间线投影：Core 交来的页与增量事件，折成界面要画的行。
 *
 * 事实来源只有这一条：快照（timeline.subscribe）与增量（timeline.events）。
 * 提交行（submissions）另存一份，只补「还没有真实轮次」的那几句 —— Core 一旦开了轮，
 * 真正的用户气泡从 run.started 的 prompt 来，提交行就此退场。
 * 这里不依赖 React / DOM，行是纯 JSON，便于测试与像素夹具。
 */

export interface AgentRefJSON {
  readonly agentId: string
  readonly role?: 'child' | 'member'
}

export interface ToolFrame {
  readonly kind: 'tool'
  readonly frameId: string
  readonly toolCallId: string
  readonly name: string
  readonly state: 'running' | 'done' | 'error'
  readonly input?: unknown
  /** 参数还在流（streamInput 工具）：入参只是预览，工具还没开始跑。 */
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
  readonly origin: { readonly kind: string }
  readonly prompt?: string
  readonly triggerPromptId?: string
  readonly clientTurnId?: string
  /** 提交时带的附件号；Core 页载荷只回号，文件名/类型由 TimelineSession 再向 attachments.get 取。 */
  readonly attachmentIds?: readonly string[]
  readonly durationMs?: number
  readonly usage?: TranscriptUsageJSON
  readonly steps: readonly {
    readonly stepId: string
    readonly state: string
    readonly frames: readonly Frame[]
  }[]
  readonly error?: string
}

export interface MarkerJSON {
  readonly kind: 'marker'
  readonly markerId: string
  readonly marker: string
  readonly payload?: unknown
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

/** 任务表 → 子代理表（`kind === 'subagent'` 的那些，照原版 subagentOf）。 */
export function subagentsOf(tasks: ReadonlyMap<string, TaskJSON>): readonly SubagentView[] {
  const out: SubagentView[] = []
  for (const task of tasks.values()) {
    if (task.kind !== 'subagent') continue
    const startedAt = timeOf(task.startedAt)
    const endedAt = timeOf(task.endedAt)
    out.push({
      agentId: task.agentId ?? task.taskId,
      description: task.description ?? task.taskId,
      status: task.state,
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(endedAt === undefined ? {} : { endedAt }),
    })
  }
  return out
}

/** 后台作业（非子代理的 detached task）：状态条的「N 运行中」与停止钮读它。 */
export interface BackgroundTaskView {
  readonly taskId: string
  readonly description: string
  readonly status: TaskState
  readonly startedAt?: number
  readonly endedAt?: number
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
  }
}

/** 任务表 → 后台作业表（非子代理的 detached task；子代理走 subagentsOf）。 */
export function backgroundTasksOf(tasks: ReadonlyMap<string, TaskJSON>): readonly BackgroundTaskView[] {
  const out: BackgroundTaskView[] = []
  for (const task of tasks.values()) {
    const view = backgroundTaskOf(task)
    if (view !== null) out.push(view)
  }
  return out
}

/** 快照里可能有多份待办（引擎按 todoId 记账），面板只画最近更新的那一份；没有或全空为空数组。 */
export function latestTodoItemsOf(todos: ReadonlyMap<string, TodoJSON>): readonly TodoItemJSON[] {
  let latest: TodoJSON | undefined
  for (const todo of todos.values()) {
    if (latest === undefined || (todo.updatedAt ?? '') >= (latest.updatedAt ?? '')) latest = todo
  }
  return latest === undefined || latest.items.length === 0 ? [] : latest.items
}

export interface PageJSON {
  readonly items: readonly ItemJSON[]
  readonly interactions?: readonly InteractionJSON[]
  readonly tasks?: readonly TaskJSON[]
  readonly todos?: readonly TodoJSON[]
  readonly hasMoreOlder?: boolean
  /** 整条对话的轮次目录（rigid / cold entries）：minimap 用，尚未载入的轮也在里面。 */
  readonly outline?: readonly OutlineEntryJSON[]
}

export interface OutlineEntryJSON {
  readonly turnId: string
  readonly ordinal: number
  readonly prompt: string
  readonly reply?: string | null
}

/** 已载入轮次在目录里的身份与题面（正文答复由行现算）。 */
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
    /** 本地图片缩略图（仅本次会话发送时由草稿带过来的预览，线路上没有）。 */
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
}

export interface NoticeRow {
  readonly kind: 'notice'
  readonly key: string
  readonly turn: number
  readonly level: 'error' | 'warning'
  readonly text: string
}

/** 一次上下文压缩（omp 的 marker `compaction`）；字段由原版 compactionMarkerPayload 的同一套词表读。 */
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

/** 自动重试那一格（notice 帧 source=auto_retry，detail.retry 里带进展）；成功恢复时不画。 */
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

/**
 * 一轮结束后的封条：过程折在它下面，点开才展开。终局决定文案与能不能折 ——
 * 被打断与出错的那一轮永远摊开（人要看的是它坏在哪）。
 */
export interface SealRow {
  readonly kind: 'seal'
  readonly key: string
  readonly turn: number
  readonly turnId: string
  readonly outcome: 'completed' | 'aborted' | 'error'
  readonly durationMs?: number
  readonly hasProcess: boolean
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

/** 压缩标记 → 行；认不出的载荷按 running 兜底（与 compactionMarkerPayload 同一条规则）。 */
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

/** 自动重试的 notice 帧 → RetryRow；recovered 返回 null（这一格撤掉）；不是或形状不对返回 undefined（照普通提示）。 */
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

/**
 * 提示帧 → 行。info 没有样子（原版投影不收）；自动重试走 RetryRow；其余 error/warning 走 ErrorNotice。
 * null = 这一帧要撤掉已有行（重试恢复）。
 */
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
        ? { kind: 'user', key: frame.frameId, turn, text: frame.text, skills: [], files: [], images: [] }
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

/** 快照 → 行。轮的顺序即 items 的顺序，帧的顺序即 steps/frames 的顺序。 */
export function rowsFromPage(page: PageJSON): Row[] {
  const rows: Row[] = []
  const firstTurn = page.items.find((item): item is TurnJSON => item.kind === 'turn')?.ordinal ?? 0
  let lastTurn = firstTurn
  for (const item of page.items) {
    if (item.kind === 'turn') {
      lastTurn = item.ordinal
      rows.push(...rowsOfTurn(item))
    } else if (item.kind === 'marker' && item.marker === 'compaction') {
      rows.push(compactionRowOf(item, lastTurn))
    }
  }
  return rows
}

function rowsOfTurn(turn: TurnJSON): Row[] {
  const rows: Row[] = []
  if (turn.prompt !== undefined && turn.prompt !== '') {
    rows.push({
      kind: 'user',
      key: `turn:${turn.turnId}`,
      turn: turn.ordinal,
      text: turn.prompt,
      ...(turn.clientTurnId === undefined ? {} : { clientTurnId: turn.clientTurnId }),
      skills: [],
      files: [],
      images: [],
    })
  }
  const frames = turn.steps.flatMap((step) => step.frames)
  const outcome = outcomeOf(turn.state)
  if (outcome !== undefined) {
    const seal = sealOf(turn, frames, outcome)
    if (seal !== undefined) rows.push(seal)
  }
  for (const frame of frames) {
    const row = frameRow(turn.ordinal, frame)
    if (row !== undefined && row !== null) rows.push(row)
  }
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

function outcomeOf(state: TurnJSON['state']): SealRow['outcome'] | undefined {
  if (state === 'completed') return 'completed'
  if (state === 'cancelled') return 'aborted'
  if (state === 'failed') return 'error'
  return undefined
}

/** 只有过程才有折起来的意义：没有思考与工具的一轮不画封条。 */
function sealOf(turn: TurnJSON, frames: readonly Frame[], outcome: SealRow['outcome']): SealRow | undefined {
  const hasProcess = frames.some((frame) => frame.kind === 'thinking' || frame.kind === 'tool')
  if (!hasProcess) return undefined
  return {
    kind: 'seal',
    key: `seal:${turn.turnId}`,
    turn: turn.ordinal,
    turnId: turn.turnId,
    outcome,
    hasProcess,
    ...(turn.durationMs === undefined ? {} : { durationMs: turn.durationMs }),
  }
}

/** 快照里的待答交互：只画还需要人回答的那些，已解决的由正文里的那一格自己收掉。 */
export function interactionRowsOf(
  interactions: readonly InteractionJSON[],
  turnOf: (toolCallId?: string) => number,
): InteractionRow[] {
  return interactions
    .filter((interaction) => interaction.state === 'pending')
    .map((interaction) => ({
      kind: 'interaction' as const,
      key: interaction.interactionId,
      turn: turnOf(interaction.toolCallId),
      interactionKinds: interaction.interactionKind,
      state: interaction.state,
      request: interaction.request,
    }))
}

/*
 * 提交行的气泡：只在正文里还没有同一句的真实轮次时出现（去重由 thread-session 的 #recompute 做）。
 *
 * 三种状态都要画，别在 started 时就摘掉 —— 那会让气泡「先显示后消失再出现」：
 * Core 收到提交后 status 变 started、turnId 也填上，但真实轮次要等时间线快照/增量到达才进正文，
 * 中间那段空隙里气泡就没了。原版（transcript-store 的 withSubmissionRows）对 deliverAs='turn'
 * 只排除 queued，pending / started 都保留，直到 seen 里出现同一条 clientTurnId。
 *
 * 定时任务投进来的那段话（origin === 'automation'）一律不画：它不是人打的字。
 */
export function submissionRow(submission: SubmissionJSON): UserRow | undefined {
  if (submission.origin === 'automation') return undefined
  if (submission.status === 'queued') return undefined
  return {
    kind: 'user',
    key: `submission:${submission.clientTurnId}`,
    turn: 0,
    text: submission.text,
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
