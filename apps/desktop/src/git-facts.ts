import type { StatusGitData } from '@poietica/feature-conversation/ui'
import { errorMessageOf } from '@poietica/foundation'
import { signal } from 'nsh'
import { logger } from './host/log'

export interface GitFactsHost {
  request<T>(method: string, params?: unknown): Promise<T>
  currentWorkspace(): { readonly id: string } | null
  notify(text: string, tone: 'error'): void
}

export class GitFacts {
  readonly facts = (): StatusGitData | null => this.#facts()
  readonly busy = (): boolean => this.#busy()
  readonly #facts = signal<StatusGitData | null>(null)
  readonly #busy = signal(false)
  readonly #host: GitFactsHost
  #watchedWorkspaceId: string | null = null
  #seq = 0
  #pendingOps = 0

  constructor(host: GitFactsHost) {
    this.#host = host
  }

  #beginOp(): void {
    this.#pendingOps += 1
    this.#busy.set(true)
  }

  #endOp(): void {
    this.#pendingOps -= 1
    this.#busy.set(this.#pendingOps > 0)
  }

  async refresh(): Promise<void> {
    const seq = ++this.#seq
    const workspace = this.#host.currentWorkspace()
    if (workspace === null) {
      this.#facts.set(null)
      return
    }
    try {
      const status = await this.#host.request<{
        isRepo: boolean
        branch: string | null
        detachedAt: string | null
        upstream: string | null
        upstreamStat: { added: number; removed: number } | null
        staged: readonly unknown[]
        unstaged: readonly unknown[]
      }>('git.status', { workspaceId: workspace.id })
      if (seq !== this.#seq || this.#host.currentWorkspace()?.id !== workspace.id) return
      if (!status.isRepo) {
        this.#facts.set(null)
        return
      }
      const [review, listing] = await Promise.all([
        this.#host.request<{ files: readonly { path: string; additions: number; deletions: number }[] }>('git.review', {
          workspaceId: workspace.id,
          base: 'HEAD',
        }),
        this.#host.request<{ current: string | null; branches: readonly { name: string }[] }>('git.branches', {
          workspaceId: workspace.id,
        }),
      ])
      if (seq !== this.#seq || this.#host.currentWorkspace()?.id !== workspace.id) return
      const files = review.files.map((file) => ({
        path: file.path,
        added: file.additions,
        removed: file.deletions,
      }))
      const added = files.reduce((sum, file) => sum + file.added, 0)
      const removed = files.reduce((sum, file) => sum + file.removed, 0)
      this.#facts.set({
        status: {
          branch: status.branch,
          detachedAt: status.detachedAt,
          upstream: status.upstream,
          upstreamStat: status.upstreamStat,
          added,
          removed,
          dirtyFileCount: files.length,
          stagedCount: status.staged.length,
        },
        files,
        branches: listing.branches.map((branch) => branch.name),
      })
    } catch (error) {
      if (seq !== this.#seq) return
      logger.warn('git facts read failed', { error: errorMessageOf(error) })
    }
  }

  reconcile(): void {
    const workspace = this.#host.currentWorkspace()
    this.#watch(workspace?.id ?? null)
    void this.refresh()
  }

  resetWatch(): void {
    this.#watchedWorkspaceId = null
  }

  async switchBranch(branch: string): Promise<boolean> {
    if (this.#host.currentWorkspace() === null) return false
    this.#beginOp()
    try {
      await this.requestSwitchBranch(branch)
      return true
    } catch (error) {
      this.#host.notify(`切换分支失败：${errorMessageOf(error)}`, 'error')
      return false
    } finally {
      this.#endOp()
    }
  }

  async createBranch(branch: string): Promise<boolean> {
    if (this.#host.currentWorkspace() === null) return false
    this.#beginOp()
    try {
      await this.requestCreateBranch(branch)
      return true
    } catch (error) {
      this.#host.notify(`新建分支失败：${errorMessageOf(error)}`, 'error')
      return false
    } finally {
      this.#endOp()
    }
  }

  async requestSwitchBranch(branch: string): Promise<void> {
    const workspace = this.#host.currentWorkspace()
    if (workspace === null) return
    await this.#host.request('git.switchBranch', { workspaceId: workspace.id, branch })
    await this.refresh()
  }

  async requestCreateBranch(branch: string): Promise<void> {
    const workspace = this.#host.currentWorkspace()
    if (workspace === null) return
    await this.#host.request('git.createBranch', { workspaceId: workspace.id, branch })
    await this.refresh()
  }

  async commit(message: string, stageAll: boolean, push: boolean): Promise<void> {
    const workspace = this.#host.currentWorkspace()
    if (workspace === null) return
    this.#beginOp()
    try {
      await this.#host.request('git.commit', { workspaceId: workspace.id, message, stageAll })
      if (push) await this.#host.request('git.push', { workspaceId: workspace.id })
      await this.refresh()
    } catch (error) {
      this.#host.notify(`提交失败：${errorMessageOf(error)}`, 'error')
    } finally {
      this.#endOp()
    }
  }

  async push(): Promise<void> {
    const workspace = this.#host.currentWorkspace()
    if (workspace === null) return
    this.#beginOp()
    try {
      await this.#host.request('git.push', { workspaceId: workspace.id })
      await this.refresh()
    } catch (error) {
      this.#host.notify(`推送失败：${errorMessageOf(error)}`, 'error')
    } finally {
      this.#endOp()
    }
  }

  #watch(workspaceId: string | null): void {
    if (this.#watchedWorkspaceId === workspaceId) return
    const previous = this.#watchedWorkspaceId
    this.#watchedWorkspaceId = workspaceId
    if (previous !== null) {
      void this.#host.request('git.unwatch', { workspaceId: previous }).catch((error: unknown) => {
        logger.warn('git unwatch failed', { error: errorMessageOf(error) })
      })
    }
    if (workspaceId !== null) {
      void this.#host.request('git.watch', { workspaceId }).catch((error: unknown) => {
        logger.warn('git watch failed', { error: errorMessageOf(error) })
      })
    }
  }
}
