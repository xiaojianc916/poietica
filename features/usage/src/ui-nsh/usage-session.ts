import { signal } from 'nsh'

/*
 * 用量页的会话：按日期窗口读 token / 模型 / 消息三张表。
 * 日期键是 YYYY-MM-DD（本地日历日），窗口是「含今天往前 N 天」。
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

export class UsageSession {
  readonly days = signal(7)
  readonly tokens = signal<readonly TokenDayView[]>([])
  readonly ledger = signal<readonly TokenDayView[]>([])
  readonly models = signal<readonly ModelDayView[]>([])
  readonly messages = signal<readonly MessageDayView[]>([])
  readonly error = signal<string | null>(null)
  readonly #core: UsageCore
  #closed = false

  constructor(core: UsageCore) {
    this.#core = core
  }

  async start(): Promise<void> {
    await this.refresh()
  }

  dispose(): void {
    this.#closed = true
  }

  async setDays(days: number): Promise<void> {
    if (this.days() === days) return
    this.days.set(days)
    await this.refresh()
  }

  async refresh(): Promise<void> {
    const range = rangeOf(this.days())
    try {
      const ledgerRange = rangeOf(26 * 7)
      const [tokens, models, messages, ledger] = await Promise.all([
        this.#core.request<{ days: readonly TokenDayView[] }>('usage.tokenDays', range),
        this.#core.request<{ rows: readonly ModelDayView[] }>('usage.modelDays', range),
        this.#core.request<{ days: readonly MessageDayView[] }>('usage.messageCount', range),
        this.#core.request<{ days: readonly TokenDayView[] }>('usage.tokenDays', ledgerRange),
      ])
      if (this.#closed) return
      this.tokens.set(tokens.days)
      this.models.set(models.rows)
      this.messages.set(messages.days)
      this.ledger.set(ledger.days)
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
    }
  }
}

function rangeOf(days: number): { from: string; to: string } {
  const to = new Date()
  const from = new Date(to.getTime() - (days - 1) * 86_400_000)
  return { from: dayKey(from), to: dayKey(to) }
}

export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${String(date.getFullYear())}-${month}-${day}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
