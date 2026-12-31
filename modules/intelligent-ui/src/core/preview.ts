import { AppError, SystemErrorCode } from '@poietica/foundation'
import {
  INTELLIGENT_UI_HEIGHT_MAX,
  INTELLIGENT_UI_PREVIEW_MAX_CAPTURE_HEIGHT,
  INTELLIGENT_UI_PREVIEW_MAX_WIDTH,
  INTELLIGENT_UI_PREVIEW_MIN_HEIGHT,
  INTELLIGENT_UI_PREVIEW_MIN_WIDTH,
  INTELLIGENT_UI_PREVIEW_TIMEOUT_MS,
  INTELLIGENT_UI_PREVIEW_WIDTH,
  INTELLIGENT_UI_WIDE_WIDTH,
  intelligentUiLibraryUrls,
} from '../contract'
import { shellJs, shellPageHtml } from '../contract/shell'
import { vendorText } from '../contract/vendor.generated'
import { librariesUsedBy } from '../contract/vendor-utils'

export type PreviewLevel = 'log' | 'info' | 'warning' | 'error'

export interface PreviewConsoleMessage {
  readonly level: PreviewLevel
  readonly text: string
}

export interface PreviewLook {
  readonly css: string
  readonly theme: 'light' | 'dark'
}

export interface ViewPreviewInput {
  readonly html: string
  readonly bare: boolean
  readonly wide: boolean
  readonly width?: number
  readonly look: PreviewLook
}

export interface ViewPreview {
  readonly width: number
  readonly contentHeight: number
  readonly capturedHeight: number
  readonly consoleMessages: readonly PreviewConsoleMessage[]
  readonly pngBase64: string
}

const MAX_CONSOLE_MESSAGES = 20
const MAX_CONSOLE_TEXT = 500
const INITIAL_VIEWPORT_HEIGHT = 800
const SETTLE_LIMIT_MS = 8_000
const SETTLE_DELAY_MS = 100
const PREVIEW_IDLE_CLOSE_MS = 30_000
const PREVIEW_PAGE_URL = `data:text/html;base64,${new TextEncoder().encode(shellPageHtml()).toBase64()}`

interface PreviewBrowser {
  readonly view: Bun.WebView
  width: number
  height: number
}

let previewBrowser: PreviewBrowser | null = null
let previewConsole: PreviewConsoleMessage[] | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null

function clipText(text: string): string {
  return text.length <= MAX_CONSOLE_TEXT ? text : `${text.slice(0, MAX_CONSOLE_TEXT)}…`
}

function consoleText(args: readonly unknown[]): string {
  return clipText(args.map(consoleArgText).join(' '))
}

function consoleArgText(arg: unknown): string {
  if (typeof arg === 'string') return arg
  if (arg === null || arg === undefined) return String(arg)
  if (typeof arg === 'number' || typeof arg === 'boolean' || typeof arg === 'bigint') return String(arg)
  if (typeof arg === 'object') {
    const bag = arg as Record<string, unknown>
    if ('value' in bag) return String(bag.value)
    if (typeof bag.description === 'string') return bag.description
    try {
      return JSON.stringify(arg)
    } catch {
      return String(arg)
    }
  }
  return String(arg)
}

function previewLevel(type: string): PreviewLevel {
  if (type === 'warn' || type === 'warning') return 'warning'
  if (type === 'error') return 'error'
  if (type === 'info') return 'info'
  return 'log'
}

export function previewWidthOf(wide: boolean, width: number | undefined): number {
  const fallback = wide ? INTELLIGENT_UI_WIDE_WIDTH : INTELLIGENT_UI_PREVIEW_WIDTH
  const wanted = width ?? fallback
  return Math.min(INTELLIGENT_UI_PREVIEW_MAX_WIDTH, Math.max(INTELLIGENT_UI_PREVIEW_MIN_WIDTH, Math.round(wanted)))
}

function previewVendors(html: string): Record<string, string> {
  const vendors: Record<string, string> = {}
  for (const library of librariesUsedBy(html, intelligentUiLibraryUrls)) {
    const text = vendorText(library.asset)
    if (text !== null) vendors[library.asset] = text
  }
  return vendors
}

