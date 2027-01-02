import { AppError, SystemErrorCode } from '@poietica/foundation'
import {
  type BrowserScrollInfo,
  type BrowserSnapshot,
  type BrowserTabInfo,
  type BrowserTarget,
  browserSnapshotSchema,
} from '../contract'
import { normalizeUrl } from '../ui/address'
import { browserPageAgentSource } from './page-agent-source'

export type DriverSendInput =
  | { readonly type: 'click'; readonly x: number; readonly y: number }
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'key'; readonly key: 'Enter' | 'Tab' | 'Escape' | 'Backspace' }

export interface DriverView {
  evaluate(script: string, options?: { timeout?: number }): Promise<{ value: unknown }>
  sendInput?(input: DriverSendInput): void
  goBack(): void
  goForward(): void
  reload(): void
  stopLoading(): void
  load(options: { src: string }): void
}

export interface DriverTab {
  readonly id: string
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly error: string | null
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly active: boolean
  readonly driven: boolean
  readonly ready: boolean
  readonly loadSeq: number
}

export interface DriverRuntime {
  tabs(): readonly DriverTab[]
  activeId(): string | null
  createTab(): string
  select(id: string): void
  close(id: string): void
  navigate(id: string, url: string): void
  reload(id: string): void
  stop(id: string): void
  markDriven(id: string): void
  onChange(listener: (tabId: string | null) => void): () => void
  viewOf(id: string): DriverView | null
}

export interface DriverEnv {
  readonly inputAvailable: () => Promise<boolean>
  readonly reveal: () => void
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
}

export const BROWSER_TOOL_TIMEOUT_MIN_MS = 1000
export const BROWSER_TOOL_TIMEOUT_MAX_MS = 120_000
const EVALUATE_PAD_MS = 2000
const SETTLE_QUIET_MS = 350
const SETTLE_MAX_MS = 15_000
const VIEW_WAIT_MS = 5000
const TRUSTED_KEYS: ReadonlySet<string> = new Set(['Enter', 'Tab', 'Escape', 'Backspace'])

interface PageOutcome {
  readonly ok: boolean
  readonly error: string | null
  readonly code: string | null
  readonly data: Record<string, unknown>
}

interface TabResult {
  readonly ok: boolean
  readonly error: string | null
  readonly tab: BrowserTabInfo
}

interface ClickResult extends TabResult {
  readonly detail: string | null
  readonly trusted: boolean
}

interface TypeResult extends ClickResult {
  readonly value: string | null
  readonly submitted: boolean
}

interface HistoryParams {
  readonly tabId: string | null
  readonly action: 'back' | 'forward' | 'reload' | 'stop'
  readonly timeoutMs: number
}

interface OpenParams {
  readonly tabId: string | null
  readonly url: string
  readonly newTab: boolean
  readonly timeoutMs: number
}

interface SnapshotParams {
  readonly tabId: string | null
  readonly selector: string | null
  readonly includeText: boolean
  readonly includeElements: boolean
  readonly includeHidden: boolean
  readonly viewportOnly: boolean
  readonly maxElements: number
  readonly maxTextChars: number
  readonly timeoutMs: number
}

interface SnapshotResult extends TabResult {
  readonly snapshot: BrowserSnapshot | null
}

interface ScrollResult extends TabResult {
  readonly scroll: BrowserScrollInfo | null
}

