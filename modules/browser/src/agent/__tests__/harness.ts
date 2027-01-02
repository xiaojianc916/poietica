/// <reference lib="dom" />
import {
  BrowserDriver,
  type DriverEnv,
  type DriverRuntime,
  type DriverSendInput,
  type DriverTab,
  type DriverView,
} from '../driver'

export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Fixture {
  readonly title: string
  readonly body: string
}

const boxes = new WeakMap<Element, Box>()
const scrollState = { x: 0, y: 0 }
let installed = false

export function place(el: Element, x: number, y: number, width = 120, height = 28): void {
  boxes.set(el, { x, y, width, height })
}

function resetScroll(): void {
  scrollState.x = 0
  scrollState.y = 0
}

export function installLayout(): void {
  if (installed) return
  installed = true
  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: HTMLElement) {
      const box = boxes.get(this) ?? { x: 0, y: 0, width: 0, height: 0 }
      return {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        top: box.y,
        left: box.x,
        right: box.x + box.width,
        bottom: box.y + box.height,
        toJSON: () => ({}),
      }
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value(): void {},
  })
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value(x: number, y: number): Element | null {
      const all = Array.from(document.querySelectorAll('*'))
      for (let index = all.length - 1; index >= 0; index -= 1) {
        const el = all[index] as Element
        const box = boxes.get(el)
        if (box === undefined) continue
        if (x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height) return el
      }
      return null
    },
  })
  Object.defineProperty(window, 'scrollX', { configurable: true, get: () => scrollState.x })
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollState.y })
  Object.defineProperty(window, 'scrollBy', {
    configurable: true,
    value: (x = 0, y = 0): void => {
      scrollState.x = Math.max(0, scrollState.x + Number(x))
      scrollState.y = Math.max(0, scrollState.y + Number(y))
    },
  })
  Object.defineProperty(window, 'scrollTo', {
    configurable: true,
    value: (x: number | ScrollToOptions = 0, y = 0): void => {
      if (typeof x === 'object') {
        scrollState.x = Math.max(0, Number(x.left ?? scrollState.x))
        scrollState.y = Math.max(0, Number(x.top ?? scrollState.y))
      } else {
        scrollState.x = Math.max(0, Number(x))
        scrollState.y = Math.max(0, Number(y))
      }
    },
  })
}

function nativeSetValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
}

export class TestPage implements DriverView {
  readonly inputs: DriverSendInput[] = []
  muted = false

  async evaluate(script: string): Promise<{ value: unknown }> {
    const run = new Function('return (' + script + '\n)') as () => Promise<unknown>
    const value = await run()
    return { value }
  }

  goBack(): void {}

  goForward(): void {}

  reload(): void {}

  stopLoading(): void {}

  load(_options: { readonly src: string }): void {}

  loadFixture(fixture: Fixture): void {
    document.title = fixture.title
    document.body.innerHTML = fixture.body
    delete (window as unknown as Record<string, unknown>).__poieticaBrowserAgentState
    try {
      ;(document.activeElement as HTMLElement | null)?.blur?.()
    } catch {
      /* ignore */
    }
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => 2000 })
    Object.defineProperty(document.documentElement, 'scrollWidth', { configurable: true, get: () => 1200 })
  }

  sendInput(input: DriverSendInput): void {
    this.inputs.push(input)
    if (this.muted) throw new Error('sendInput muted')
    if (input.type === 'click') {
      const hit = document.elementFromPoint(input.x, input.y)
      if (hit instanceof HTMLElement) hit.click()
      return
    }
    if (input.type === 'text') {
      this.#insertText(input.text)
      return
    }
    this.#pressKey(input.key)
  }

  #insertText(text: string): void {
    const active = document.activeElement as HTMLElement | null
    if (active === null) return
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      const start = active.selectionStart ?? active.value.length
      const end = active.selectionEnd ?? active.value.length
      const next = active.value.slice(0, start) + text + active.value.slice(end)
      nativeSetValue(active, next)
      try {
        active.setSelectionRange(start + text.length, start + text.length)
      } catch {
        /* ignore */
      }
      active.dispatchEvent(
        new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }),
      )
      return
    }
    if (active.isContentEditable) {
      active.textContent = (active.textContent ?? '') + text
      active.dispatchEvent(
        new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }),
      )
    }
  }

  #pressKey(key: 'Enter' | 'Tab' | 'Escape' | 'Backspace'): void {
    const active = document.activeElement as HTMLElement | null
    if (active === null) return
    if (key === 'Enter') {
      const form = (active as HTMLInputElement).form
      if (form !== undefined && form !== null) {
        const submitter = form.querySelector(
          'button[type="submit"], input[type="submit"], button:not([type])',
        ) as HTMLElement | null
        if (submitter !== null) submitter.click()
        else form.requestSubmit()
        return
      }
      active.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }))
      return
    }
    if (key === 'Escape') {
      active.blur()
      return
    }
    if ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && key === 'Backspace') {
      const next = active.value.slice(0, Math.max(0, active.value.length - 1))
      nativeSetValue(active, next)
      active.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
}

interface TabState {
  readonly id: string
  url: string
  title: string
  loading: boolean
  error: string | null
  canGoBack: boolean
  canGoForward: boolean
  loadSeq: number
  view: TestPage | null
  readonly page: TestPage
}

