import { errorMessageOf } from '@poietica/foundation'
import { batch, signal } from 'nsh'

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

export interface ReviewChangeView {
  readonly path: string
  readonly change: string
  readonly oldPath: string | null
}

export type ReviewBase = 'HEAD' | 'index'

export interface ReviewStatusView {
  readonly isRepo: boolean
  readonly branch: string | null
  readonly ahead: number
  readonly behind: number
  readonly staged: readonly ReviewChangeView[]
  readonly unstaged: readonly ReviewChangeView[]
}

export type ReviewPatchView =
  { readonly phase: 'loading' } | { readonly phase: 'ready'; readonly patch: string } | { readonly phase: 'failed' }

export type ReviewPhase = 'asking' | 'notARepository' | 'unreadable' | 'ready'

export class ReviewSession {
  readonly base = signal<ReviewBase>('HEAD')
  readonly status = signal<ReviewStatusView | null>(null)
  readonly files = signal<readonly ReviewFileView[]>([])
  readonly patches = signal<ReadonlyMap<string, ReviewPatchView>>(new Map())
  readonly phase = signal<ReviewPhase>('asking')
  readonly selected = signal<string | null>(null)
  readonly patch = signal<string | null>(null)
  readonly error = signal<string | null>(null)
  #workspaceId: string
  readonly #core: ReviewCore
  readonly #unsubscribes: (() => void)[] = []
  #closed = false
  #refreshSeq = 0
  #epoch = 0
  readonly #patchSeqs = new Map<string, number>()

  constructor(core: ReviewCore, workspaceId: string) {
    this.#core = core
    this.#workspaceId = workspaceId
    if (core.on !== undefined) {
      this.#unsubscribes.push(
        core.on('git.changed', (params) => {
          const event = params as { readonly workspaceId?: string }
          if (event.workspaceId === this.#workspaceId) void this.refresh()
        }),
      )
    }
  }

  async start(): Promise<void> {
    await this.refresh()
  }

  dispose(): void {
    this.#closed = true
    this.#refreshSeq += 1
    this.#epoch += 1
    this.#patchSeqs.clear()
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
  }

  setWorkspace(workspaceId: string): void {
    if (this.#workspaceId === workspaceId) return
    this.#workspaceId = workspaceId
    this.#epoch += 1
    this.#patchSeqs.clear()
    batch(() => {
      this.#clearSelection()
      this.files.set([])
      this.status.set(null)
      this.phase.set('asking')
      this.error.set(null)
    })
    void this.refresh()
  }

  async setBase(base: ReviewBase): Promise<void> {
    if (this.base() === base) return
    this.base.set(base)
    this.#epoch += 1
    this.#patchSeqs.clear()
    this.#clearSelection()
    await this.refresh()
  }

  async refresh(): Promise<void> {
    if (this.#closed) return
    const seq = ++this.#refreshSeq
    const epoch = ++this.#epoch
    try {
      const status = await this.#core.request<ReviewStatusView>('git.status', { workspaceId: this.#workspaceId })
      if (this.#closed || seq !== this.#refreshSeq) return
      this.status.set(status)
      if (!status.isRepo) {
        this.#clearSelection()
        this.files.set([])
        this.phase.set('notARepository')
        this.error.set(null)
        return
      }
      const result = await this.#core.request<{ readonly files: readonly ReviewFileView[] }>('git.review', {
        workspaceId: this.#workspaceId,
        base: this.base(),
      })
      if (this.#closed || seq !== this.#refreshSeq) return
      this.#clearSelection()
      this.files.set(result.files)
      this.phase.set('ready')
      this.error.set(null)
    } catch (error) {
      if (this.#closed || seq !== this.#refreshSeq) return
      if (epoch === this.#epoch) {
        this.error.set(errorMessageOf(error))
        this.phase.set('unreadable')
      }
    }
  }

  async openFile(path: string): Promise<void> {
    this.selected.set(path)
    this.patch.set(null)
    await this.loadPatch(path)
  }

  async select(path: string): Promise<void> {
    if (this.selected() === path) {
      this.selected.set(null)
      this.patch.set(null)
      return
    }
    this.selected.set(path)
    this.patch.set(null)
    await this.loadPatch(path)
  }

  async loadPatch(path: string): Promise<void> {
    if (this.#closed) return
    const held = this.patches().get(path)
    if (held !== undefined && held.phase === 'ready') {
      if (this.selected() === path) this.patch.set(held.patch)
      return
    }
    if (held !== undefined && held.phase === 'loading') return
    const base = this.base()
    const workspaceId = this.#workspaceId
    const epoch = this.#epoch
    const seq = (this.#patchSeqs.get(path) ?? 0) + 1
    this.#patchSeqs.set(path, seq)
    this.#setPatch(path, { phase: 'loading' })
    try {
      const result = await this.#core.request<{ readonly patch: string }>('git.filePatch', {
        workspaceId,
        path,
        base,
      })
      if (this.#stalePatch(path, seq, epoch, base, workspaceId)) return
      this.#setPatch(path, { phase: 'ready', patch: result.patch })
      if (this.selected() === path) this.patch.set(result.patch)
    } catch (error) {
      if (this.#stalePatch(path, seq, epoch, base, workspaceId)) return
      this.#setPatch(path, { phase: 'failed' })
      this.error.set(errorMessageOf(error))
      if (this.selected() === path) this.patch.set(null)
    }
  }

  #stalePatch(path: string, seq: number, epoch: number, base: ReviewBase, workspaceId: string): boolean {
    return (
      this.#closed ||
      epoch !== this.#epoch ||
      base !== this.base() ||
      workspaceId !== this.#workspaceId ||
      this.#patchSeqs.get(path) !== seq
    )
  }

  #clearSelection(): void {
    this.patches.set(new Map())
    this.selected.set(null)
    this.patch.set(null)
  }

  #setPatch(path: string, value: ReviewPatchView): void {
    const next = new Map(this.patches())
    next.set(path, value)
    this.patches.set(next)
  }

  async toggleStage(path: string): Promise<void> {
    const method = this.base() === 'index' ? 'git.unstage' : 'git.stage'
    try {
      await this.#core.request(method, { workspaceId: this.#workspaceId, paths: [path] })
      await this.refresh()
      this.selected.set(null)
      this.patch.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(errorMessageOf(error))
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
      this.error.set(`提交失败：${errorMessageOf(error)}`)
    }
  }

  async push(): Promise<void> {
    try {
      await this.#core.request('git.push', { workspaceId: this.#workspaceId })
      await this.refresh()
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(`推送失败：${errorMessageOf(error)}`)
    }
  }

  async applyCommand(): Promise<string> {
    const files = this.files()
    if (files.length === 0) return ''
    const base = this.base()
    const workspaceId = this.#workspaceId
    const chunks: string[] = []
    for (const file of files) {
      if (this.#closed) return ''
      const patch = await this.#patchTextFor(file.path, base)
      if (this.#closed || base !== this.base() || workspaceId !== this.#workspaceId) return ''
      if (patch !== '') chunks.push(patch)
    }
    return `git apply --3way - <<'PATCH'
${chunks.join('')}
PATCH
`
  }

  async #patchTextFor(path: string, base: ReviewBase): Promise<string> {
    const held = this.patches().get(path)
    if (held !== undefined && held.phase === 'ready') return held.patch
    const result = await this.#core.request<{ readonly patch: string }>('git.filePatch', {
      workspaceId: this.#workspaceId,
      path,
      base,
    })
    return result.patch
  }
}