interface EvalResult extends TabResult {
  readonly value: unknown
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function invalid(message: string): never {
  throw new AppError(SystemErrorCode.invalidParams, message)
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCodeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : null
}

function evaluateMessage(code: string | null, error: unknown, timeoutMs: number): string {
  if (code === 'ETIMEDOUT') return '页面脚本执行超时（' + String(timeoutMs) + ' ms）'
  if (code === 'ERR_NSH_WEBVIEW_ABORTED') return '页面正在导航，操作被中断，请稍后重试'
  if (code === 'ERR_NSH_QUOTA_EXCEEDED') return '页面脚本或返回值超出大小限制'
  if (code === 'ERR_ACCESS_DENIED') return '应用没有执行网页脚本的权限（webview 能力）'
  if (code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM') return '当前平台不支持在网页中执行脚本'
  return '页面脚本失败：' + errorMessageOf(error)
}

function failure(error: string, code: string | null): PageOutcome {
  return { ok: false, error, code, data: {} }
}

function parsePageValue(value: unknown): PageOutcome {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return failure('页面脚本返回了意外的结果', 'bad_result')
  }
  const record = value as Record<string, unknown>
  if (record.ok === true) return { ok: true, error: null, code: null, data: record }
  const error = typeof record.error === 'string' ? record.error : '页面操作失败'
  const code = typeof record.code === 'string' ? record.code : null
  return { ok: false, error, code, data: record }
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function numberOf(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function scriptFor(op: string, args: Record<string, unknown>): string {
  const payload = JSON.stringify(args)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  return '(' + browserPageAgentSource() + ')(' + JSON.stringify(op) + ', ' + payload + ')'
}

function targetOf(value: unknown): BrowserTarget {
  if (typeof value !== 'object' || value === null) return { ref: null, selector: null, text: null }
  const record = value as Record<string, unknown>
  return {
    ref: textOrNull(record.ref),
    selector: textOrNull(record.selector),
    text: textOrNull(record.text),
  }
}

function targetOrNull(value: unknown): BrowserTarget | null {
  return value === null || value === undefined ? null : targetOf(value)
}

function recordOf(params: unknown): Record<string, unknown> {
  if (typeof params !== 'object' || params === null) return {}
  return params as Record<string, unknown>
}

export class BrowserDriver {
  readonly #runtime: DriverRuntime
  readonly #env: DriverEnv
  #inputPromise: Promise<boolean> | null = null

  constructor(runtime: DriverRuntime, env: DriverEnv) {
    this.#runtime = runtime
    this.#env = env
  }

  async handle(method: string, params: unknown): Promise<unknown> {
    const input = recordOf(params)
    const routes: Record<string, () => Promise<unknown>> = {
      'browser.host.list': async () => await this.#list(),
      'browser.host.open': async () => await this.#open(input as unknown as OpenParams),
      'browser.host.history': async () => await this.#history(input as unknown as HistoryParams),
      'browser.host.close': async () => this.#close(textOf(input.tabId)),
      'browser.host.snapshot': async () => await this.#snapshot(input as unknown as SnapshotParams),
      'browser.host.click': async () =>
        await this.#click(input.tabId as string | null, targetOf(input.target), input.timeoutMs as number),
      'browser.host.type': async () =>
        await this.#type(
          input.tabId as string | null,
          targetOf(input.target),
          textOf(input.text),
          input.clear === true,
          input.submit === true,
          input.timeoutMs as number,
        ),
      'browser.host.press': async () =>
        await this.#press(
          input.tabId as string | null,
          textOf(input.key),
          targetOrNull(input.target),
          input.timeoutMs as number,
        ),
      'browser.host.scroll': async () =>
        await this.#scroll(
          input.tabId as string | null,
          input.direction as 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom',
          typeof input.amount === 'number' ? input.amount : null,
          targetOrNull(input.target),
          input.timeoutMs as number,
        ),
      'browser.host.eval': async () =>
        await this.#eval(input.tabId as string | null, textOf(input.code), input.timeoutMs as number),
    }
    const route = routes[method]
    if (route === undefined) invalid('未知的内置浏览器宿主方法：' + method)
    return await route()
  }

