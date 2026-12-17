import { signal } from 'nsh'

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
