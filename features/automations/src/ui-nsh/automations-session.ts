import { signal } from 'nsh'

/*
 * 自动化页的会话：列表 / 启停 / 立即运行。
 * 页面只读信号与调用方法；RPC 形状在这里收口。
 */

export interface AutomationsCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

export interface AutomationView {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly enabled: boolean
  readonly nextRunAt: number | null
  readonly issue: string | null
  readonly runCount: number
  readonly lastRun: { readonly outcome: string; readonly message: string | null } | null
}

export class AutomationsSession {
  readonly items = signal<readonly AutomationView[]>([])
  readonly error = signal<string | null>(null)
  readonly busy = signal<string | null>(null)
  readonly #core: AutomationsCore
  #closed = false

  constructor(core: AutomationsCore) {
    this.#core = core
  }

  async start(): Promise<void> {
    await this.refresh()
  }

  dispose(): void {
    this.#closed = true
  }

  async refresh(): Promise<void> {
    try {
      const result = await this.#core.request<{ automations: readonly AutomationView[] }>('automations.list')
      if (this.#closed) return
      this.items.set(result.automations)
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    this.busy.set(id)
    try {
      await this.#core.request('automations.setEnabled', { automationId: id, enabled })
      await this.refresh()
    } catch (error) {
      if (!this.#closed) this.error.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(null)
    }
  }

  async runNow(id: string): Promise<void> {
    this.busy.set(id)
    try {
      await this.#core.request('automations.runNow', { automationId: id })
      await this.refresh()
    } catch (error) {
      if (!this.#closed) this.error.set(messageOf(error))
    } finally {
      if (!this.#closed) this.busy.set(null)
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