  #now(): number {
    return this.#env.now?.() ?? Date.now()
  }

  #sleep(ms: number): Promise<void> {
    return this.#env.sleep?.(ms) ?? defaultSleep(ms)
  }

  #input(): Promise<boolean> {
    this.#inputPromise ??= this.#env.inputAvailable().catch(() => false)
    return this.#inputPromise
  }

  #tabs(): readonly DriverTab[] {
    return this.#runtime.tabs()
  }

  #tab(id: string): DriverTab | null {
    return this.#tabs().find((tab) => tab.id === id) ?? null
  }

  #active(): DriverTab | null {
    const id = this.#runtime.activeId()
    return id === null ? null : this.#tab(id)
  }

  #resolve(tabId: string | null): DriverTab {
    const tab = tabId === null ? this.#active() : this.#tab(tabId)
    if (tab === null) {
      invalid(tabId === null ? '内置浏览器还没有标签页，先用 browser_open 打开一个地址' : '找不到标签页：' + tabId)
    }
    return tab
  }

  #info(tab: DriverTab): BrowserTabInfo {
    return {
      id: tab.id,
      url: tab.url,
      title: tab.title,
      loading: tab.loading,
      error: tab.error,
      canGoBack: tab.canGoBack,
      canGoForward: tab.canGoForward,
      active: tab.active,
      driven: tab.driven,
      ready: tab.ready,
    }
  }

  #infoById(id: string): BrowserTabInfo {
    const tab = this.#tab(id)
    if (tab !== null) return this.#info(tab)
    return {
      id,
      url: '',
      title: '',
      loading: false,
      error: null,
      canGoBack: false,
      canGoForward: false,
      active: false,
      driven: false,
      ready: false,
    }
  }

  async #waitFor<T>(predicate: () => T | null, timeoutMs: number): Promise<T | null> {
    const immediate = predicate()
    if (immediate !== null) return immediate
    return await new Promise<T | null>((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      let off: (() => void) | undefined
      const finish = (value: T | null): void => {
        if (settled) return
        settled = true
        if (timer !== undefined) clearTimeout(timer)
        off?.()
        resolve(value)
      }
      off = this.#runtime.onChange(() => {
        const found = predicate()
        if (found !== null) finish(found)
      })
      timer = setTimeout(() => finish(predicate()), timeoutMs)
      const again = predicate()
      if (again !== null) finish(again)
    })
  }

  #revealTab(tabId: string): void {
    this.#runtime.select(tabId)
    this.#env.reveal()
    this.#runtime.markDriven(tabId)
  }

  async #ensureView(tabId: string): Promise<DriverView> {
    const tab = this.#tab(tabId)
    if (tab === null) invalid('找不到标签页：' + tabId)
    if (tab.url === '') invalid('标签页还没有打开网页，先用 browser_open 打开一个地址')
    this.#revealTab(tabId)
    const view = await this.#waitFor(() => this.#runtime.viewOf(tabId), VIEW_WAIT_MS)
    if (view === null) invalid('浏览器面板还没有准备好（网页视图尚未创建），请确认应用窗口可见后重试')
    return view
  }

  async #runPage(
    tabId: string,
    op: string,
    args: Record<string, unknown>,
    timeoutMs: number,
    retries = 1,
  ): Promise<PageOutcome> {
    let view: DriverView | null = null
    try {
      view = await this.#ensureView(tabId)
    } catch (error) {
      return failure(errorMessageOf(error), 'unavailable')
    }
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const outcome = await this.#attemptPage(tabId, view, op, args, timeoutMs, attempt < retries)
      if (outcome.outcome !== null) return outcome.outcome
      view = outcome.nextView
    }
    return failure('页面操作失败', null)
  }

  async #attemptPage(
    tabId: string,
    view: DriverView | null,
    op: string,
    args: Record<string, unknown>,
    timeoutMs: number,
    canRetry: boolean,
  ): Promise<{ outcome: PageOutcome | null; nextView: DriverView | null }> {
    if (view === null) return { outcome: failure('页面视图已关闭', 'closed'), nextView: null }
    const script = scriptFor(op, args)
    try {
      const evaluateTimeout = Math.min(
        Math.max(timeoutMs + EVALUATE_PAD_MS, 3000),
        BROWSER_TOOL_TIMEOUT_MAX_MS + EVALUATE_PAD_MS,
      )
      const { value } = await view.evaluate(script, { timeout: evaluateTimeout })
      return { outcome: parsePageValue(value), nextView: null }
    } catch (error) {
      const code = errorCodeOf(error)
      const message = evaluateMessage(code, error, timeoutMs)
      if (code !== 'ERR_NSH_WEBVIEW_ABORTED' || !canRetry) return { outcome: failure(message, code), nextView: null }
      return { outcome: null, nextView: await this.#retryView(tabId, timeoutMs) }
    }
  }

  async #retryView(tabId: string, timeoutMs: number): Promise<DriverView | null> {
    const tab = this.#tab(tabId)
    if (tab === null) return null
    if (tab.loading) await this.#waitLoadFinish(tabId, Math.min(timeoutMs, 10_000))
    else await this.#sleep(150)
    return this.#runtime.viewOf(tabId)
  }

  #loadSettled(tab: DriverTab, startSeq: number, startUrl: string): boolean {
    if (tab.loading) return false
    if (tab.error !== null) return true
    if (tab.loadSeq > startSeq) return true
    return startUrl !== '' && tab.url !== startUrl
  }

  #awaitLoad(tabId: string, startSeq: number, startUrl: string, timeoutMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      let off: (() => void) | undefined
      const finish = (timedOut: boolean): void => {
        if (settled) return
        settled = true
        if (timer !== undefined) clearTimeout(timer)
        off?.()
        resolve(timedOut)
      }
      const check = (): void => {
        const tab = this.#tab(tabId)
        if (tab === null) {
          finish(false)
          return
        }
        if (this.#loadSettled(tab, startSeq, startUrl)) finish(false)
      }
      off = this.#runtime.onChange((changed) => {
        if (changed === null || changed === tabId) check()
      })
      timer = setTimeout(() => finish(true), timeoutMs)
      check()
    })
  }

  async #waitLoadFinish(tabId: string, timeoutMs: number): Promise<boolean> {
    const tab = this.#tab(tabId)
    if (tab === null || !tab.loading) return false
    return await this.#awaitLoad(tabId, tab.loadSeq, tab.url, timeoutMs)
  }

  #settle(tabId: string, timeoutMs: number): Promise<boolean> {
    const startTab = this.#tab(tabId)
    if (startTab === null) return Promise.resolve(false)
    const startSeq = startTab.loadSeq
    return new Promise<boolean>((resolve) => {
      let settled = false
      let sawLoading = false
      let quietTimer: ReturnType<typeof setTimeout> | undefined
      let deadline: ReturnType<typeof setTimeout> | undefined
      let off: (() => void) | undefined
      const finish = (timedOut: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(quietTimer)
        clearTimeout(deadline)
        off?.()
        resolve(timedOut)
      }
      const clearQuiet = (): void => {
        if (quietTimer === undefined) return
        clearTimeout(quietTimer)
        quietTimer = undefined
      }
      const onQuiet = (): void => {
        quietTimer = undefined
        const tab = this.#tab(tabId)
        if (tab !== null && tab.loading) return
        finish(false)
      }
      const scheduleQuiet = (): void => {
        if (quietTimer !== undefined) clearTimeout(quietTimer)
        quietTimer = setTimeout(onQuiet, SETTLE_QUIET_MS)
      }
      const observe = (tab: DriverTab | null): void => {
        if (tab === null) {
          finish(false)
          return
        }
        if (tab.loading) {
          sawLoading = true
          clearQuiet()
          return
        }
        if (sawLoading || tab.loadSeq > startSeq) {
          finish(false)
          return
        }
        scheduleQuiet()
      }
      off = this.#runtime.onChange((changed) => {
        if (changed === null || changed === tabId) observe(this.#tab(tabId))
      })
      deadline = setTimeout(() => finish(true), Math.min(timeoutMs, SETTLE_MAX_MS))
      observe(startTab)
    })
  }

  async #list(): Promise<{ activeId: string | null; tabs: BrowserTabInfo[] }> {
    return { activeId: this.#runtime.activeId(), tabs: this.#tabs().map((tab) => this.#info(tab)) }
  }

  #openTarget(p: OpenParams): string {
    if (p.newTab) return this.#runtime.createTab()
    if (p.tabId !== null) {
      if (this.#tab(p.tabId) === null) invalid('找不到标签页：' + p.tabId)
      return p.tabId
    }
    const active = this.#active()
    return active === null ? this.#runtime.createTab() : active.id
  }

  async #open(p: OpenParams): Promise<{ tab: BrowserTabInfo; timedOut: boolean }> {
    const url = normalizeUrl(textOf(p.url))
    if (url === '') invalid('地址不能为空')
    const timeoutMs = clamp(p.timeoutMs, BROWSER_TOOL_TIMEOUT_MIN_MS, BROWSER_TOOL_TIMEOUT_MAX_MS)
    const id = this.#openTarget(p)
    this.#revealTab(id)
    const start = this.#tab(id)
    const waiting = this.#awaitLoad(id, start?.loadSeq ?? 0, start?.url ?? '', timeoutMs)
    this.#runtime.navigate(id, url)
    const timedOut = await waiting
    return { tab: this.#infoById(id), timedOut }
  }

  async #history(
    p: HistoryParams,
  ): Promise<{ ok: boolean; error: string | null; tab: BrowserTabInfo; timedOut: boolean }> {
    const tab = this.#resolve(p.tabId)
    const timeoutMs = clamp(p.timeoutMs, BROWSER_TOOL_TIMEOUT_MIN_MS, BROWSER_TOOL_TIMEOUT_MAX_MS)
    this.#revealTab(tab.id)
    if (p.action === 'stop') return this.#stopTab(tab)
    if (p.action === 'reload') return await this.#reloadTab(tab, timeoutMs)
    return await this.#moveTab(tab, p.action, timeoutMs)
  }

  #stopTab(tab: DriverTab): { ok: boolean; error: string | null; tab: BrowserTabInfo; timedOut: boolean } {
    this.#runtime.stop(tab.id)
    this.#runtime.viewOf(tab.id)?.stopLoading()
    return { ok: true, error: null, tab: this.#infoById(tab.id), timedOut: false }
  }

  async #moveTab(
    tab: DriverTab,
    action: 'back' | 'forward',
    timeoutMs: number,
  ): Promise<{ ok: boolean; error: string | null; tab: BrowserTabInfo; timedOut: boolean }> {
    const allowed = action === 'back' ? tab.canGoBack : tab.canGoForward
    if (!allowed) {
      const error = action === 'back' ? '没有可后退的历史记录' : '没有可前进的历史记录'
      return { ok: false, error, tab: this.#info(tab), timedOut: false }
    }
    const view = await this.#ensureView(tab.id)
    const waiting = this.#awaitLoad(tab.id, tab.loadSeq, tab.url, timeoutMs)
    if (action === 'back') view.goBack()
    else view.goForward()
    const timedOut = await waiting
    return { ok: true, error: null, tab: this.#infoById(tab.id), timedOut }
  }

  async #reloadTab(
    tab: DriverTab,
    timeoutMs: number,
  ): Promise<{ ok: boolean; error: string | null; tab: BrowserTabInfo; timedOut: boolean }> {
    if (tab.url === '') invalid('标签页还没有打开网页，无法刷新')
    const view = await this.#ensureView(tab.id)
    const waiting = this.#awaitLoad(tab.id, tab.loadSeq, tab.url, timeoutMs)
    this.#runtime.reload(tab.id)
    if (tab.error === null) view.reload()
    else view.load({ src: tab.url })
    const timedOut = await waiting
    return { ok: true, error: null, tab: this.#infoById(tab.id), timedOut }
  }

  #close(tabId: string): { closed: boolean } {
    if (tabId === '' || this.#tab(tabId) === null) return { closed: false }
    this.#runtime.close(tabId)
    return { closed: true }
  }

  async #snapshot(p: SnapshotParams): Promise<SnapshotResult> {
    const tab = this.#resolve(p.tabId)
    const timeoutMs = clamp(p.timeoutMs, BROWSER_TOOL_TIMEOUT_MIN_MS, BROWSER_TOOL_TIMEOUT_MAX_MS)
    const args = {
      selector: p.selector,
      includeText: p.includeText,
      includeElements: p.includeElements,
      includeHidden: p.includeHidden,
      viewportOnly: p.viewportOnly,
      maxElements: p.maxElements,
      maxTextChars: p.maxTextChars,
    }
    const outcome = await this.#runPage(tab.id, 'snapshot', args, timeoutMs)
    if (!outcome.ok) return { ok: false, error: outcome.error, snapshot: null, tab: this.#infoById(tab.id) }
    const parsed = browserSnapshotSchema.safeParse(outcome.data.snapshot)
    if (!parsed.success)
      return { ok: false, error: '页面快照数据不符合预期', snapshot: null, tab: this.#infoById(tab.id) }
    return { ok: true, error: null, snapshot: parsed.data, tab: this.#infoById(tab.id) }
  }

  #clickFailure(tabId: string, error: string | null, trusted: boolean): ClickResult {
    return { ok: false, error, detail: null, trusted, tab: this.#infoById(tabId) }
  }

  async #domClick(tabId: string, target: BrowserTarget, timeoutMs: number): Promise<ClickResult> {
    const outcome = await this.#runPage(tabId, 'domClick', { target }, timeoutMs)
    if (!outcome.ok) return this.#clickFailure(tabId, outcome.error, false)
    await this.#settle(tabId, Math.min(timeoutMs, SETTLE_MAX_MS))
    return {
      ok: true,
      error: null,
      detail: textOrNull(outcome.data.detail),
      trusted: false,
      tab: this.#infoById(tabId),
    }
  }

  async #trustedClick(tabId: string, target: BrowserTarget, timeoutMs: number): Promise<ClickResult | null> {
    if (!(await this.#input())) return null
    const prep = await this.#runPage(tabId, 'prepareClick', { target }, timeoutMs)
    if (!prep.ok) return this.#clickFailure(tabId, prep.error, true)
    const x = numberOf(prep.data.x, Number.NaN)
    const y = numberOf(prep.data.y, Number.NaN)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    const view = this.#runtime.viewOf(tabId)
    if (view?.sendInput === undefined) return null
    try {
      view.sendInput({ type: 'click', x, y })
    } catch {
      return null
    }
    await this.#sleep(40)
    await this.#settle(tabId, Math.min(timeoutMs, SETTLE_MAX_MS))
    const detail = textOrNull(prep.data.detail)
    return { ok: true, error: null, detail, trusted: true, tab: this.#infoById(tabId) }
  }

  async #click(tabIdInput: string | null, target: BrowserTarget, rawTimeout: number): Promise<ClickResult> {
    const tab = this.#resolve(tabIdInput)
    const timeoutMs = clamp(rawTimeout, BROWSER_TOOL_TIMEOUT_MIN_MS, 60_000)
    const trusted = await this.#trustedClick(tab.id, target, timeoutMs)
    if (trusted !== null) return trusted
    return await this.#domClick(tab.id, target, timeoutMs)
  }

  #typeFailure(tabId: string, error: string | null, trusted: boolean): TypeResult {
    return { ok: false, error, detail: null, value: null, submitted: false, trusted, tab: this.#infoById(tabId) }
  }

  async #sendTrustedText(tabId: string, text: string): Promise<boolean> {
    const view = this.#runtime.viewOf(tabId)
    if (view?.sendInput === undefined) return false
    try {
      if (text !== '') {
        await this.#sleep(30)
        view.sendInput({ type: 'text', text })
      }
      return true
    } catch {
      return false
    }
  }

  async #trustedType(
    tabId: string,
    target: BrowserTarget,
    text: string,
    clear: boolean,
    submit: boolean,
    timeoutMs: number,
  ): Promise<TypeResult | null> {
    if (!(await this.#input())) return null
    const prep = await this.#runPage(tabId, 'prepareType', { target, clear }, timeoutMs)
    if (!prep.ok) return this.#typeFailure(tabId, prep.error, true)
    if (!(await this.#sendTrustedText(tabId, text))) return null
    const baseline = textOf(prep.data.baseline)
    await this.#sleep(50)
    const finish = await this.#runPage(tabId, 'finishType', { target, text, clear, submit, baseline }, timeoutMs)
    if (!finish.ok) return this.#typeFailure(tabId, finish.error, true)
    if (submit) await this.#settle(tabId, Math.min(timeoutMs, SETTLE_MAX_MS))
    return {
      ok: true,
      error: null,
      detail: textOrNull(finish.data.detail),
      value: textOrNull(finish.data.value),
      submitted: finish.data.submitted === true,
      trusted: true,
      tab: this.#infoById(tabId),
    }
  }

  async #domType(
    tabId: string,
    target: BrowserTarget,
    text: string,
    clear: boolean,
    submit: boolean,
    timeoutMs: number,
  ): Promise<TypeResult> {
    const outcome = await this.#runPage(tabId, 'domType', { target, text, clear, submit }, timeoutMs)
    if (!outcome.ok) return this.#typeFailure(tabId, outcome.error, false)
    if (submit) await this.#settle(tabId, Math.min(timeoutMs, SETTLE_MAX_MS))
    return {
      ok: true,
      error: null,
      detail: textOrNull(outcome.data.detail),
      value: textOrNull(outcome.data.value),
      submitted: outcome.data.submitted === true,
      trusted: false,
      tab: this.#infoById(tabId),
    }
  }

  async #type(
    tabIdInput: string | null,
    target: BrowserTarget,
    text: string,
    clear: boolean,
    submit: boolean,
    rawTimeout: number,
  ): Promise<TypeResult> {
    const tab = this.#resolve(tabIdInput)
    const timeoutMs = clamp(rawTimeout, BROWSER_TOOL_TIMEOUT_MIN_MS, 60_000)
    const trusted = await this.#trustedType(tab.id, target, text, clear, submit, timeoutMs)
    if (trusted !== null) return trusted
    return await this.#domType(tab.id, target, text, clear, submit, timeoutMs)
  }

  async #settleFor(key: string, tabId: string, timeoutMs: number): Promise<void> {
    if (key === 'Enter' || key === 'Space') await this.#settle(tabId, Math.min(timeoutMs, SETTLE_MAX_MS))
  }

  async #trustedPress(
    tabId: string,
    key: string,
    target: BrowserTarget | null,
    timeoutMs: number,
  ): Promise<ClickResult | null> {
    if (!TRUSTED_KEYS.has(key) || !(await this.#input())) return null
    const prep = await this.#runPage(tabId, 'preparePress', { target }, timeoutMs)
    if (!prep.ok) return this.#clickFailure(tabId, prep.error, true)
    const view = this.#runtime.viewOf(tabId)
    if (view?.sendInput === undefined) return null
    try {
      view.sendInput({ type: 'key', key: key as 'Enter' | 'Tab' | 'Escape' | 'Backspace' })
    } catch {
      return null
    }
    await this.#sleep(40)
    await this.#settleFor(key, tabId, timeoutMs)
    const detail = textOrNull(prep.data.detail)
    return { ok: true, error: null, detail, trusted: true, tab: this.#infoById(tabId) }
  }

  async #domPress(tabId: string, key: string, target: BrowserTarget | null, timeoutMs: number): Promise<ClickResult> {
    const outcome = await this.#runPage(tabId, 'domPress', { key, target }, timeoutMs)
    if (!outcome.ok) return this.#clickFailure(tabId, outcome.error, false)
    await this.#settleFor(key, tabId, timeoutMs)
    return {
      ok: true,
      error: null,
      detail: textOrNull(outcome.data.detail),
      trusted: false,
      tab: this.#infoById(tabId),
    }
  }

  async #press(
    tabIdInput: string | null,
    key: string,
    target: BrowserTarget | null,
    rawTimeout: number,
  ): Promise<ClickResult> {
    if (key === '') invalid('缺少按键')
    const tab = this.#resolve(tabIdInput)
    const timeoutMs = clamp(rawTimeout, BROWSER_TOOL_TIMEOUT_MIN_MS, 60_000)
    const trusted = await this.#trustedPress(tab.id, key, target, timeoutMs)
    if (trusted !== null) return trusted
    return await this.#domPress(tab.id, key, target, timeoutMs)
  }

  #scrollInfoOf(value: unknown): BrowserScrollInfo | null {
    if (typeof value !== 'object' || value === null) return null
    const record = value as Record<string, unknown>
    return {
      x: numberOf(record.x, 0),
      y: numberOf(record.y, 0),
      width: numberOf(record.width, 0),
      height: numberOf(record.height, 0),
    }
  }

  async #scroll(
    tabIdInput: string | null,
    direction: 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom',
    amount: number | null,
    target: BrowserTarget | null,
    rawTimeout: number,
  ): Promise<ScrollResult> {
    const tab = this.#resolve(tabIdInput)
    const timeoutMs = clamp(rawTimeout, BROWSER_TOOL_TIMEOUT_MIN_MS, 60_000)
    const outcome = await this.#runPage(tab.id, 'scroll', { direction, amount, target }, timeoutMs)
    if (!outcome.ok) return { ok: false, error: outcome.error, scroll: null, tab: this.#infoById(tab.id) }
    return { ok: true, error: null, scroll: this.#scrollInfoOf(outcome.data.scroll), tab: this.#infoById(tab.id) }
  }

  async #eval(tabIdInput: string | null, code: string, rawTimeout: number): Promise<EvalResult> {
    if (code.trim() === '') invalid('code 不能为空')
    const tab = this.#resolve(tabIdInput)
    const timeoutMs = clamp(rawTimeout, BROWSER_TOOL_TIMEOUT_MIN_MS, 60_000)
    const outcome = await this.#runPage(tab.id, 'eval', { code }, timeoutMs)
    if (!outcome.ok) return { ok: false, error: outcome.error, value: null, tab: this.#infoById(tab.id) }
    return { ok: true, error: null, value: outcome.data.value ?? null, tab: this.#infoById(tab.id) }
  }
}
