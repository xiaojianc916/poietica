import type { Disposable } from '@poietica/foundation'
import { signal } from 'nsh'

export interface WorkspaceScope {
  readonly generation: number
  readonly workspaceId: string | null
}

export interface WorkspaceControllerDeps {
  readonly onSelected: (scope: WorkspaceScope) => void
  readonly onCleared: (scope: WorkspaceScope) => void
}

export class WorkspaceController {
  readonly activeWorkspaceId = signal<string | null>(null)
  readonly #d: WorkspaceControllerDeps
  readonly #scoped: Disposable[] = []
  #generation = 0
  #disposed = false

  constructor(deps: WorkspaceControllerDeps) {
    this.#d = deps
  }

  get generation(): number {
    return this.#generation
  }

  scope(): WorkspaceScope {
    return { generation: this.#generation, workspaceId: this.activeWorkspaceId() }
  }

  isCurrent(generation: number): boolean {
    return !this.#disposed && generation === this.#generation
  }

  addScoped(disposable: Disposable): void {
    if (this.#disposed) {
      disposable.dispose()
      return
    }
    this.#scoped.push(disposable)
  }

  select(workspaceId: string): boolean {
    if (this.activeWorkspaceId() === workspaceId) return false
    this.#advance(workspaceId)
    this.#d.onSelected(this.scope())
    return true
  }

  clear(): boolean {
    if (this.activeWorkspaceId() === null) return false
    this.#advance(null)
    this.#d.onCleared(this.scope())
    return true
  }

  dispose(): void {
    this.#disposed = true
    this.#disposeScoped()
  }

  #advance(workspaceId: string | null): void {
    this.#generation += 1
    this.#disposeScoped()
    this.activeWorkspaceId.set(workspaceId)
  }

  #disposeScoped(): void {
    for (const disposable of this.#scoped.splice(0)) disposable.dispose()
  }
}
