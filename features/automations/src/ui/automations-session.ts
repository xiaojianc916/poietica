import { errorMessageOf } from '@poietica/foundation'
import { signal } from 'nsh'
import type { AutomationDraftView, AutomationRunView, AutomationView, ScheduleView } from './automation-view'

export interface AutomationsCore {
  request<T>(method: string, params?: unknown): Promise<T>
  on(method: string, listener: (params: unknown) => void): () => void
}

export const RUNS_LIMIT = 50

const REPAIR_INTERVAL_MS = 15_000

export interface SchedulePreviewView {
  readonly times: readonly number[]
  readonly problem: string | null
}

export class AutomationsSession {
  readonly items = signal<readonly AutomationView[]>([])
  readonly runs = signal<Readonly<Record<string, readonly AutomationRunView[]>>>({})
  readonly loaded = signal(false)
  readonly error = signal<string | null>(null)
  readonly watchError = signal<string | null>(null)
  readonly pending = signal<readonly string[]>([])
  readonly #core: AutomationsCore
  readonly #commands = new Map<string, Promise<boolean>>()
  readonly #runSerials = new Map<string, number>()
  #unsubscribes: (() => void)[] = []
  #refreshSeq = 0
  #commandEpoch = 0
  #timer: ReturnType<typeof setInterval> | undefined
  #closed = false
  #started = false

  constructor(core: AutomationsCore) {
    this.#core = core
  }

  async start(): Promise<void> {
    if (this.#started) return
    this.#started = true
    this.#closed = false
    this.#attach()
    await this.refresh()
    if (this.#closed) return
    this.#timer = setInterval(() => {
      void this.refresh()
    }, REPAIR_INTERVAL_MS)
  }

