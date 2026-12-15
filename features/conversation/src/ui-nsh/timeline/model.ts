/*
 * 时间线投影：Core 交来的页与增量事件，折成界面要画的行。
 *
 * 事实来源只有这一条：快照（timeline.subscribe）与增量（timeline.events）。
 * 提交行（submissions）另存一份，只补「还没有真实轮次」的那几句 —— Core 一旦开了轮，
 * 真正的用户气泡从 run.started 的 prompt 来，提交行就此退场。
 * 这里不依赖 React / DOM，行是纯 JSON，便于测试与像素夹具。
 */

export interface ToolFrame {
  readonly kind: 'tool'
  readonly frameId: string
  readonly toolCallId: string
  readonly name: string
  readonly state: 'running' | 'done' | 'error'
  readonly input?: unknown
  readonly intent?: string
  readonly output?: unknown
  readonly error?: string
  readonly progress?: { readonly kind: string; readonly text?: string; readonly percent?: number }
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

export type Frame = TextFrame | ThinkingFrame | ToolFrame | NoticeFrame

export interface TurnJSON {
  readonly kind: 'turn'
  readonly turnId: string
  readonly ordinal: number
  readonly state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  readonly origin: { readonly kind: string }
  readonly prompt?: string
  readonly clientTurnId?: string
  /** 提交时带的附件号；Core 页载荷只回号，文件名/类型由 TimelineSession 再向 attachments.get 取。 */
  readonly attachmentIds?: readonly string[]
  readonly durationMs?: number
  readonly steps: readonly {
    readonly stepId: string
    readonly state: string
    readonly frames: readonly Frame[]
  }[]
  readonly error?: string
}

interface MarkerJSON {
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

export interface PageJSON {
  readonly items: readonly ItemJSON[]
  readonly interactions?: readonly InteractionJSON[]
  readonly hasMoreOlder?: boolean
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
  readonly output?: unknown
  readonly error?: string
  readonly progress?: { readonly kind: string; readonly text?: string; readonly percent?: number }
}

export interface NoticeRow {
  readonly kind: 'notice'
  readonly key: string
  readonly turn: number
  readonly level: 'error' | 'warning' | 'info'
  readonly text: string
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

export type Row = UserRow | AssistantRow | ThinkingRow | ToolRow | NoticeRow | InteractionRow | SealRow

function frameRow(turn: number, frame: Frame): Row | undefined {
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
      return { kind: 'notice', key: frame.frameId, turn, level: frame.level, text: frame.message }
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
    ...(frame.output === undefined ? {} : { output: frame.output }),
    ...(frame.error === undefined ? {} : { error: frame.error }),
    ...(frame.progress === undefined ? {} : { progress: frame.progress }),
  }
}

function markerText(marker: MarkerJSON): string {
  return marker.marker === 'compaction' ? '已压缩上下文' : marker.marker
}

/** 快照 → 行。轮的顺序即 items 的顺序，帧的顺序即 steps/frames 的顺序。 */
export function rowsFromPage(page: PageJSON): Row[] {
  const rows: Row[] = []
  for (const item of page.items) {
    if (item.kind === 'turn') rows.push(...rowsOfTurn(item))
    else if (item.kind === 'marker') rows.push(noticeOfMarker(item))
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
    if (row !== undefined) rows.push(row)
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

function noticeOfMarker(marker: MarkerJSON): NoticeRow {
  return { kind: 'notice', key: marker.markerId, turn: 0, level: 'info', text: markerText(marker) }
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
