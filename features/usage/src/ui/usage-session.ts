import { errorMessageOf } from '@poietica/foundation'
import { signal } from 'nsh'
import { rangeOfSpan } from './usage-activity'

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
  readonly ledger = signal<ReadonlyMap<string, number> | undefined>(undefined)
  readonly modelDays = signal<readonly ModelDayView[] | undefined>(undefined)
  readonly messages = signal<number | undefined>(undefined)
  readonly error = signal<string | null>(null)
  readonly #core: UsageCore
  #closed = false
  #ledgerGeneration = 0
  #windowGeneration = 0
  #ledgerError: string | null = null
  #windowError: string | null = null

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

  async refresh(): Promise<void> {
    await Promise.all([this.loadLedger(), this.loadWindow()])
  }

  private syncError(): void {
    this.error.set(this.#ledgerError ?? this.#windowError)
  }

  private async loadLedger(): Promise<void> {
    const generation = ++this.#ledgerGeneration
    try {
      const result = await this.#core.request<{ days: readonly TokenDayView[] }>('usage.tokenDays', {
        ...rangeOfSpan(HEATMAP_WEEKS * 7),
      })
      if (this.#closed || generation !== this.#ledgerGeneration) return
      this.ledger.set(new Map(result.days.map((day) => [day.day, day.tokens])))
      this.#ledgerError = null
      this.syncError()
    } catch (error) {
      if (this.#closed || generation !== this.#ledgerGeneration) return
      this.ledger.set(undefined)
      this.#ledgerError = errorMessageOf(error)
      this.syncError()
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
      this.#windowError = null
      this.syncError()
    } catch (error) {
      if (this.#closed || generation !== this.#windowGeneration) return
      this.modelDays.set(undefined)
      this.messages.set(undefined)
      this.#windowError = errorMessageOf(error)
      this.syncError()
    }
  }
}
