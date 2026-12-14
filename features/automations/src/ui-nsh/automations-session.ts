import { signal } from 'nsh'
import type { AutomationDraftView, AutomationRunView, AutomationView, ScheduleView } from './automation-view'

/*
 * 自动化页的会话：目录、运行记录、预览与四条写操作。
 *
 * 运行记录不进 Automation 实体，所以按 id 各拉一份缓存（原版 store 的同一条口径）；`automations.runUpdated`
 * 只更新缓存里的那一条，`automations.changed` 到了就整份重读。Core 会重启、通知是有损的，
 * 这里另有一条定时对账（原版 15s）。
 */

/** 外壳到 Core 的最小连接面。 */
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
  #unsubscribes: (() => void)[] = []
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
    if (this.#timer !== undefined) clearInterval(this.#timer)
    this.#timer = undefined
    for (const unsubscribe of this.#unsubscribes.splice(0)) {
      try {
        unsubscribe()
      } catch {
        /* 释放订阅失败不影响关闭。 */
      }
    }
  }

  automation(id: string): AutomationView | null {
    return this.items().find((row) => row.id === id) ?? null
  }

  runsOf(id: string): readonly AutomationRunView[] {
    return this.runs()[id] ?? []
  }

  async refresh(): Promise<boolean> {
    try {
      const result = await this.#core.request<{ automations: readonly AutomationView[] }>('automations.list')
      if (this.#closed) return false
      this.items.set(result.automations)
      this.loaded.set(true)
      this.error.set(null)
      await Promise.all(result.automations.map((automation) => this.#loadRuns(automation.id)))
      return true
    } catch (error) {
      if (this.#closed) return false
      this.loaded.set(true)
      this.error.set(messageOf(error))
      return false
    }
  }

  async create(draft: AutomationDraftView): Promise<boolean> {
    return this.#command('create', '创建失败', async () => {
      await this.#core.request('automations.create', draft)
      await this.refresh()
    })
  }

  /** 保存：先写草稿，再按开关补一次启停（原版 store.update 的两步）。 */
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
    return this.#command(`remove:${id}`, '删除失败', async () => {
      await this.#core.request('automations.remove', { automationId: id })
      if (this.#closed) return
      const runs = { ...this.runs() }
      delete runs[id]
      this.runs.set(runs)
      this.items.set(this.items().filter((row) => row.id !== id))
    })
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    return this.#command(`enable:${id}`, '修改计划状态失败', async () => {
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

  /** 编辑器的模型与档位清单：`controls.draft` 读一次（不开会话），与入口页同一条路。 */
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
      this.watchError.set(`自动化更新订阅失败，正在通过读取核对：${messageOf(error)}`)
    }
  }

  async #loadRuns(id: string): Promise<void> {
    try {
      const result = await this.#core.request<{ runs: readonly AutomationRunView[] }>('automations.runs', {
        automationId: id,
        limit: RUNS_LIMIT,
      })
      if (this.#closed) return
      this.runs.set({ ...this.runs(), [id]: result.runs })
    } catch {
      /* 单条运行记录读不到不影响目录；下一次对账会重试。 */
    }
  }

  #applyRun(run: AutomationRunView): void {
    const known = this.runs()[run.automationId] ?? []
    const next = known.some((row) => row.id === run.id)
      ? known.map((row) => (row.id === run.id ? run : row))
      : [run, ...known].slice(0, RUNS_LIMIT)
    this.runs.set({ ...this.runs(), [run.automationId]: next })
  }

  /** 同一条命令在途时不再发第二次（原版的命令回执去重）。 */
  #command(key: string, operation: string, send: () => Promise<void>): Promise<boolean> {
    const held = this.#commands.get(key)
    if (held !== undefined) return held
    this.error.set(null)
    const receipt = Promise.resolve()
      .then(send)
      .then(
        () => true,
        (error: unknown) => {
          if (!this.#closed) this.error.set(`${operation}：${messageOf(error)}`)
          return false
        },
      )
      .finally(() => {
        this.#commands.delete(key)
        this.pending.set([...this.#commands.keys()])
      })
    this.#commands.set(key, receipt)
    this.pending.set([...this.#commands.keys()])
    return receipt
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
