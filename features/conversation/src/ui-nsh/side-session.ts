import { signal } from 'nsh'

/*
 * 右坞「辅助对话」（omp 的 /btw 侧边提问）的账，按对话分账。
 *
 * 数据只有 Core 一个来源（side.list / side.topic / side.delta）：本地不造话题、不猜状态。
 * side.topic 是整份快照：收到就整份替换那一个话题；side.delta 只接在正在答的那一问后面，
 * 本地长度对不上 offset 就是漏了一截 —— 重读 side.list，不硬拼；重读与推送交错时按 fresherTopic 合并。
 */

export type SideTurnStatus = 'running' | 'complete' | 'cancelled' | 'error' | 'interrupted'

export interface SideTurnView {
  readonly question: string
  readonly answer: string
  readonly status: SideTurnStatus
  readonly createdAt: number
  readonly updatedAt: number
  readonly error: string | null
}

export interface SideTopicView {
  readonly id: string
  readonly leafId: string | null
  readonly turns: readonly SideTurnView[]
}

export interface SideThreadView {
  readonly topics: readonly SideTopicView[]
  readonly loaded: boolean
  readonly selected: string | null
  readonly asking: boolean
  readonly error: string | null
  readonly notice: string | null
}

export const EMPTY_SIDE_THREAD: SideThreadView = Object.freeze({
  topics: [],
  loaded: false,
  selected: null,
  asking: false,
  error: null,
  notice: null,
})

export interface SideCore {
  request<T>(method: string, params?: unknown): Promise<T>
  on(method: string, listener: (params: unknown) => void): () => void
}

export function latestSideTurn(topic: SideTopicView): SideTurnView | undefined {
  return topic.turns.at(-1)
}

/** 正在答的那个话题（同一时刻至多一个：Core 只答一问）。 */
export function runningTopicOf(thread: SideThreadView): SideTopicView | undefined {
  return thread.topics.find((topic) => latestSideTurn(topic)?.status === 'running')
}

export function selectedTopicOf(thread: SideThreadView): SideTopicView | undefined {
  return thread.selected === null ? undefined : thread.topics.find((topic) => topic.id === thread.selected)
}

/** 新开的在前；同一刻开的按 id 定序，免得两份快照来回换位。 */
function byNewest(a: SideTopicView, b: SideTopicView): number {
  return (b.turns[0]?.createdAt ?? 0) - (a.turns[0]?.createdAt ?? 0) || a.id.localeCompare(b.id)
}

/**
 * 同一个话题的两份快照里哪份更新：问得多的更新；同样多时已收口的比还在答的新（收口只会在答之后），
 * 再比最后一问的更新时刻与已经流出来的长度。两份一样新时留手里那份。
 */
export function fresherTopic(held: SideTopicView, incoming: SideTopicView): SideTopicView {
  if (incoming.turns.length !== held.turns.length) return incoming.turns.length > held.turns.length ? incoming : held
  return compareLatest(latestSideTurn(held), latestSideTurn(incoming), incoming, held)
}

function settledRank(turn: SideTurnView | undefined): number {
  return turn?.status === 'running' ? 0 : 1
}

function compareLatest(
  held: SideTurnView | undefined,
  incoming: SideTurnView | undefined,
  incomingTopic: SideTopicView,
  heldTopic: SideTopicView,
): SideTopicView {
  const settled = settledRank(incoming) - settledRank(held)
  if (settled !== 0) return settled > 0 ? incomingTopic : heldTopic
  const updated = (incoming?.updatedAt ?? 0) - (held?.updatedAt ?? 0)
  if (updated !== 0) return updated > 0 ? incomingTopic : heldTopic
  return (incoming?.answer.length ?? 0) > (held?.answer.length ?? 0) ? incomingTopic : heldTopic
}

const STATUS_LABEL: Readonly<Record<SideTurnStatus, string | null>> = {
  running: '正在答',
  complete: null,
  cancelled: '已停止',
  error: '出错了',
  interrupted: '没答完',
}

