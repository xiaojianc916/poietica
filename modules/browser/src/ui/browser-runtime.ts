import { signal, type WebViewNavigation, type WebViewRef } from 'nsh'
import { normalizeUrl } from './address'
import { decodePickerMessage, type PickedElementView } from './picker-message'
import { clampZoom } from './zoom'

export interface BrowserTab {
  readonly id: string
  readonly address: string
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly error: string | null
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly editing: boolean
  readonly zoom: number
  readonly navSeq: number
  readonly loadSeq: number
}

export interface ClosedBrowserTab {
  readonly url: string
  readonly title: string
}

export interface BrowserPickCommand {
  readonly seq: number
  readonly tabId: string
  readonly token: string
  readonly mode: 'start' | 'cancel'
}

const RECENTLY_CLOSED_MAX = 10

function titleFor(url: string, title: string): string {
  if (title.trim() !== '') return title.trim()
  if (url === '') return '新标签页'
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

export class BrowserRuntime {
  readonly tabs = signal<readonly BrowserTab[]>([])
  readonly activeId = signal<string | null>(null)
  readonly focusRequest = signal(0)
  readonly recentlyClosed = signal<readonly ClosedBrowserTab[]>([])
  readonly pickCommand = signal<BrowserPickCommand | null>(null)
  readonly pickingTabId = signal<string | null>(null)
  readonly drivenTabs = signal<readonly string[]>([])
  #serial = 0
  #pickSeq = 0
  #pickToken: string | null = null
  readonly #views = new Map<string, WebViewRef>()
  readonly #listeners = new Set<(tabId: string | null) => void>()

  readonly active = (): BrowserTab | null => {
    const id = this.activeId()
    if (id === null) return null
    return this.tabs().find((tab) => tab.id === id) ?? null
  }

  tab(id: string): BrowserTab | null {
    return this.tabs().find((tab) => tab.id === id) ?? null
  }

  onChange(listener: (tabId: string | null) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #notify(tabId: string | null): void {
    for (const listener of [...this.#listeners]) listener(tabId)
  }

  bindView(id: string, view: WebViewRef | null): void {
    if (view === null) {
      if (!this.#views.delete(id)) return
    } else {
      if (this.#views.get(id) === view) return
      this.#views.set(id, view)
    }
    this.#notify(id)
  }

  viewOf(id: string | null): WebViewRef | null {
    return id === null ? null : (this.#views.get(id) ?? null)
  }

  newTab(): string {
    this.cancelPick()
    this.#serial += 1
    const id = `browser-${String(this.#serial)}`
    const tab: BrowserTab = {
      id,
      address: '',
      url: '',
      title: '新标签页',
      loading: false,
      error: null,
      canGoBack: false,
      canGoForward: false,
      editing: false,
      zoom: 0,
      navSeq: 0,
      loadSeq: 0,
    }
    this.tabs.update((held) => [...held, tab])
    this.activeId.set(id)
    this.#notify(id)
    return id
  }

  select(id: string): void {
    if (!this.tabs().some((tab) => tab.id === id)) return
    if (this.pickingTabId() !== null && this.pickingTabId() !== id) this.cancelPick()
    this.activeId.set(id)
    this.#notify(id)
  }

  close(id: string): void {
    const closing = this.tabs().find((tab) => tab.id === id)
    const held = this.tabs().filter((tab) => tab.id !== id)
    if (closing === undefined || held.length === this.tabs().length) return
    if (this.pickingTabId() === id) this.cancelPick()
    if (this.drivenTabs().includes(id)) this.drivenTabs.set(this.drivenTabs().filter((tabId) => tabId !== id))
    this.#views.delete(id)
    if (closing.url !== '') {
      this.recentlyClosed.update((recent) =>
        [{ url: closing.url, title: closing.title }, ...recent].slice(0, RECENTLY_CLOSED_MAX),
      )
    }
    this.tabs.set(held)
    if (this.activeId() === id) this.activeId.set(held.at(-1)?.id ?? null)
    this.#notify(id)
  }

  reopenClosed(index: number): string | null {
    const item = this.recentlyClosed()[index]
    if (item === undefined) return null
    this.recentlyClosed.set(this.recentlyClosed().filter((_, at) => at !== index))
    const id = this.newTab()
    this.go(id, item.url)
    return id
  }

  closeActive(): void {
    const id = this.activeId()
    if (id !== null) this.close(id)
  }

  #patch(id: string, patch: Partial<BrowserTab>): void {
    this.tabs.update((held) => held.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)))
    this.#notify(id)
  }

  setAddress(id: string, address: string): void {
    this.#patch(id, { address })
  }

  setEditing(id: string, editing: boolean): void {
    this.#patch(id, { editing })
  }

  go(id: string, raw: string, source: 'user' | 'agent' = 'user'): void {
    const tab = this.tabs().find((candidate) => candidate.id === id)
    const url = normalizeUrl(raw)
    if (tab === undefined || url === '') return
    if (this.pickingTabId() === id) this.cancelPick()
    if (source === 'agent') this.markDriven(id)
    else this.clearDriven(id)
    this.#patch(id, {
      address: url,
      url,
      title: titleFor(url, ''),
      loading: true,
      error: null,
      editing: false,
      navSeq: tab.navSeq + 1,
    })
  }

  reload(id: string, source: 'user' | 'agent' = 'user'): void {
    if (!this.tabs().some((tab) => tab.id === id)) return
    if (this.pickingTabId() === id) this.cancelPick()
    if (source === 'agent') this.markDriven(id)
    else this.clearDriven(id)
    this.#patch(id, { loading: true, error: null })
  }

  stop(id: string): void {
    this.#patch(id, { loading: false })
  }

  onLoadStart(id: string, nav: WebViewNavigation): void {
    const tab = this.tabs().find((candidate) => candidate.id === id)
    if (tab === undefined) return
    this.#patch(id, {
      loading: true,
      error: null,
      ...(nav.url !== '' && tab.editing !== true ? { url: nav.url, address: nav.url } : {}),
      canGoBack: nav.canGoBack,
      canGoForward: nav.canGoForward,
    })
  }

  onNavigation(id: string, nav: WebViewNavigation): void {
    const tab = this.tabs().find((candidate) => candidate.id === id)
    if (tab === undefined) return
    const finished = tab.loading && !nav.loading
    this.#patch(id, {
      ...(nav.url === '' ? {} : { url: nav.url }),
      ...(nav.url === '' || tab.editing === true ? {} : { address: nav.url }),
      title: titleFor(nav.url === '' ? tab.url : nav.url, nav.title),
      loading: nav.loading,
      ...(nav.loading ? { error: null } : {}),
      canGoBack: nav.canGoBack,
      canGoForward: nav.canGoForward,
      ...(finished ? { loadSeq: tab.loadSeq + 1 } : {}),
    })
  }

  onError(id: string, message: string): void {
    const tab = this.tabs().find((candidate) => candidate.id === id)
    if (tab === undefined) return
    this.#patch(id, { loading: false, error: message, loadSeq: tab.loadSeq + 1 })
  }

  setZoom(id: string, level: number): void {
    const tab = this.tabs().find((candidate) => candidate.id === id)
    if (tab === undefined) return
    const next = clampZoom(level)
    if (tab.zoom === next) return
    this.#patch(id, { zoom: next })
  }

  zoomOfActive(): number {
    return this.active()?.zoom ?? 0
  }

  setActiveZoom(level: number): void {
    const id = this.activeId()
    if (id !== null) this.setZoom(id, level)
  }

  focusAddress(): void {
    this.focusRequest.update((value) => value + 1)
  }

  isPicking(id: string): boolean {
    return this.pickingTabId() === id
  }

  setDriven(tabIds: readonly string[]): void {
    const open = new Set(this.tabs().map((tab) => tab.id))
    const next = [...new Set(tabIds)].filter((id) => open.has(id))
    const current = this.drivenTabs()
    if (next.length === current.length && next.every((id, index) => id === current[index])) return
    this.drivenTabs.set(next)
    this.#notify(null)
  }

  markDriven(id: string): void {
    if (!this.tabs().some((tab) => tab.id === id)) return
    if (this.drivenTabs().includes(id)) return
    this.setDriven([...this.drivenTabs(), id])
  }

  clearDriven(id: string): void {
    if (!this.drivenTabs().includes(id)) return
    this.setDriven(this.drivenTabs().filter((tabId) => tabId !== id))
  }

  driven(): boolean {
    return this.drivenTabs().length > 0
  }

  startPick(): boolean {
    const tab = this.active()
    if (tab === null || tab.url === '') return false
    this.clearDriven(tab.id)
    this.#pickSeq += 1
    const token = crypto.randomUUID()
    this.#pickToken = token
    this.pickingTabId.set(tab.id)
    this.pickCommand.set({ seq: this.#pickSeq, tabId: tab.id, token, mode: 'start' })
    return true
  }

  togglePick(): boolean {
    const tab = this.active()
    if (tab === null || tab.url === '') return false
    if (this.pickingTabId() === tab.id) {
      this.cancelPick()
      return true
    }
    return this.startPick()
  }

  cancelPick(): void {
    const tabId = this.pickingTabId()
    if (tabId === null) return
    this.#pickSeq += 1
    this.#pickToken = null
    this.pickingTabId.set(null)
    this.pickCommand.set({ seq: this.#pickSeq, tabId, token: '', mode: 'cancel' })
  }

  receivePickMessage(tabId: string, raw: string): PickedElementView | null {
    if (this.pickingTabId() !== tabId) return null
    const outcome = decodePickerMessage(raw)
    if (outcome === null || this.#pickToken === null || outcome.token !== this.#pickToken) return null
    this.#pickToken = null
    this.pickingTabId.set(null)
    if (outcome.kind === 'cancelled') return null
    const tab = this.tabs().find((row) => row.id === tabId)
    return {
      url: tab?.url ?? '',
      submission: outcome.submission,
      elementType: outcome.elementType,
      comment: outcome.comment,
      report: outcome.report,
    }
  }
}
