import { signal } from 'nsh'

/*
 * 代码审查页的会话：把 git.review / git.filePatch / git.stage 折成界面要读的信号。
 * 只认一个最小的 Core 端口（发请求、收通知），不认宿主。
 */

export interface ReviewCore {
  request<T>(method: string, params?: unknown): Promise<T>
  on?(method: string, listener: (params: unknown) => void): () => void
}

export interface ReviewFileView {
  readonly path: string
  readonly oldPath: string | null
  readonly change: string
  readonly additions: number
  readonly deletions: number
  readonly binary: boolean
}

export type ReviewBase = 'HEAD' | 'index'

export interface ReviewStatusView {
  readonly isRepo: boolean
  readonly branch: string | null
  readonly ahead: number
  readonly behind: number
}

export class ReviewSession {
  readonly base = signal<ReviewBase>('HEAD')
  readonly status = signal<ReviewStatusView | null>(null)
  readonly files = signal<readonly ReviewFileView[]>([])
  readonly selected = signal<string | null>(null)
  readonly patch = signal<string | null>(null)
  readonly error = signal<string | null>(null)
  #workspaceId: string
  readonly #core: ReviewCore
  #closed = false

  constructor(core: ReviewCore, workspaceId: string) {
    this.#core = core
    this.#workspaceId = workspaceId
  }

  async start(): Promise<void> {
    await this.refresh()
  }

  dispose(): void {
    this.#closed = true
  }

  setWorkspace(workspaceId: string): void {
    if (this.#workspaceId === workspaceId) return
    this.#workspaceId = workspaceId
    this.selected.set(null)
    this.patch.set(null)
    void this.refresh()
  }

  async setBase(base: ReviewBase): Promise<void> {
    if (this.base() === base) return
    this.base.set(base)
    this.selected.set(null)
    this.patch.set(null)
    await this.refresh()
  }

  async refresh(): Promise<void> {
    try {
      const result = await this.#core.request<{ files: readonly ReviewFileView[] }>('git.review', {
        workspaceId: this.#workspaceId,
        base: this.base(),
      })
      if (this.#closed) return
      this.files.set(result.files)
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
    }
    try {
      const status = await this.#core.request<{
        isRepo: boolean
        branch: string | null
        ahead: number
        behind: number
      }>('git.status', { workspaceId: this.#workspaceId })
      if (this.#closed) return
      this.status.set(status)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
    }
  }

  /** 从别的入口（状态条 Git 卡）点开一个文件：已经选中的保持不动，否则读它的补丁。 */
  async openFile(path: string): Promise<void> {
    if (this.selected() === path) return
    await this.select(path)
  }

  async select(path: string): Promise<void> {
    if (this.selected() === path) {
      this.selected.set(null)
      this.patch.set(null)
      return
    }
    this.selected.set(path)
    try {
      const result = await this.#core.request<{ patch: string }>('git.filePatch', {
        workspaceId: this.#workspaceId,
        path,
        base: this.base(),
      })
      if (this.#closed) return
      this.patch.set(result.patch)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
      this.patch.set(null)
    }
  }

  /** base 是 HEAD 时「暂存」，是 index 时「取消暂存」；两条都回整份改动清单。 */
  async toggleStage(path: string): Promise<void> {
    const method = this.base() === 'index' ? 'git.unstage' : 'git.stage'
    try {
      await this.#core.request(method, { workspaceId: this.#workspaceId, paths: [path] })
      await this.refresh()
      if (this.selected() === path) this.selected.set(null)
      this.patch.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
    }
  }

  /** 提交：消息留空由 Core 自动生成；push 为 true 时提交完接着推送。 */
  async commit(message: string, stageAll: boolean, push: boolean): Promise<void> {
    try {
      await this.#core.request('git.commit', { workspaceId: this.#workspaceId, message, stageAll })
      if (push) await this.#core.request('git.push', { workspaceId: this.#workspaceId })
      this.selected.set(null)
      this.patch.set(null)
      await this.refresh()
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(`提交失败：${messageOf(error)}`)
    }
  }

  /** 只推送（不提交）。 */
  async push(): Promise<void> {
    try {
      await this.#core.request('git.push', { workspaceId: this.#workspaceId })
      await this.refresh()
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(`推送失败：${messageOf(error)}`)
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