/** 话题的一行说明：最后一问的状态，追问过就带上问了几次。 */
export function sideTopicMeta(topic: SideTopicView): string | undefined {
  const parts = [
    STATUS_LABEL[latestSideTurn(topic)?.status ?? 'complete'],
    topic.turns.length > 1 ? `${topic.turns.length} 问` : null,
  ]
  const shown = parts.filter((part): part is string => part !== null)
  return shown.length === 0 ? undefined : shown.join(' · ')
}

export function titleOfTopic(topic: SideTopicView): string {
  return topic.turns[0]?.question ?? ''
}

function mergeTopics(held: readonly SideTopicView[], incoming: readonly SideTopicView[]): readonly SideTopicView[] {
  const byId = new Map(held.map((topic) => [topic.id, topic]))
  for (const topic of incoming) {
    const previous = byId.get(topic.id)
    byId.set(topic.id, previous === undefined ? topic : fresherTopic(previous, topic))
  }
  return [...byId.values()].sort(byNewest)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

interface SideDeltaParams {
  readonly threadId: string
  readonly topicId: string
  readonly turn: number
  readonly offset: number
  readonly delta: string
}

export class SideSession {
  readonly threads = signal<Readonly<Record<string, SideThreadView>>>({})
  readonly #core: SideCore
  readonly #inflight = new Map<string, Promise<void>>()
  readonly #dropped = new Set<string>()
  readonly #subscribed = new Map<string, Set<string>>()
  readonly #unsubscribes: (() => void)[] = []
  #closed = false

  constructor(core: SideCore) {
    this.#core = core
    this.#attach()
  }

  dispose(): void {
    this.#closed = true
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    this.#inflight.clear()
  }

  of(threadId: string): SideThreadView {
    return this.threads()[threadId] ?? EMPTY_SIDE_THREAD
  }

  #attach(): void {
    this.#unsubscribes.push(
      this.#core.on('side.topic', (params) => {
        const event = params as { threadId?: string; topic?: SideTopicView }
        if (typeof event.threadId !== 'string' || event.topic === undefined) return
        this.applyTopic(event.threadId, event.topic)
      }),
      this.#core.on('side.delta', (params) => {
        const event = params as Partial<SideDeltaParams>
        if (
          typeof event.threadId !== 'string' ||
          typeof event.topicId !== 'string' ||
          typeof event.turn !== 'number' ||
          typeof event.offset !== 'number' ||
          typeof event.delta !== 'string'
        ) {
          return
        }
        this.applyDelta(event.threadId, {
          threadId: event.threadId,
          topicId: event.topicId,
          turn: event.turn,
          offset: event.offset,
          delta: event.delta,
        })
      }),
      this.#core.on('side.notice', (params) => {
        const event = params as { threadId?: string; message?: string }
        if (typeof event.threadId !== 'string' || typeof event.message !== 'string') return
        this.applyNotice(event.threadId, event.message)
      }),
      this.#core.on('core.ready', () => this.reloadLoaded()),
    )
  }

  #patch(threadId: string, change: (thread: SideThreadView) => SideThreadView): void {
    if (this.#closed || this.#dropped.has(threadId)) return
    const held = this.of(threadId)
    const next = change(held)
    if (next === held) return
    this.threads.set({ ...this.threads(), [threadId]: next })
  }

  #subscribe(threadId: string, topicId: string): void {
    const topics = this.#subscribed.get(threadId) ?? new Set<string>()
    if (topics.has(topicId)) return
    topics.add(topicId)
    this.#subscribed.set(threadId, topics)
    void this.#core.request('side.subscribe', { threadId, topicId }).catch(() => undefined)
  }

  /** 读一次话题表（同一条对话进行中的读共用一份）；从不抛：失败写进 error。 */
  load(threadId: string): Promise<void> {
    if (this.#closed) return Promise.resolve()
    const running = this.#inflight.get(threadId)
    if (running !== undefined) return running
    const request = this.#fetchTopics(threadId).finally(() => {
      this.#inflight.delete(threadId)
    })
    this.#inflight.set(threadId, request)
    return request
  }

  async #fetchTopics(threadId: string): Promise<void> {
    try {
      const result = await this.#core.request<{ topics: readonly SideTopicView[] }>('side.list', { threadId })
      if (this.#closed || this.#dropped.has(threadId)) return
      const topics = mergeTopics(this.of(threadId).topics, result.topics ?? [])
      this.#patch(threadId, (thread) => ({ ...thread, loaded: true, topics }))
      for (const topic of topics) this.#subscribe(threadId, topic.id)
    } catch (error) {
      this.#patch(threadId, (thread) => ({ ...thread, loaded: true, error: messageOf(error) }))
    }
  }

  /** 重读已经读过的那些对话（Core 重启之后：手里的快照可能已经过时，正在答的那一问也已经停了）。 */
  reloadLoaded(): void {
    for (const [threadId, thread] of Object.entries(this.threads())) {
      if (thread.loaded) void this.load(threadId)
    }
  }

  /**
   * 问一句：`topicId` 缺省 = 接着正在看的话题问（没有就开新话题），null = 开新话题。
   * 成功就选中那个话题并返回 true；失败写进 error 并返回 false（调用方据此把草稿放回去）。
   */
  async ask(threadId: string, question: string, topicId?: string | null): Promise<boolean> {
    const thread = this.of(threadId)
    if (thread.asking || runningTopicOf(thread) !== undefined) return false
    const target = topicId === undefined ? thread.selected : topicId
    this.#patch(threadId, (held) => ({ ...held, asking: true, error: null, notice: null }))
    try {
      const result = await this.#core.request<{ topic: SideTopicView }>('side.ask', {
        threadId,
        question,
        topicId: target,
      })
      this.applyTopic(threadId, result.topic)
      this.#patch(threadId, (held) => ({ ...held, asking: false, selected: result.topic.id }))
      return true
    } catch (error) {
      this.#patch(threadId, (held) => ({ ...held, asking: false, error: messageOf(error) }))
      return false
    }
  }

  /** 停掉正在答的那一问；从不抛。 */
  async cancel(threadId: string): Promise<void> {
    const running = runningTopicOf(this.of(threadId))
    try {
      const result = await this.#core.request<{ cancelled: boolean }>('side.cancel', {
        threadId,
        topicId: running?.id ?? null,
      })
      /* Core 说没有在答的，而手里那份还画着「正在答」：漏了收口那一份快照，重读一次。 */
      if (!result.cancelled && running !== undefined) await this.load(threadId)
    } catch (error) {
      this.#patch(threadId, (held) => ({ ...held, error: messageOf(error) }))
    }
  }

  select(threadId: string, topicId: string | null): void {
    this.#patch(threadId, (thread) => (thread.selected === topicId ? thread : { ...thread, selected: topicId }))
  }

  dismiss(threadId: string): void {
    this.#patch(threadId, (thread) =>
      thread.error === null && thread.notice === null ? thread : { ...thread, error: null, notice: null },
    )
  }

  applyTopic(threadId: string, topic: SideTopicView): void {
    this.#patch(threadId, (thread) => ({ ...thread, topics: mergeTopics(thread.topics, [topic]) }))
  }

  applyDelta(threadId: string, delta: SideDeltaParams): void {
    if (this.#dropped.has(threadId)) return
    const topic = this.of(threadId).topics.find((held) => held.id === delta.topicId)
    const current = topic?.turns[delta.turn]
    if (topic === undefined || current === undefined) {
      void this.load(threadId)
      return
    }
    /* 重读的应答里已经带着这一截（应答与推送交错）：不重复拼。 */
    if (
      current.answer.length >= delta.offset + delta.delta.length &&
      current.answer.slice(delta.offset, delta.offset + delta.delta.length) === delta.delta
    ) {
      return
    }
    if (current.status !== 'running' || current.answer.length !== delta.offset) {
      void this.load(threadId)
      return
    }
    const turns = topic.turns.map((held, index) =>
      index === delta.turn ? { ...held, answer: held.answer + delta.delta } : held,
    )
    this.applyTopic(threadId, { ...topic, turns })
  }

  applyNotice(threadId: string, message: string): void {
    this.#patch(threadId, (thread) => ({ ...thread, notice: message }))
  }

  /** 对话被删：账一并丢掉。 */
  forget(threadId: string): void {
    this.#dropped.add(threadId)
    this.#inflight.delete(threadId)
    this.#subscribed.delete(threadId)
    const held = this.threads()
    if (held[threadId] === undefined) return
    const rest = { ...held }
    delete rest[threadId]
    this.threads.set(rest)
  }
}
