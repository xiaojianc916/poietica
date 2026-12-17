import { signal, type WebViewNavigation } from 'nsh'
import { decodePickerMessage, type PickedElementView } from './picker-message'

/*
 * 浏览器面板的标签状态：每枚标签独立的地址草稿、已提交 URL、标题、加载与错误。
 * 原版把标签真相放在浏览器宿主 store 里，右坞只根据它画页签；nsh 侧由应用持有一只运行时，
 * 切坞格/切设置页不丢标签。真正的页面装载仍由单枚 WebView 按 active.url 切换承担。
 *
 * 驱动边界：nsh WebView2 没有 Electron `WebContents.debugger` / CDP 挂载接口，面板定位为用户查看器；
 * omp browser 工具继续经 relay / 扩展驱动外部 Chromium。`drivenTabs` 留给未来宿主报告本面板标签被驱动，
 * 当前没有生产调用方。
 */

export interface BrowserTab {
  readonly id: string
  readonly address: string
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly error: string | null
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  /** 地址栏正在编辑：页面导航回报不覆盖草稿（原版 AddressInput 的 editing ref）。 */
  readonly editing: boolean
  /** 每标签独立缩放档位（-3…5，0 为 100%，旧宿主的 zoom 字段）。 */
  readonly zoom: number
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

function normalizeUrl(raw: string): string {
  const text = raw.trim()
  if (text === '') return ''
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text) ? text : `https://${text}`
}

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
  /** 「聚焦地址栏」命令的请求序号（只对当前显示中的浏览器面板生效）。 */
  readonly focusRequest = signal(0)
  readonly recentlyClosed = signal<readonly ClosedBrowserTab[]>([])
  /** 面板据此对当前 WebView 注入/取消拾取脚本；每发一条命令序号 +1。 */
  readonly pickCommand = signal<BrowserPickCommand | null>(null)
  /** 正在拾取的标签（同时只租给一枚标签，与旧宿主一致）。 */
  readonly pickingTabId = signal<string | null>(null)
  /** 宿主报告被 AI 驱动的标签（面板是用户查看器，当前生产恒为空；至少一枚即画流光环）。 */
  readonly drivenTabs = signal<readonly string[]>([])
  #serial = 0
  #pickSeq = 0
  #pickToken: string | null = null

  readonly active = (): BrowserTab | null => {
    const id = this.activeId()
    if (id === null) return null
    return this.tabs().find((tab) => tab.id === id) ?? null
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
    }
    this.tabs.update((held) => [...held, tab])
    this.activeId.set(id)
    return id
  }

  select(id: string): void {
    if (!this.tabs().some((tab) => tab.id === id)) return
    if (this.pickingTabId() !== null && this.pickingTabId() !== id) this.cancelPick()
    this.activeId.set(id)
  }

  close(id: string): void {
    const closing = this.tabs().find((tab) => tab.id === id)
    const held = this.tabs().filter((tab) => tab.id !== id)
    if (closing === undefined || held.length === this.tabs().length) return
    if (this.pickingTabId() === id) this.cancelPick()
    if (this.drivenTabs().includes(id)) this.drivenTabs.set(this.drivenTabs().filter((tabId) => tabId !== id))
    if (closing.url !== '') {
      this.recentlyClosed.update((recent) =>
        [{ url: closing.url, title: closing.title }, ...recent].slice(0, RECENTLY_CLOSED_MAX),
      )
    }
    this.tabs.set(held)
    if (this.activeId() === id) this.activeId.set(held.at(-1)?.id ?? null)
  }

  /** 重新打开最近关闭的一枚：地址与标题照旧，新开一枚标签并设为活动。 */
  reopenClosed(index: number): string | null {
    const item = this.recentlyClosed()[index]
    if (item === undefined) return null
    this.recentlyClosed.set(this.recentlyClosed().filter((_, at) => at !== index))
    const id = this.newTab()
    this.#patch(id, {
      address: item.url,
      url: item.url,
      title: titleFor(item.url, item.title),
      loading: true,
      error: null,
    })
    return id
  }

  closeActive(): void {
    const id = this.activeId()
    if (id !== null) this.close(id)
  }

  #patch(id: string, patch: Partial<BrowserTab>): void {
    this.tabs.update((held) => held.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)))
  }

  setAddress(id: string, address: string): void {
    this.#patch(id, { address })
  }

  setEditing(id: string, editing: boolean): void {
    this.#patch(id, { editing })
  }

  /** 地址栏回车/前往：只提交新 URL；纯空白不动（原版同样不导航）。 */
  go(id: string, raw: string): void {
    const url = normalizeUrl(raw)
    if (url === '') return
    if (this.pickingTabId() === id) this.cancelPick()
    this.#patch(id, { address: url, url, title: titleFor(url, ''), loading: true, error: null, editing: false })
  }

  /** 刷新：先标回装载中（后续导航事件会纠正）。 */
  reload(id: string): void {
    if (this.pickingTabId() === id) this.cancelPick()
    this.#patch(id, { loading: true, error: null })
  }

  /** 停止装载：原生 WebView 由面板调 stopLoading，状态先落回未装载。 */
  stop(id: string): void {
    this.#patch(id, { loading: false })
  }

  onLoadStart(id: string, nav: WebViewNavigation): void {
    const tab = this.tabs().find((candidate) => candidate.id === id)
    this.#patch(id, {
      loading: true,
      ...(nav.url !== '' && tab?.editing !== true ? { url: nav.url, address: nav.url } : {}),
      canGoBack: nav.canGoBack,
      canGoForward: nav.canGoForward,
    })
  }

  onNavigation(id: string, nav: WebViewNavigation): void {
    const tab = this.tabs().find((candidate) => candidate.id === id)
    this.#patch(id, {
      ...(nav.url === '' ? {} : { url: nav.url }),
      ...(nav.url === '' || tab?.editing === true ? {} : { address: nav.url }),
      title: titleFor(nav.url === '' ? (tab?.url ?? '') : nav.url, nav.title),
      loading: nav.loading,
      error: null,
      canGoBack: nav.canGoBack,
      canGoForward: nav.canGoForward,
    })
  }

  onError(id: string, message: string): void {
    this.#patch(id, { loading: false, error: message })
  }

  /** 设置某标签的缩放档位（范围 -3…5，越界夹住；未知标签不动）。 */
  setZoom(id: string, level: number): void {
    if (!this.tabs().some((tab) => tab.id === id)) return
    const next = Math.max(-3, Math.min(5, Math.round(Number.isFinite(level) ? level : 0)))
    const tab = this.tabs().find((candidate) => candidate.id === id)
    if (tab === undefined || tab.zoom === next) return
    this.#patch(id, { zoom: next })
  }

  /** 当前活动标签的缩放档位；面板菜单用。 */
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

  /** 宿主报告当前挂着 AI 调试器的标签；只保留本运行时真的开着的标签，重复与陈旧 id 丢掉。 */
  setDriven(tabIds: readonly string[]): void {
    const open = new Set(this.tabs().map((tab) => tab.id))
    const next = [...new Set(tabIds)].filter((id) => open.has(id))
    const current = this.drivenTabs()
    if (next.length === current.length && next.every((id, index) => id === current[index])) return
    this.drivenTabs.set(next)
  }

  /** 至少一张标签挂着 AI 调试器（旧 BrowserState.driven 的同一口径）。 */
  driven(): boolean {
    return this.drivenTabs().length > 0
  }

  /** 在当前活动标签上开始拾取（空白标签不能开始）；已有拾取会被新租约顶掉。 */
  startPick(): boolean {
    const tab = this.active()
    if (tab === null || tab.url === '') return false
    this.#pickSeq += 1
    const token = crypto.randomUUID()
    this.#pickToken = token
    this.pickingTabId.set(tab.id)
    this.pickCommand.set({ seq: this.#pickSeq, tabId: tab.id, token, mode: 'start' })
    return true
  }

  /** 工具栏按钮的两态：正在拾取就取消，否则开始。 */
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

  /** 页面里拾取脚本发回的结果：只认当前租约的 token；取消或旧消息返回 null。 */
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
