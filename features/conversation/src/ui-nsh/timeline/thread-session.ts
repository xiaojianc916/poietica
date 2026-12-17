/*
 * 一条对话的界面会话：订阅时间线、维护行、发话与停止。
 *
 * Core 会重启：订阅丢了就重订阅，epoch 变了就整页重读（AGENTS §5.4：时间线是唯一有补齐协议的流）。
 * 提交行是 Core 存库后推回来的事实，界面不造乐观条目 —— 快照里的 submissions 就是全部待显示的那几句。
 */

import {
  type ControlsPayload,
  GOAL_CONTROL_ID,
  GOAL_DISABLED,
  GOAL_ENABLED,
  PLAN_CONTROL_ID,
  PLAN_ENABLED,
  postureOfControl,
  type SessionConfigControl,
  type SessionGoalView,
  type SessionUsageView,
  sessionConfigControlsOf,
  sessionGoalOf,
  sessionUsageOf,
} from '@poietica/feature-composer/ui-nsh'
import { signal } from 'nsh'
import type { CommandOutputTone, CommandOutputView, CommandStatus, SlashCommandWire } from '../slash-commands'
import {
  applyEvent,
  dropStartedSubmissions,
  emptyState,
  mergeOlderState,
  stateFromPage,
  type TimelineEvent,
  type TranscriptState,
} from './events'
import {
  type BackgroundTaskView,
  backgroundTasksOf,
  type InteractionJSON,
  latestTodoItemsOf,
  type OutlineEntryJSON,
  type PageJSON,
  type Row,
  type SubagentView,
  type SubmissionJSON,
  subagentsOf,
  submissionRow,
  type TodoItemJSON,
  type UserRow,
} from './model'
import { outlineMarksOf, type TurnMarkView } from './outline'
import type { TurnInfo } from './reply-plan'

type SubmittedAttachment = SubmissionJSON['attachments'][number] & { readonly previewData?: string }
/** 历史附件图片的本地预览读取（由外壳注入：按 sha256 读 Core 数据根的附件 blob，返回 data URL）。 */
export type AttachmentPreviewReader = (
  attachment: SubmittedAttachment & { readonly sha256?: string },
) => Promise<string | undefined>

/** 外壳到 Core 的最小连接面：只要求能发请求、能收通知，不依赖宿主的实现。 */
export interface CoreLink {
  on(method: string, listener: (params: unknown) => void): () => void
  request<T>(method: string, params?: unknown): Promise<T>
}

/** 会话只记警告；日志实现由宿主注入（产品代码不直接用 console）。 */
export interface TimelineLogger {
  warn(message: string, meta?: unknown): void
}

type Status = 'loading' | 'ready' | 'error'

interface Snapshot {
  readonly page: PageJSON
  readonly epoch: number
  readonly seq: number
  readonly submissions: readonly SubmissionJSON[]
}

interface EventBatch {
  readonly threadId: string
  readonly agentId: string
  readonly epoch: number
  readonly seq: number
  readonly events: readonly TimelineEvent[]
}

interface CatchUp {
  readonly batches: readonly { readonly seq: number; readonly events: readonly TimelineEvent[] }[]
  readonly latestSeq: number
  readonly complete: boolean
}

interface SubmissionChanged {
  readonly threadId: string
  readonly submission: SubmissionJSON
}

export interface QueueItemView {
  readonly id: string
  readonly text: string
  readonly deliverAs: 'steer' | 'followUp'
  readonly createdAt: number
}

interface QueueView {
  readonly items: readonly QueueItemView[]
}

/** 回答一个待答交互；形状与 `interactions.respond` 的 `InteractionAnswer` 一致。 */
export type InteractionAnswer =
  | {
      readonly kind: 'approval'
      readonly decision: 'approve' | 'reject'
      readonly scope: 'once' | 'session'
      readonly feedback: string | null
    }
  | { readonly kind: 'plan'; readonly decision: 'approve' | 'reject' | 'revise'; readonly feedback: string | null }
  | { readonly kind: 'confirm'; readonly value: boolean }
  | { readonly kind: 'select'; readonly value: string | null }
  | { readonly kind: 'input'; readonly value: string | null }
  | {
      readonly kind: 'question'
      readonly answers: Record<string, { readonly selected: readonly string[]; readonly custom: string | null }>
    }
  | { readonly kind: 'dismiss' }