export class TestRuntime implements DriverRuntime {
  readonly fixtures = new Map<string, Fixture>()
  readonly defaultFixture: Fixture = { title: 'Blank', body: '<p>blank</p>' }
  readonly reveals = { count: 0 }
  readonly #tabs: TabState[] = []
  readonly #listeners = new Set<(tabId: string | null) => void>()
  readonly #driven = new Set<string>()
  #activeId: string | null = null
  #serial = 0
  loadDelayMs = 5
  muted = false

  createTab(): string {
    this.#serial += 1
    const id = 'tab-' + String(this.#serial)
    const page = new TestPage()
    page.muted = this.muted
    const tab: TabState = {
      id,
      url: '',
      title: '新标签页',
      loading: false,
      error: null,
      canGoBack: false,
      canGoForward: false,
      loadSeq: 0,
      view: null,
      page,
    }
    this.#tabs.push(tab)
    this.#activeId = id
    this.#notify(id)
    return id
  }

  activeId(): string | null {
    return this.#activeId
  }

  tabs(): readonly DriverTab[] {
    return this.#tabs.map((tab) => ({
      id: tab.id,
      url: tab.url,
      title: tab.title,
      loading: tab.loading,
      error: tab.error,
      canGoBack: tab.canGoBack,
      canGoForward: tab.canGoForward,
      active: tab.id === this.#activeId,
      driven: this.#driven.has(tab.id),
      ready: tab.view !== null,
      loadSeq: tab.loadSeq,
    }))
  }

  select(id: string): void {
    if (this.#find(id) === undefined) return
    this.#activeId = id
    this.#notify(id)
  }

  close(id: string): void {
    const index = this.#tabs.findIndex((tab) => tab.id === id)
    if (index === -1) return
    this.#tabs.splice(index, 1)
    this.#driven.delete(id)
    if (this.#activeId === id) this.#activeId = this.#tabs.at(-1)?.id ?? null
    this.#notify(id)
  }

  navigate(id: string, url: string): void {
    const tab = this.#find(id)
    if (tab === undefined) return
    this.#driven.add(id)
    tab.url = url
    tab.title = ''
    tab.loading = true
    tab.error = null
    this.#notify(id)
    setTimeout(() => {
      if (this.#find(id) !== tab) return
      tab.view = tab.page
      this.#notify(id)
      this.#load(tab)
    }, 1)
  }

  reload(id: string): void {
    const tab = this.#find(id)
    if (tab === undefined) return
    this.#driven.add(id)
    tab.loading = true
    tab.error = null
    this.#notify(id)
    setTimeout(() => {
      if (this.#find(id) !== tab) return
      this.#load(tab)
    }, 1)
  }

  stop(id: string): void {
    const tab = this.#find(id)
    if (tab === undefined || !tab.loading) return
    tab.loading = false
    this.#notify(id)
  }

  markDriven(id: string): void {
    const tab = this.#find(id)
    if (tab === undefined) return
    this.#driven.add(id)
    this.#notify(id)
  }

  onChange(listener: (tabId: string | null) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  viewOf(id: string): DriverView | null {
    return this.#find(id)?.view ?? null
  }

  pageOf(id: string): TestPage | null {
    return this.#find(id)?.page ?? null
  }

  tabOf(id: string): DriverTab | null {
    return this.tabs().find((tab) => tab.id === id) ?? null
  }

  #load(tab: TabState): void {
    const fixture = this.fixtures.get(tab.url) ?? this.defaultFixture
    resetScroll()
    tab.page.loadFixture(fixture)
    tab.title = fixture.title
    setTimeout(() => {
      if (this.#find(tab.id) !== tab) return
      tab.loading = false
      tab.loadSeq += 1
      this.#notify(tab.id)
    }, this.loadDelayMs)
  }

  #find(id: string): TabState | undefined {
    return this.#tabs.find((tab) => tab.id === id)
  }

  #notify(tabId: string | null): void {
    for (const listener of [...this.#listeners]) listener(tabId)
  }
}

export const HOST_METHODS = [
  'browser.host.list',
  'browser.host.open',
  'browser.host.history',
  'browser.host.close',
  'browser.host.snapshot',
  'browser.host.click',
  'browser.host.type',
  'browser.host.press',
  'browser.host.scroll',
  'browser.host.eval',
] as const

export interface TestHarness {
  readonly runtime: TestRuntime
  readonly driver: BrowserDriver
  readonly hostHandlers: Record<string, (params: unknown) => Promise<unknown>>
  readonly setTrusted: (value: boolean) => void
  readonly setMuted: (value: boolean) => void
}

export function createHarness(options: { readonly trusted?: boolean; readonly muted?: boolean } = {}): TestHarness {
  installLayout()
  const runtime = new TestRuntime()
  runtime.muted = options.muted === true
  let trusted = options.trusted === true
  const env: DriverEnv = {
    inputAvailable: async () => trusted,
    reveal: () => {
      runtime.reveals.count += 1
    },
  }
  const driver = new BrowserDriver(runtime, env)
  const hostHandlers: Record<string, (params: unknown) => Promise<unknown>> = {}
  for (const method of HOST_METHODS) hostHandlers[method] = (params) => driver.handle(method, params)
  return {
    runtime,
    driver,
    hostHandlers,
    setTrusted: (value) => {
      trusted = value
    },
    setMuted: (value) => {
      runtime.muted = value
      for (let index = 1; index <= 20; index += 1) {
        const page = runtime.pageOf('tab-' + String(index))
        if (page !== null) page.muted = value
      }
    },
  }
}

export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}
