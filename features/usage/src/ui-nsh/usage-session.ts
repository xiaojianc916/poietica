import { signal } from 'nsh'
import { rangeOfSpan } from './usage-activity'

/*
 * 用量页的会话（照 Electron 的 UsagePage 三路读 + 订阅重读）：
 * - 账本只读最近 26 周（热力图固定看这么久，切滑块不动它）；
 * - 模型按天与消息数跟着滑块窗口重读，新数据回来前保留上一份，切档不塌图；
 * - 读失败不写出数：宁可显示「—」，不写编出来的 0。
 */

export interface UsageCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

export interface TokenDayView {
  readonly day: string
  readonly tokens: number
}

export interface ModelDayView {
  readonly day: string
  readonly model: string
  readonly tokens: number
}

export interface MessageDayView {
  readonly day: string
  readonly count: number
}

const HEATMAP_WEEKS = 26

export class UsageSession {
  readonly days = signal(7)
  /** 最近 26 周的按天 token；第一次读到之前是 undefined（不是空账）。 */
  readonly ledger = signal<ReadonlyMap<string, number> | undefined>(undefined)
  /** 当前窗口的按模型按天 token；保留上一份，等新的一份到了再换。 */
  readonly modelDays = signal<readonly ModelDayView[] | undefined>(undefined)
  /** 当前窗口的用户消息数。 */
  readonly messages = signal<number | undefined>(undefined)
  readonly error = signal<string | null>(null)
  readonly #core: UsageCore
  #closed = false
  #ledgerGeneration = 0
  #windowGeneration = 0

  constructor(core: UsageCore) {
    this.#core = core
  }

  async start(): Promise<void> {
    await Promise.all([this.loadLedger(), this.loadWindow()])
  }

  dispose(): void {
    this.#closed = true
    this.#ledgerGeneration += 1
    this.#windowGeneration += 1
  }

  async setDays(days: number): Promise<void> {
    if (this.days() === days) return
    this.days.set(days)
    await this.loadWindow()
  }

  /** 重读三路（例如 Core 就绪后重新同步）。 */
  async refresh(): Promise<void> {
    await Promise.all([this.loadLedger(), this.loadWindow()])
  }

  private async loadLedger(): Promise<void> {
    const generation = ++this.#ledgerGeneration
    try {
      const result = await this.#core.request<{ days: readonly TokenDayView[] }>('usage.tokenDays', {
        ...rangeOfSpan(HEATMAP_WEEKS * 7),
      })
      if (this.#closed || generation !== this.#ledgerGeneration) return
      this.ledger.set(new Map(result.days.map((day) => [day.day, day.tokens])))
      if (this.error() !== null) this.error.set(null)
    } catch (error) {
      if (this.#closed || generation !== this.#ledgerGeneration) return
      this.error.set(messageOf(error))
    }
  }

  private async loadWindow(): Promise<void> {
    const generation = ++this.#windowGeneration
    const range = rangeOfSpan(this.days())
    try {
      const [models, messages] = await Promise.all([
        this.#core.request<{ rows: readonly ModelDayView[] }>('usage.modelDays', range),
        this.#core.request<{ days: readonly MessageDayView[] }>('usage.messageCount', range),
      ])
      if (this.#closed || generation !== this.#windowGeneration) return
      this.modelDays.set(models.rows)
      this.messages.set(messages.days.reduce((sum, day) => sum + day.count, 0))
      if (this.error() !== null) this.error.set(null)
    } catch (error) {
      if (this.#closed || generation !== this.#windowGeneration) return
      this.error.set(messageOf(error))
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
