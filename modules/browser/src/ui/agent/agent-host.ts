import { WebView } from 'nsh'
import { BrowserDriver, type DriverEnv, type DriverRuntime } from '../../agent/driver'
import type { BrowserRuntime } from '../browser-runtime'

function runtimePortOf(runtime: BrowserRuntime): DriverRuntime {
  return {
    tabs: () => {
      const activeId = runtime.activeId()
      const driven = new Set(runtime.drivenTabs())
      return runtime.tabs().map((tab) => ({
        id: tab.id,
        url: tab.url,
        title: tab.title,
        loading: tab.loading,
        error: tab.error,
        canGoBack: tab.canGoBack,
        canGoForward: tab.canGoForward,
        active: tab.id === activeId,
        driven: driven.has(tab.id),
        ready: runtime.viewOf(tab.id) !== null,
        loadSeq: tab.loadSeq,
      }))
    },
    activeId: () => runtime.activeId(),
    createTab: () => runtime.newTab(),
    select: (id) => runtime.select(id),
    close: (id) => runtime.close(id),
    navigate: (id, url) => runtime.go(id, url, 'agent'),
    reload: (id) => runtime.reload(id, 'agent'),
    stop: (id) => runtime.stop(id),
    markDriven: (id) => runtime.markDriven(id),
    onChange: (listener) => runtime.onChange(listener),
    viewOf: (id) => runtime.viewOf(id),
  }
}

export class BrowserAgentHost {
  readonly #driver: BrowserDriver
  #reveal: () => void = () => undefined

  constructor(runtime: BrowserRuntime) {
    const env: DriverEnv = {
      inputAvailable: () => {
        try {
          return Promise.resolve(WebView.inputAvailable())
            .then((available) => available === true)
            .catch(() => false)
        } catch {
          return Promise.resolve(false)
        }
      },
      reveal: () => {
        this.#reveal()
      },
    }
    this.#driver = new BrowserDriver(runtimePortOf(runtime), env)
  }

  setReveal(reveal: () => void): void {
    this.#reveal = reveal
  }

  handle(method: string, params: unknown): Promise<unknown> {
    return this.#driver.handle(method, params)
  }
}