function previewScript(message: unknown): string {
  return `(() => {
    const state = { errors: [], heights: [] };
    const original = window.postMessage.bind(window);
    window.postMessage = (body, ...rest) => {
      if (typeof body === 'string') {
        try {
          const data = JSON.parse(body);
          if (data && typeof data.token === 'string' && data.message) {
            if (data.message.type === 'error') state.errors.push(String(data.message.message || ''));
            if (data.message.type === 'height' && typeof data.message.height === 'number') state.heights.push(data.message.height);
          }
        } catch {}
      }
      return original(body, ...rest);
    };
    window.__poieticaPreview = state;
    original({ __poieticaHost: true, message: ${JSON.stringify(message)} }, '*');
    return true;
  })()`
}

const SETTLE_SCRIPT = `(async () => {
  const started = Date.now();
  while (Date.now() - started < ${String(SETTLE_LIMIT_MS)}) {
    if (window.poietica && document.readyState === 'complete' && document.body) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  if (document.fonts && document.fonts.ready) {
    try { await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 1000))]); } catch {}
  }
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, ${String(SETTLE_DELAY_MS)}))));
  return true;
})()`

const READ_SCRIPT = `(() => {
  const root = document.documentElement;
  const body = document.body;
  const measured = Math.ceil(Math.max(root ? root.getBoundingClientRect().height : 0, body ? body.getBoundingClientRect().bottom + window.scrollY : 0));
  const state = window.__poieticaPreview || { errors: [], heights: [] };
  return { measured, errors: state.errors, heights: state.heights };
})()`

export function previewSummary(result: Omit<ViewPreview, 'pngBase64'>): string {
  const lines = [
    `Preview rendered at ${String(result.width)}×${String(result.contentHeight)} px.`,
    result.capturedHeight < result.contentHeight
      ? `The screenshot shows the top ${String(result.capturedHeight)} px.`
      : 'The screenshot shows the whole view.',
    'The user does not see this preview. Inspect the screenshot, fix layout or console errors, then show the final view with intelligent_ui.',
  ]
  if (result.consoleMessages.length === 0) {
    lines.push('Console: clean.')
  } else {
    lines.push(`Console (${String(result.consoleMessages.length)}):`)
    for (const message of result.consoleMessages) {
      lines.push(`- [${message.level}] ${message.text}`)
    }
  }
  return lines.join('\n')
}

function createPreviewBrowser(width: number): PreviewBrowser {
  const view = new Bun.WebView({
    width,
    height: INITIAL_VIEWPORT_HEIGHT,
    console: (type, ...args) => {
      const messages = previewConsole
      if (messages === null || messages.length >= MAX_CONSOLE_MESSAGES) return
      const text = consoleText(args)
      if (text === '') return
      messages.push({ level: previewLevel(type), text })
    },
  })
  return { view, width, height: INITIAL_VIEWPORT_HEIGHT }
}

function clearIdleClose(): void {
  if (idleTimer === null) return
  clearTimeout(idleTimer)
  idleTimer = null
}

function closePreviewBrowser(): void {
  clearIdleClose()
  const current = previewBrowser
  previewBrowser = null
  if (current === null) return
  try {
    current.view.close()
  } catch {
    // 视图可能已在超时分支关闭
  }
}

function scheduleIdleClose(): void {
  clearIdleClose()
  const timer = setTimeout(() => {
    idleTimer = null
    closePreviewBrowser()
  }, PREVIEW_IDLE_CLOSE_MS) as ReturnType<typeof setTimeout> & { unref?: () => void }
  timer.unref?.()
  idleTimer = timer
}

async function browserFor(width: number): Promise<PreviewBrowser> {
  const current = previewBrowser
  if (current === null) {
    const created = createPreviewBrowser(width)
    previewBrowser = created
    return created
  }
  if (current.width !== width || current.height !== INITIAL_VIEWPORT_HEIGHT) {
    await current.view.resize(width, INITIAL_VIEWPORT_HEIGHT)
    current.width = width
    current.height = INITIAL_VIEWPORT_HEIGHT
  }
  return current
}

