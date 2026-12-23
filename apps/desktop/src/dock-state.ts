import { type Signal, signal } from 'nsh'

export type SubagentPaneId = `subagent:${string}`
export type DockPaneId = 'auxiliary' | 'files' | 'review' | 'terminal' | 'browser' | SubagentPaneId

interface ThreadDock {
  readonly open: boolean
  readonly panes: readonly DockPaneId[]
  readonly panel: DockPaneId
}

export class DockState {
  readonly open: Signal<boolean> = signal(false)
  readonly panes: Signal<readonly DockPaneId[]> = signal<readonly DockPaneId[]>([])
  readonly panel: Signal<DockPaneId> = signal<DockPaneId>('files')
  readonly fullscreen: Signal<boolean> = signal(false)
  readonly #byThread = new Map<string, ThreadDock>()

  remember(threadId: string | null): void {
    if (threadId === null) return
    this.#byThread.set(threadId, { open: this.open(), panes: this.panes(), panel: this.panel() })
  }

  restore(threadId: string | null): void {
    const held = threadId === null ? undefined : this.#byThread.get(threadId)
    this.open.set(held?.open ?? false)
    this.panes.set(held?.panes ?? [])
    this.panel.set(held?.panel ?? 'files')
    this.fullscreen.set(false)
  }

  prune(alive: ReadonlySet<string>): void {
    for (const id of [...this.#byThread.keys()]) {
      if (!alive.has(id)) this.#byThread.delete(id)
    }
  }

  show(threadId: string | null, panel: DockPaneId): void {
    if (threadId === null) return
    this.panel.set(panel)
    this.panes.update((held) => (held.includes(panel) ? held : [...held, panel]))
    this.open.set(true)
    this.remember(threadId)
  }

  toggle(threadId: string | null): DockPaneId | null {
    if (threadId === null) return null
    const next = !this.open()
    this.open.set(next)
    let reopened: DockPaneId | null = null
    if (next) {
      if (this.panes().length > 0) reopened = this.panel()
    } else this.fullscreen.set(false)
    this.remember(threadId)
    return reopened
  }

  close(threadId: string | null): void {
    this.open.set(false)
    this.fullscreen.set(false)
    this.remember(threadId)
  }

  toggleFullscreen(threadId: string | null): void {
    if (!this.open()) return
    this.fullscreen.update((full) => !full)
    this.remember(threadId)
  }

  closePane(threadId: string | null, panel: DockPaneId): void {
    const held = this.panes().filter((id) => id !== panel)
    this.panes.set(held)
    if (held.length === 0) {
      this.fullscreen.set(false)
      this.remember(threadId)
      return
    }
    if (this.panel() === panel) this.panel.set(held[held.length - 1] ?? 'files')
    this.remember(threadId)
  }
}