export class ThreadSession {
  readonly threadId: string
  readonly status = signal<Status>('loading')
  readonly rows = signal<readonly Row[]>([])
  readonly running = signal(false)
  /** 本轮开始时刻（idle 时为 null）：「深度求索中，用时 N秒」那一行按它报时长。 */
  readonly startedAt = signal<number | null>(null)
  readonly error = signal<string | null>(null)
  readonly queue = signal<readonly QueueItemView[]>([])
  readonly approval = signal<InteractionJSON | null>(null)
  /** 输入卡工具条读的那张表（模型 / 档位 / 批准方式 / 计划 / 目标）。 */
  readonly controls = signal<readonly SessionConfigControl[]>([])
  /** 表还没被 agent 确认过（首帧、重读途中）：画得出内容，点不动。 */
  readonly controlsPending = signal(true)
  /** 上下文用量：圆环与面板的读数。 */
  readonly usage = signal<SessionUsageView | undefined>(undefined)
  /** 目标快照：输入卡上方那枚目标胶囊的读数；没有目标为 undefined。 */
  readonly goal = signal<SessionGoalView | undefined>(undefined)
  /** 命令表里有没有 `/retry`（末轮报错时尾部「重试」按钮的门）。 */
  readonly retryAvailable = signal(false)
  /** 引擎回报的命令表（进斜杠面板与命令清单）。 */
  readonly commands = signal<readonly SlashCommandWire[]>([])
  /** 最近一条命令输出（横幅按序号变化触发）。 */
  readonly commandOutput = signal<CommandOutputView | null>(null)
  /** 正在加载更早页面准备跳转的那一轮（minimap 忙碌态，存 admissionId）。 */
  readonly revealing = signal<string | null>(null)
  #transcript = signal<TranscriptState>(emptyState())
  #coldOutline = signal<readonly OutlineEntryJSON[]>([])
  #earlier: string | null = null
  #readingEarlier = false
  #submissions = signal<readonly SubmissionJSON[]>([])
  #interactions = signal<readonly InteractionJSON[]>([])
  #epoch = 0
  #seq = 0
  #started = false
  #closed = false
  #client = 0
  #commandSeq = 0
  #lastCommand = ''
  /** 在输入卡里点了「目标」还没发送：下一句 send 时用这一句的正文作为 goal 设下去（原版 appliesOnSubmit）。 */
  #goalArmed = false
  readonly #core: CoreLink
  readonly #log: TimelineLogger
  readonly #previewReader: AttachmentPreviewReader | undefined
  readonly #unsubscribes: (() => void)[] = []
  /** 本会话发出的附件：Core 的 TurnJSON.prompt 只留正文，本次运行内用 clientTurnId 把气泡里的附件补回来。 */
  readonly #sentAttachments = new Map<string, readonly SubmittedAttachment[]>()
  /** 历史页的轮：TurnJSON.attachmentIds → 已解析的附件事实（同一轮只取一次）。 */
  readonly #turnAttachments = new Map<string, readonly SubmittedAttachment[]>()

  constructor(
    core: CoreLink,
    threadId: string,
    log: TimelineLogger = { warn: () => undefined },
    previewReader?: AttachmentPreviewReader,
    agentId = 'main',
  ) {
    this.#core = core
    this.#log = log
    this.#previewReader = previewReader
    this.threadId = threadId
    this.agentId = agentId
    this.#listen()
  }

  readonly agentId: string