async function render(
  input: ViewPreviewInput,
  width: number,
  consoleMessages: PreviewConsoleMessage[],
): Promise<ViewPreview> {
  const browser = await browserFor(width)
  const { view } = browser
  const token = crypto.randomUUID()
  const message = {
    type: 'poietica:render',
    html: input.html,
    css: input.look.css,
    theme: input.look.theme,
    bare: input.bare,
    wide: input.wide,
    state: { model: null, view: null, tweaks: null },
    vendors: previewVendors(input.html),
  }
  previewConsole = consoleMessages
  await view.navigate(PREVIEW_PAGE_URL)
  await view.evaluate(`(0, eval)(${JSON.stringify(shellJs(token))})`)
  await view.evaluate(previewScript(message))
  await view.evaluate(SETTLE_SCRIPT)
  const info = await view.evaluate<{
    measured: number
    errors: string[]
    heights: number[]
  }>(READ_SCRIPT)
  const lastHeight = [...info.heights].reverse().find((value) => Number.isFinite(value) && value > 0)
  const rawHeight = info.measured > 0 ? info.measured : (lastHeight ?? 1)
  const contentHeight = Math.min(INTELLIGENT_UI_HEIGHT_MAX, Math.max(1, Math.ceil(rawHeight)))
  const capturedHeight = Math.min(
    INTELLIGENT_UI_PREVIEW_MAX_CAPTURE_HEIGHT,
    Math.max(INTELLIGENT_UI_PREVIEW_MIN_HEIGHT, contentHeight),
  )
  for (const error of info.errors) {
    const text = clipText(error)
    if (text !== '' && !consoleMessages.some((entry) => entry.level === 'error' && entry.text === text)) {
      if (consoleMessages.length < MAX_CONSOLE_MESSAGES) consoleMessages.push({ level: 'error', text })
    }
  }
  await view.resize(width, capturedHeight)
  browser.height = capturedHeight
  const pngBase64 = await view.screenshot({ format: 'png', encoding: 'base64' })
  return {
    width,
    contentHeight,
    capturedHeight,
    consoleMessages,
    pngBase64,
  }
}

async function renderViewPreviewOnce(input: ViewPreviewInput): Promise<ViewPreview> {
  const width = previewWidthOf(input.wide, input.width)
  const consoleMessages: PreviewConsoleMessage[] = []
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true
      reject(new AppError(SystemErrorCode.internal, 'preview timeout'))
    }, INTELLIGENT_UI_PREVIEW_TIMEOUT_MS)
  })
  clearIdleClose()
  try {
    const result = await Promise.race([render(input, width, consoleMessages), timeout])
    scheduleIdleClose()
    return result
  } catch (error) {
    closePreviewBrowser()
    if (expired) {
      throw new AppError(
        SystemErrorCode.internal,
        `预检渲染超时（${String(INTELLIGENT_UI_PREVIEW_TIMEOUT_MS / 1000)} 秒），页面可能加载了缓慢资源或出现死循环。`,
      )
    }
    const message = Error.isError(error) ? error.message : String(error)
    if (/chrome|chromium|edge|brave|browser|executable|spawn/i.test(message)) {
      throw new AppError(
        SystemErrorCode.internal,
        `预检需要本机可用的 Chrome、Edge 或 Chromium：${message}。可以直接用 intelligent_ui 展示，但少了这一次检查。`,
      )
    }
    throw new AppError(SystemErrorCode.internal, `预检渲染失败：${message}`)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    previewConsole = null
  }
}

let previewQueue: Promise<unknown> = Promise.resolve()

export function renderViewPreview(input: ViewPreviewInput): Promise<ViewPreview> {
  const run = previewQueue.then(
    () => renderViewPreviewOnce(input),
    () => renderViewPreviewOnce(input),
  )
  previewQueue = run.catch(() => undefined)
  return run
}
