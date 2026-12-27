import { batch, signal } from 'nsh'

export type SubagentPaneId = `subagent:${string}`
export type DockPaneId = 'auxiliary' | 'files' | 'review' | 'terminal' | 'browser' | SubagentPaneId

interface ThreadDock {
  readonly open: boolean
  readonly panes: readonly DockPaneId[]
  readonly panel: DockPaneId
}

export class DockState {
  readonly isOpen = (): boolean => this.#open()
  readonly panesOf = (): readonly DockPaneId[] => this.#panes()
  readonly panelOf = (): DockPaneId => this.#panel()
  readonly isFullscreen = (): boolean => this.#fullscreen()
  readonly #open = signal(false)
  readonly #panes = signal<readonly DockPaneId[]>([])
  readonly #panel = signal<DockPaneId>('files')
  readonly #fullscreen = signal(false)
  readonly #byThread = new Map<string, ThreadDock>()

  remember(threadId: string | null): void {
    if (threadId === null) return
    this.#byThread.set(threadId, { open: this.isOpen(), panes: this.panesOf(), panel: this.panelOf() })
  }

  restore(threadId: string | null): void {
    const held = threadId === null ? undefined : this.#byThread.get(threadId)
    batch(() => {
      this.#open.set(held?.open ?? false)
      this.#panes.set(held?.panes ?? [])
      this.#panel.set(held?.panel ?? 'files')
      this.#fullscreen.set(false)
    })
  }

  prune(alive: ReadonlySet<string>): void {
    for (const id of [...this.#byThread.keys()]) {
      if (!alive.has(id)) this.#byThread.delete(id)
    }
  }

  show(threadId: string | null, panel: DockPaneId): void {
    if (threadId === null) return
    batch(() => {
      this.#panel.set(panel)
      this.#panes.update((held) => (held.includes(panel) ? held : [...held, panel]))
      this.#open.set(true)
    })
    this.remember(threadId)
  }

  toggle(threadId: string | null): DockPaneId | null {
    if (threadId === null) return null
    const next = !this.isOpen()
    batch(() => {
      this.#open.set(next)
      if (!next) this.#fullscreen.set(false)
    })
    this.remember(threadId)
    return next && this.panesOf().length > 0 ? this.panelOf() : null
  }

  close(threadId: string | null): void {
    batch(() => {
      this.#open.set(false)
      this.#fullscreen.set(false)
    })
    this.remember(threadId)
  }

  toggleFullscreen(threadId: string | null): void {
    if (!this.isOpen()) return
    this.#fullscreen.update((full) => !full)
    this.remember(threadId)
  }

  closePane(threadId: string | null, panel: DockPaneId): void {
    const held = this.panesOf().filter((id) => id !== panel)
    batch(() => {
      this.#panes.set(held)
      if (held.length === 0) this.#fullscreen.set(false)
      else if (this.panelOf() === panel) this.#panel.set(held[held.length - 1] ?? 'files')
    })
    this.remember(threadId)
  }

  setSubagentPanes(paneIds: readonly SubagentPaneId[]): void {
    const wanted = new Set<string>(paneIds)
    batch(() => {
      this.#panes.update((held) => [
        ...held.filter((id): id is Exclude<DockPaneId, SubagentPaneId> => !id.startsWith('subagent:')),
        ...paneIds,
      ])
      if (this.#panel().startsWith('subagent:') && !wanted.has(this.#panel())) {
        const rest = this.#panes().filter((id) => !id.startsWith('subagent:'))
        this.#panel.set(rest[rest.length - 1] ?? 'files')
      }
    })
  }
}