  /** 本通道的主代理时间线里引擎报出的子代理表（派发行与右坞标签的状态都读它）。 */
  subagents = (): readonly SubagentView[] => subagentsOf(this.#transcript().tasks)

  /** 后台作业（非子代理的 detached task）：状态条的运行中列表与停止钮读它。 */
  backgroundTasks = (): readonly BackgroundTaskView[] => backgroundTasksOf(this.#transcript().tasks)

  /** 这条通道最近一次待办清单（状态条的待办胶囊与清单卡读它）。 */
  todoItems = (): readonly TodoItemJSON[] => latestTodoItemsOf(this.#transcript().todos)

  /** 各轮的轮号、状态与用量（回复操作行判分叉与显示 token 用）。 */
  turnInfos = (): readonly TurnInfo[] => {
    const transcript = this.#transcript()
    const out: TurnInfo[] = []
    for (const [turnId, turn] of transcript.turns) {
      const state = transcript.turnStates.get(turnId) ?? 'completed'
      const usage = transcript.turnUsage.get(turnId)
      out.push({ turn, turnId, state, ...(usage === undefined ? {} : { usage }) })
    }
    return out
  }

  /** 某一轮的提问正文（重写分叉时放回新对话的输入框）。 */
  promptOfTurn = (turn: number): string => {
    const row = this.rows().find((candidate) => candidate.kind === 'user' && candidate.turn === turn)
    return row !== undefined && row.kind === 'user' ? row.text : ''
  }

  /** 时间线目录（minimap 一格一轮）：未载入的冷条目 + 已载入的 user/cron 轮次。 */
  outline = (): readonly TurnMarkView[] => outlineMarksOf(this.#transcript(), this.#coldOutline())

  /** 往前翻页，把更早的一页接在时间线前面（到顶时直接返回）。 */
  async readEarlier(): Promise<void> {
    if (this.#closed || this.#earlier === null || this.#readingEarlier) return
    this.#readingEarlier = true
    try {
      const page = await this.#core.request<PageJSON>('timeline.page', {
        threadId: this.threadId,
        agentId: this.agentId,
        beforeTurnId: this.#earlier,
      })
      if (this.#closed) return
      this.#mergeOlderPage(page)
    } catch (error) {
      if (this.#closed) return
      this.#log.warn('timeline earlier page failed', { threadId: this.threadId, error: messageOf(error) })
    } finally {
      this.#readingEarlier = false
    }
  }

  /**
   * 跳到目录里某一轮：已经载入直接返回；还没载入（冷条目）就一次 `timeline.page` 读到它（throughTurnId），
   * 期间 minimap 报这一格忙碌。失败不抛，只记 warn。
   */
  async revealTurn(mark: Pick<TurnMarkView, 'turnId' | 'admissionId'>): Promise<void> {
    if (this.#closed || this.#transcript().turns.has(mark.turnId)) return
    if (this.#earlier === null || this.#readingEarlier) return
    this.#readingEarlier = true
    this.revealing.set(mark.admissionId)
    try {
      let guard = 0
      while (!this.#closed && !this.#transcript().turns.has(mark.turnId) && this.#earlier !== null && guard < 64) {
        const before = this.#earlier
        const page = await this.#core.request<PageJSON>('timeline.page', {
          threadId: this.threadId,
          agentId: this.agentId,
          beforeTurnId: before,
          throughTurnId: mark.turnId,
        })
        if (this.#closed) return
        const hadTurn = page.items.some((item) => item.kind === 'turn')
        this.#mergeOlderPage(page)
        if (!hadTurn) break
        guard += 1
      }
    } catch (error) {
      if (this.#closed) return
      this.#log.warn('reveal turn failed', { threadId: this.threadId, turnId: mark.turnId, error: messageOf(error) })
    } finally {
      this.#readingEarlier = false
      if (this.revealing() === mark.admissionId) this.revealing.set(null)
    }
  }

  #mergeOlderPage(page: PageJSON): void {
    const older = stateFromPage(page)
    const current = this.#transcript()
    const merged = mergeOlderState(current, older)
    this.#transcript.set(merged)
    if (page.outline !== undefined) this.#coldOutline.set(page.outline)
    this.#earlier = page.hasMoreOlder === true ? earliestTurnId(merged) : null
    this.#recompute()
  }

  /** 读一次命令表，记下有没有 `/retry`（旧会话没有命令也不影响其它部分）。 */
  async #refreshCommands(): Promise<void> {
    if (this.#closed || this.agentId !== 'main') return
    try {
      const result = await this.#core.request<{ readonly commands: readonly SlashCommandWire[] }>('commands.list', {
        threadId: this.threadId,
      })
      if (this.#closed) return
      this.commands.set(result.commands)
      this.retryAvailable.set(result.commands.some((command) => command.name === 'retry'))
    } catch (error) {
      if (this.#closed) return
      this.#log.warn('commands list failed', { threadId: this.threadId, error: messageOf(error) })
    }
  }

  /** 末轮报错尾部「重试这一轮」：就是 omp 的 `/retry`，由 Core 命令通道执行。 */
  async runRetry(): Promise<void> {
    await this.runCommand('/retry')
  }

  /** 把一行命令交给 Core 的命令通道；失败折成错误输出（界面横幅显示）。 */
  async runCommand(text: string): Promise<void> {
    this.#lastCommand = text.trim()
    try {
      await this.#core.request<Record<string, never>>('commands.run', { threadId: this.threadId, text })
    } catch (error) {
      if (this.#closed) return
      this.#sayCommand(messageOf(error), 'error')
    }
  }

  /** 末轮状态（命令清单判 `/retry` 可用性）：失败 → error，被打断 → interrupted。 */
  commandStatus = (): CommandStatus => {
    let latest: TurnInfo | undefined
    for (const info of this.turnInfos()) {
      if (latest === undefined || info.turn > latest.turn) latest = info
    }
    if (latest?.state === 'failed') return 'error'
    if (latest?.state === 'cancelled') return 'interrupted'
    return 'idle'
  }

  #sayCommand(text: string, tone: CommandOutputTone): void {
    this.#commandSeq += 1
    this.commandOutput.set({ seq: this.#commandSeq, command: this.#lastCommand, text, tone })
  }

  async start(): Promise<void> {
    if (this.#started || this.#closed) return
    this.#started = true
    try {
      await this.#subscribe()
    } catch (error) {
      this.status.set('error')
      this.error.set(messageOf(error))
      this.#log.warn('timeline subscribe failed', { threadId: this.threadId, error: messageOf(error) })
    }
    /* 控件表与时间线各走一条路：读不到表不该拖垮转录（那一排选择器只是不画）。 */
    if (this.agentId === 'main') {
      void this.#refreshControls()
      void this.#refreshCommands()
    }
  }

  /**
   * 读一次控件表并装进信号。换算与 DOM 版同一条（本地 composer-controls.ts）；
   * 读失败保留上一份（表是「最近一次真值」，不是「这一次一定读得到」）。
   */
  async #refreshControls(): Promise<void> {
    if (this.#closed) return
    try {
      const controls = await this.#core.request<ControlsPayload>('controls.get', { threadId: this.threadId })
      if (this.#closed) return
      this.#applyControls(controls)
    } catch (error) {
      if (this.#closed) return
      this.#log.warn('controls read failed', { threadId: this.threadId, error: messageOf(error) })
      this.controlsPending.set(false)
    }
  }

  /**
   * 点一下选择器：把改动发出去，值由答复换掉（屏幕不另存一份）。
   * 模型 / 思考走 `controls.set*`，批准方式把产品值换回引擎档位，计划直接下发；
   * 目标「开」跟着下一句正文走（见 UI 的说明），这里只处理「关」。
   */
  async selectControl(controlId: string, value: string): Promise<void> {
    if (this.#closed) return
    try {
      if (controlId === 'model') {
        const at = value.indexOf('/')
        if (at > 0) {
          this.#applyControls(
            await this.#core.request<ControlsPayload>('controls.setModel', {
              threadId: this.threadId,
              model: { provider: value.slice(0, at), id: value.slice(at + 1) },
            }),
          )
        }
        return
      }
      if (controlId === 'thought') {
        this.#applyControls(
          await this.#core.request<ControlsPayload>('controls.setThinking', { threadId: this.threadId, level: value }),
        )
        return
      }
      if (controlId === PLAN_CONTROL_ID) {
        this.#applyControls(
          await this.#core.request<ControlsPayload>('controls.setPlanMode', {
            threadId: this.threadId,
            enabled: value === PLAN_ENABLED,
          }),
        )
        return
      }
      if (controlId === GOAL_CONTROL_ID) {
        if (value === GOAL_DISABLED) {
          this.#goalArmed = false
          this.#applyControls(
            await this.#core.request<ControlsPayload>('controls.setGoal', { threadId: this.threadId, goal: null }),
          )
        } else {
          /* 目标「发送时生效」：先把这一格画成已选（模式胶囊），下一句 send 时用正文把 goal 设下去。 */
          this.#goalArmed = true
          this.controls.update((held) =>
            held.map((control) => (control.id === GOAL_CONTROL_ID ? { ...control, current: GOAL_ENABLED } : control)),
          )
        }
        return
      }
      if (controlId === 'permission') {
        const posture = postureOfControl(value)
        if (posture !== undefined) {
          this.#applyControls(
            await this.#core.request<ControlsPayload>('controls.setPosture', { threadId: this.threadId, posture }),
          )
        }
      }
    } catch (error) {
      this.error.set(`控件更新失败：${messageOf(error)}`)
      this.#log.warn('control update failed', { threadId: this.threadId, controlId, error: messageOf(error) })
    }
  }

  #applyControls(controls: ControlsPayload): void {
    if (this.#closed) return
    this.controls.set(sessionConfigControlsOf(controls))
    this.usage.set(sessionUsageOf(controls.context))
    this.goal.set(sessionGoalOf(controls.goalSnapshot, Date.now()))
    this.controlsPending.set(false)
  }

  /** 目标卡的暂停 / 继续：失败折成文字交给卡片显示（原版 runGoalAction 永不 reject）。 */
  pauseGoal(): Promise<string | null> {
    return this.#goalAction('controls.pauseGoal')
  }

  resumeGoal(): Promise<string | null> {
    return this.#goalAction('controls.resumeGoal')
  }

  async #goalAction(method: string): Promise<string | null> {
    try {
      const controls = await this.#core.request<ControlsPayload>(method, { threadId: this.threadId })
      this.#applyControls(controls)
      return null
    } catch (error) {
      return messageOf(error)
    }
  }

  /**
   * 向 Core 发一条与时间线无关的请求（右坞「辅助对话」的 side.* 走这里）。
   * 会话自己只认时间线，别的方法不在这里造第二套连接。
   */
  call<T>(method: string, params: unknown = {}): Promise<T> {
    return this.#core.request<T>(method, params)
  }

  dispose(): void {
    this.#closed = true
    this.#earlier = null
    this.revealing.set(null)
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    if (this.#epoch > 0) {
      void this.#core
        .request('timeline.unsubscribe', { threadId: this.threadId, agentId: this.agentId })
        .catch(() => undefined)
    }
    this.#epoch = 0
  }

  /** 发一句；返回 Core 存下的提交行。 */
  async send(
    text: string,
    deliverAs: 'turn' | 'steer' | 'followUp' = 'turn',
    attachmentIds: readonly string[] = [],
    previews?: ReadonlyMap<string, string>,
    skills: readonly string[] = [],
  ): Promise<SubmissionJSON> {
    if (this.#goalArmed && text.trim() !== '') {
      this.#goalArmed = false
      this.#applyControls(
        await this.#core.request<ControlsPayload>('controls.setGoal', { threadId: this.threadId, goal: text }),
      )
    }
    this.#client += 1
    const clientTurnId = `turn-${Date.now().toString(36)}-${this.#client.toString(36)}`
    const result = await this.#core.request<{ submission: SubmissionJSON }>('turns.submit', {
      threadId: this.threadId,
      clientTurnId,
      text,
      attachmentIds,
      skills,
      deliverAs,
    })
    /* 草稿里的本地小图缩略图随本次提交带进内存中的 SubmissionJSON（Core 不存这一项），pending 气泡也能看。 */
    const submission: SubmissionJSON =
      previews === undefined || previews.size === 0
        ? result.submission
        : {
            ...result.submission,
            attachments: result.submission.attachments.map((attachment) => {
              const previewData = previews.get(attachment.id)
              return previewData === undefined ? attachment : { ...attachment, previewData }
            }),
          }
    if (submission.attachments.length > 0) {
      this.#sentAttachments.set(submission.clientTurnId, submission.attachments)
    }
    this.#upsertSubmission(submission)
    return submission
  }

  async cancel(): Promise<void> {
    await this.#core.request('turns.cancel', { threadId: this.threadId })
  }

  /** 回答待答交互（批准带 / 计划卡）。 */
  async respond(answer: InteractionAnswer): Promise<void> {
    const interaction = this.approval()
    if (interaction === null) return
    await this.#core.request('interactions.respond', {
      threadId: this.threadId,
      interactionId: interaction.interactionId,
      answer,
    })
  }

  /** 撤回一条排队中的输入。 */
  async withdraw(itemId: string): Promise<void> {
    const result = await this.#core.request<QueueView>('queue.withdraw', { threadId: this.threadId, itemId })
    this.queue.set(result.items)
  }

  async #refreshQueue(): Promise<void> {
    try {
      const result = await this.#core.request<QueueView>('queue.get', { threadId: this.threadId })
      this.queue.set(result.items)
    } catch (error) {
      this.#log.warn('queue read failed', { threadId: this.threadId, error: messageOf(error) })
    }
  }

  #listen(): void {
    const core = this.#core
    this.#unsubscribes.push(
      core.on('timeline.events', (params) => void this.#onEvents(params as EventBatch)),
      core.on('timeline.reset', (params) => {
        const reset = params as { threadId?: string }
        if (reset.threadId !== undefined && reset.threadId !== this.threadId) return
        void this.#resubscribe()
      }),
      core.on('submissions.changed', (params) => {
        const changed = params as SubmissionChanged
        if (changed.threadId !== this.threadId) return
        this.#upsertSubmission(changed.submission)
      }),
      core.on('submissions.removed', (params) => {
        const removed = params as { threadId?: string; clientTurnId?: string }
        if (removed.threadId !== this.threadId || removed.clientTurnId === undefined) return
        this.#submissions.update((items) => items.filter((item) => item.clientTurnId !== removed.clientTurnId))
        this.#recompute()
      }),
      core.on('queue.changed', (params) => {
        const changed = params as { threadId?: string; queue?: QueueView }
        if (changed.threadId !== this.threadId || changed.queue === undefined) return
        this.queue.set(changed.queue.items)
      }),
      core.on('turns.state', (params) => {
        const state = params as { threadId?: string; state?: string; startedAt?: number | null }
        if (state.threadId !== this.threadId) return
        this.running.set(state.state !== undefined && state.state !== 'idle')
        this.startedAt.set(typeof state.startedAt === 'number' ? state.startedAt : null)
      }),
      /* 控件表变了（换模型、agent 改了姿态、计划 / 目标被别的入口动过）：整张重读，不在本地拼。 */
      core.on('controls.changed', (params) => {
        const changed = params as { threadId?: string; controls?: ControlsPayload }
        if (changed.threadId !== this.threadId || changed.controls === undefined) return
        this.#applyControls(changed.controls)
      }),
      /* 用量走单独一条通道（每轮都在涨的读数）：只换圆环，不重读整张控件表。 */
      core.on('controls.contextChanged', (params) => {
        const changed = params as { threadId?: string; usage?: ControlsPayload['context'] }
        if (changed.threadId !== this.threadId || changed.usage === undefined) return
        this.usage.set(sessionUsageOf(changed.usage))
      }),
      core.on('commands.changed', (params) => {
        const changed = params as { threadId?: string }
        if (changed.threadId === this.threadId) void this.#refreshCommands()
      }),
      core.on('commands.output', (params) => {
        const output = params as { threadId?: string; text?: string; tone?: CommandOutputTone }
        if (output.threadId !== this.threadId || typeof output.text !== 'string') return
        this.#sayCommand(output.text, output.tone ?? 'info')
      }),
      core.on('core.ready', () => void this.#resubscribe()),
    )
  }

  async #resubscribe(): Promise<void> {
    if (this.#closed || !this.#started) return
    this.#epoch = 0
    await this.#subscribe()
    if (this.agentId === 'main') {
      void this.#refreshControls()
      void this.#refreshCommands()
    }
  }

  async #subscribe(): Promise<void> {
    const snapshot = await this.#core.request<Snapshot>('timeline.subscribe', {
      threadId: this.threadId,
      agentId: this.agentId,
    })
    if (this.#closed) return
    this.#epoch = snapshot.epoch
    this.#seq = snapshot.seq
    const state = stateFromPage(snapshot.page)
    this.#transcript.set(state)
    this.#coldOutline.set(snapshot.page.outline ?? [])
    this.#earlier = snapshot.page.hasMoreOlder === true ? earliestTurnId(state) : null
    this.#submissions.set(snapshot.submissions)
    this.#interactions.set(snapshot.page.interactions ?? [])
    this.#pickApproval()
    void this.#loadPageAttachments(snapshot.page)
    if (this.agentId === 'main') void this.#refreshQueue()
    this.status.set('ready')
    this.error.set(null)
    this.#recompute()
  }

  async #onEvents(batch: EventBatch): Promise<void> {
    if (this.#closed || batch.threadId !== this.threadId) return
    if (batch.epoch !== this.#epoch) {
      await this.#resubscribe()
      return
    }
    if (batch.seq <= this.#seq) return
    if (batch.seq !== this.#seq + 1) {
      await this.#catchUp()
      return
    }
    this.#applyBatch(batch.seq, batch.events)
  }

  async #catchUp(): Promise<void> {
    try {
      const result = await this.#core.request<CatchUp>('timeline.catchUp', {
        threadId: this.threadId,
        agentId: this.agentId,
        epoch: this.#epoch,
        sinceSeq: this.#seq,
      })
      if (this.#closed) return
      for (const batch of result.batches) this.#applyBatch(batch.seq, batch.events)
      if (!result.complete || result.latestSeq !== this.#seq) await this.#resubscribe()
    } catch (error) {
      this.#log.warn('timeline catch-up failed', { threadId: this.threadId, error: messageOf(error) })
      await this.#resubscribe()
    }
  }

  #applyBatch(seq: number, events: readonly TimelineEvent[]): void {
    if (seq <= this.#seq) return
    this.#seq = seq
    let state = this.#transcript()
    const startedClients: string[] = []
    for (const event of events) {
      state = applyEvent(state, event)
      if (event.type === 'run.started' && event.run?.clientTurnId !== undefined) {
        startedClients.push(event.run.clientTurnId)
      }
      if (event.type === 'interaction.requested' || event.type === 'interaction.resolved') {
        this.#trackInteraction(event)
      }
    }
    this.#transcript.set(dropStartedSubmissions(state, startedClients))
    this.#recompute()
  }

  #trackInteraction(event: TimelineEvent): void {
    const interaction = event.interaction
    if (interaction === undefined) return
    if (interaction.state === 'pending') {
      this.#interactions.update((items) =>
        items.some((item) => item.interactionId === interaction.interactionId) ? items : [...items, interaction],
      )
    } else {
      this.#interactions.update((items) => items.filter((item) => item.interactionId !== interaction.interactionId))
    }
    this.#pickApproval()
  }

  /** 只把「还需要人答」的第一条挂到批准带；已解决/已关闭的不上屏。 */
  #pickApproval(): void {
    this.approval.set(this.#interactions().find((item) => item.state === 'pending') ?? null)
  }

  #upsertSubmission(submission: SubmissionJSON): void {
    this.#submissions.update((items) => {
      const at = items.findIndex((item) => item.clientTurnId === submission.clientTurnId)
      if (at === -1) return [...items, submission]
      const next = items.slice()
      next[at] = submission
      return next
    })
    this.#recompute()
  }

  #withAttachments(row: UserRow): UserRow {
    const id = row.clientTurnId
    const turnId = row.key.startsWith('turn:') ? row.key.slice('turn:'.length) : undefined
    const attachments =
      (id === undefined ? undefined : this.#sentAttachments.get(id)) ??
      (turnId === undefined ? undefined : this.#turnAttachments.get(turnId))
    if (attachments === undefined) return row
    return {
      ...row,
      files: attachments
        .filter((attachment) => attachment.kind === 'file')
        .map((attachment) => ({ name: attachment.name, meta: '' })),
      images: attachments
        .filter((attachment) => attachment.kind === 'image')
        .map((attachment) => ({
          name: attachment.name,
          ...(attachment.previewData === undefined ? {} : { previewData: attachment.previewData }),
        })),
    }
  }

  #pendingAttachmentTurns(page: PageJSON): { readonly turnId: string; readonly ids: readonly string[] }[] {
    const wanted: { readonly turnId: string; readonly ids: readonly string[] }[] = []
    for (const item of page.items) {
      if (item.kind !== 'turn' || item.attachmentIds === undefined || item.attachmentIds.length === 0) continue
      if (!this.#turnAttachments.has(item.turnId)) wanted.push({ turnId: item.turnId, ids: item.attachmentIds })
    }
    return wanted
  }

  async #fetchTurnAttachments(ids: readonly string[]): Promise<SubmittedAttachment[]> {
    const attachments: SubmittedAttachment[] = []
    for (const attachmentId of ids) {
      try {
        const metadata = await this.#core.request<SubmittedAttachment & { readonly sha256?: string }>(
          'attachments.get',
          { attachmentId },
        )
        const previewData = await this.#previewReader?.(metadata)
        attachments.push(previewData === undefined ? metadata : { ...metadata, previewData })
      } catch (error) {
        this.#log.warn('attachment metadata load failed', {
          threadId: this.threadId,
          attachmentId,
          error: messageOf(error),
        })
      }
    }
    return attachments
  }

  /** 页投影只存 attachmentIds；对每个新轮按号读 attachments.get，取回后重算行（本次会话缓存，失败只记 warn）。 */
  async #loadPageAttachments(page: PageJSON): Promise<void> {
    const wanted = this.#pendingAttachmentTurns(page)
    let changed = false
    for (const turn of wanted) {
      const attachments = await this.#fetchTurnAttachments(turn.ids)
      if (this.#closed) return
      if (attachments.length === 0) continue
      this.#turnAttachments.set(turn.turnId, attachments)
      changed = true
    }
    if (changed) this.#recompute()
  }

  #recompute(): void {
    const base = this.#transcript().rows.map((row) => (row.kind === 'user' ? this.#withAttachments(row) : row))
    const known = new Set(
      base.filter((row) => row.kind === 'user').map((row) => (row as { clientTurnId?: string }).clientTurnId),
    )
    const pending = this.#submissions()
      .filter((submission) => submission.clientTurnId === undefined || !known.has(submission.clientTurnId))
      .slice()
      .sort((left, right) => left.createdAt - right.createdAt)
      .map(submissionRow)
      .filter((row): row is NonNullable<ReturnType<typeof submissionRow>> => row !== undefined)
    /*
     * 原版插在**当前活跃轮的开头**（withSubmissionRows 的 `[...items, ...active.items]`）：active 只装尚未封口的
     * 那一轮，之前的历史轮早已在 sealed 前缀里，所以视觉上是接在旧对话后面。这里的 rows 把历史与当前轮摊平了，
     * 待落地的提交就是当前轮的第一格 —— 接在末尾才是同一个位置；放最前面会跑到整段历史之前、滚到底根本看不见。
     */
    this.rows.set([...base, ...pending])
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function earliestTurnId(state: TranscriptState): string | null {
  let earliest: string | null = null
  let ordinal = Number.POSITIVE_INFINITY
  for (const [turnId, at] of state.turns) {
    if (at < ordinal) {
      ordinal = at
      earliest = turnId
    }
  }
  return earliest
}
