import { signal, type WebViewNavigation } from 'nsh'

/*
 * 浏览器面板的标签状态：每枚标签独立的地址草稿、已提交 URL、标题、加载与错误。
 * 原版把标签真相放在浏览器宿主 store 里，右坞只根据它画页签；nsh 侧由应用持有一只运行时，
 * 切坞格/切设置页不丢标签。真正的页面装载仍由单枚 WebView 按 active.url 切换承担。
 */

export interface BrowserTab {
  readonly id: string
  readonly address: string
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly error: string | null
}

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
  #serial = 0

  readonly active = (): BrowserTab | null => {
    const id = this.activeId()
    if (id === null) return null
    return this.tabs().find((tab) => tab.id === id) ?? null
  }

  newTab(): string {
    this.#serial += 1
    const id = `browser-${String(this.#serial)}`
    const tab: BrowserTab = { id, address: '', url: '', title: '新标签页', loading: false, error: null }
    this.tabs.update((held) => [...held, tab])
    this.activeId.set(id)
    return id
  }

  select(id: string): void {
    if (this.tabs().some((tab) => tab.id === id)) this.activeId.set(id)
  }

  close(id: string): void {
    const held = this.tabs().filter((tab) => tab.id !== id)
    if (held.length === this.tabs().length) return
    this.tabs.set(held)
    if (this.activeId() === id) this.activeId.set(held.at(-1)?.id ?? null)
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

  /** 地址栏回车/前往：只提交新 URL；纯空白不动（原版同样不导航）。 */
  go(id: string, raw: string): void {
    const url = normalizeUrl(raw)
    if (url === '') return
    this.#patch(id, { address: url, url, title: titleFor(url, ''), loading: true, error: null })
  }

  onLoadStart(id: string, nav: WebViewNavigation): void {
    this.#patch(id, { loading: true })
    if (nav.url !== '') this.#patch(id, { url: nav.url, address: nav.url })
  }

  onNavigation(id: string, nav: WebViewNavigation): void {
    this.#patch(id, {
      ...(nav.url === '' ? {} : { url: nav.url, address: nav.url }),
      title: titleFor(nav.url, nav.title),
      loading: nav.loading,
      error: null,
    })
  }

  onError(id: string, message: string): void {
    this.#patch(id, { loading: false, error: message })
  }

  focusAddress(): void {
    this.focusRequest.update((value) => value + 1)
  }
}
