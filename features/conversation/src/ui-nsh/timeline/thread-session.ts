/*
 * 一条对话的界面会话：订阅时间线、维护行、发话与停止。
 *
 * Core 会重启：订阅丢了就重订阅，epoch 变了就整页重读（AGENTS §5.4：时间线是唯一有补齐协议的流）。
 * 提交行是 Core 存库后推回来的事实，界面不造乐观条目 —— 快照里的 submissions 就是全部待显示的那几句。
 */

import { signal } from 'nsh'
import {
  applyEvent,
  dropStartedSubmissions,
  emptyState,
  stateFromPage,
  type TimelineEvent,
  type TranscriptState,
} from './events'
import { type InteractionJSON, type PageJSON, type Row, type SubmissionJSON, submissionRow } from './model'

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
  #transcript = signal<TranscriptState>(emptyState())
  #submissions = signal<readonly SubmissionJSON[]>([])
  #interactions = signal<readonly InteractionJSON[]>([])
  #epoch = 0
  #seq = 0
  #started = false
  #closed = false
  #client = 0
  readonly #core: CoreLink
  readonly #log: TimelineLogger
  readonly #unsubscribes: (() => void)[] = []

  constructor(core: CoreLink, threadId: string, log: TimelineLogger = { warn: () => undefined }) {
    this.#core = core
    this.#log = log
    this.threadId = threadId
    this.#listen()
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
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    if (this.#epoch > 0) {
      void this.#core
        .request('timeline.unsubscribe', { threadId: this.threadId, agentId: 'main' })
        .catch(() => undefined)
    }
    this.#epoch = 0
  }

  /** 发一句；返回 Core 存下的提交行。 */
  async send(text: string, deliverAs: 'turn' | 'steer' | 'followUp' = 'turn'): Promise<SubmissionJSON> {
    this.#client += 1
    const clientTurnId = `turn-${Date.now().toString(36)}-${this.#client.toString(36)}`
    const result = await this.#core.request<{ submission: SubmissionJSON }>('turns.submit', {
      threadId: this.threadId,
      clientTurnId,
      text,
      attachmentIds: [],
      skills: [],
      deliverAs,
    })
    this.#upsertSubmission(result.submission)
    return result.submission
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
      core.on('core.ready', () => void this.#resubscribe()),
    )
  }

  async #resubscribe(): Promise<void> {
    if (this.#closed || !this.#started) return
    this.#epoch = 0
    await this.#subscribe()
  }

  async #subscribe(): Promise<void> {
    const snapshot = await this.#core.request<Snapshot>('timeline.subscribe', {
      threadId: this.threadId,
      agentId: 'main',
    })
    if (this.#closed) return
    this.#epoch = snapshot.epoch
    this.#seq = snapshot.seq
    const state = stateFromPage(snapshot.page)
    this.#transcript.set(state)
    this.#submissions.set(snapshot.submissions)
    this.#interactions.set(snapshot.page.interactions ?? [])
    this.#pickApproval()
    void this.#refreshQueue()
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
        agentId: 'main',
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

  #recompute(): void {
    const base = this.#transcript().rows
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
     * 提交气泡插在**开头**，不是贴在末尾（原版 withSubmissionRows 的 `[...items, ...active.items]`）。
     * 贴末尾会让「我刚发的那句话」跑到上一轮的过程与回答下面 —— 读起来像时间倒流。
     * 它在最前也与真实投影里「用户消息放最前」同形，换成真轮的那一帧 DOM 才不跳。
     */
    this.rows.set([...pending, ...base])
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