  dispose(): void {
    this.#closed = true
    this.#started = false
    this.#commandEpoch += 1
    this.#refreshSeq += 1
    if (this.#timer !== undefined) clearInterval(this.#timer)
    this.#timer = undefined
    for (const unsubscribe of this.#unsubscribes.splice(0)) {
      try {
        unsubscribe()
      } catch {}
    }
    this.#runSerials.clear()
    this.#commands.clear()
    this.pending.set([])
  }

  automation(id: string): AutomationView | null {
    return this.items().find((row) => row.id === id) ?? null
  }

  runsOf(id: string): readonly AutomationRunView[] {
    return this.runs()[id] ?? []
  }

  async refresh(): Promise<boolean> {
    if (this.#closed) return false
    const seq = ++this.#refreshSeq
    try {
      const result = await this.#core.request<{ automations: readonly AutomationView[] }>('automations.list')
      if (this.#closed || seq !== this.#refreshSeq) return false
      this.items.set(result.automations)
      this.loaded.set(true)
      this.error.set(null)
      const alive = new Set(result.automations.map((automation) => automation.id))
      const heldRuns = this.runs()
      const removedIds = Object.keys(heldRuns).filter((id) => !alive.has(id))
      if (removedIds.length > 0) {
        const nextRuns = { ...heldRuns }
        for (const id of removedIds) {
          delete nextRuns[id]
          this.#runSerials.delete(id)
        }
        this.runs.set(nextRuns)
      }
      await Promise.all(
        result.automations.map((automation) => (seq === this.#refreshSeq ? this.#refreshRuns(automation) : undefined)),
      )
      return seq === this.#refreshSeq
    } catch (error) {
      if (this.#closed || seq !== this.#refreshSeq) return false
      this.loaded.set(true)
      this.error.set(errorMessageOf(error))
      return false
    }
  }

  async create(draft: AutomationDraftView): Promise<boolean> {
    return this.#command('create', '没能创建定时任务，请重试', async () => {
      await this.#core.request('automations.create', draft)
      await this.refresh()
    })
  }

  async update(id: string, draft: AutomationDraftView, enabled: boolean): Promise<boolean> {
    return this.#command(`update:${id}`, '保存失败，草稿未覆盖', async () => {
      const saved = await this.#core.request<AutomationView>('automations.update', { automationId: id, patch: draft })
      if (saved.enabled !== enabled) {
        await this.#core.request('automations.setEnabled', { automationId: id, enabled })
      }
      await this.refresh()
    })
  }

  async remove(id: string): Promise<boolean> {
    return this.#command(`remove:${id}`, '没能删除定时任务，请重试', async () => {
      await this.#core.request('automations.remove', { automationId: id })
      if (this.#closed) return
      const runs = { ...this.runs() }
      delete runs[id]
      this.#runSerials.delete(id)
      this.runs.set(runs)
      this.items.set(this.items().filter((row) => row.id !== id))
    })
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    return this.#command(`enable:${id}`, '没能修改计划状态，请重试', async () => {
      await this.#core.request('automations.setEnabled', { automationId: id, enabled })
      await this.refresh()
    })
  }

  async runNow(id: string): Promise<boolean> {
    return this.#command(`run:${id}`, '运行请求未确认', async () => {
      const run = await this.#core.request<AutomationRunView>('automations.runNow', { automationId: id })
      if (this.#closed) return
      this.#applyRun(run)
      await this.refresh()
    })
  }

  async cancel(runId: string): Promise<boolean> {
    return this.#command(`cancel:${runId}`, '停止请求未确认', async () => {
      await this.#core.request('automations.cancelRun', { runId })
      await this.refresh()
    })
  }

  async preview(schedule: ScheduleView, count: number): Promise<SchedulePreviewView> {
    return this.#core.request<SchedulePreviewView>('automations.previewSchedule', { schedule, count })
  }

  async draftControls(model: { readonly provider: string; readonly id: string } | null): Promise<unknown> {
    return this.#core.request<unknown>('controls.draft', { model, thinking: null, posture: null })
  }

  #attach(): void {
    try {
      this.#unsubscribes.push(
        this.#core.on('automations.changed', () => {
          if (!this.#closed) void this.refresh()
        }),
        this.#core.on('automations.runUpdated', (params) => {
          if (!this.#closed) this.#applyRun(params as AutomationRunView)
        }),
      )
      this.watchError.set(null)
    } catch (error) {
      this.watchError.set(`自动化更新订阅失败，正在通过读取核对：${errorMessageOf(error)}`)
    }
  }

  async #refreshRuns(automation: AutomationView): Promise<void> {
    const held = this.runs()[automation.id]
    const fresh = automation.lastRun
    if (held === undefined) {
      if (fresh !== null) await this.#loadRuns(automation.id)
      return
    }
    const latest = held[0]
    if (
      fresh === null
        ? latest !== undefined
        : latest === undefined ||
          latest.id !== fresh.id ||
          latest.outcome !== fresh.outcome ||
          latest.settledAt !== fresh.settledAt
    ) {
      await this.#loadRuns(automation.id)
    }
  }

  async #loadRuns(id: string): Promise<void> {
    const serial = (this.#runSerials.get(id) ?? 0) + 1
    this.#runSerials.set(id, serial)
    try {
      const result = await this.#core.request<{ runs: readonly AutomationRunView[] }>('automations.runs', {
        automationId: id,
        limit: RUNS_LIMIT,
      })
      if (this.#closed || this.#runSerials.get(id) !== serial) return
      this.runs.set({ ...this.runs(), [id]: result.runs })
    } catch {}
  }

  #applyRun(run: AutomationRunView): void {
    this.#runSerials.set(run.automationId, (this.#runSerials.get(run.automationId) ?? 0) + 1)
    const known = this.runs()[run.automationId] ?? []
    const next = known.some((row) => row.id === run.id)
      ? known.map((row) => (row.id === run.id ? run : row))
      : [run, ...known].slice(0, RUNS_LIMIT)
    this.runs.set({ ...this.runs(), [run.automationId]: next })
  }

  #command(key: string, operation: string, send: () => Promise<void>): Promise<boolean> {
    const held = this.#commands.get(key)
    if (held !== undefined) return held
    const epoch = this.#commandEpoch
    this.error.set(null)
    const receipt = Promise.resolve()
      .then(send)
      .then(
        () => true,
        (error: unknown) => {
          if (!this.#closed && epoch === this.#commandEpoch) this.error.set(`${operation}：${errorMessageOf(error)}`)
          return false
        },
      )
      .finally(() => {
        if (epoch !== this.#commandEpoch) return
        this.#commands.delete(key)
        this.pending.set([...this.#commands.keys()])
      })
    this.#commands.set(key, receipt)
    this.pending.set([...this.#commands.keys()])
    return receipt
  }
}
