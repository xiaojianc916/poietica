import type { AgentToolRegistry, HostCaller } from '@poietica/core-kernel'
import { z } from 'zod'
import {
  type BrowserElementInfo,
  type BrowserScrollInfo,
  type BrowserSnapshot,
  type BrowserTabInfo,
  type BrowserTarget,
  browserContract,
} from '../contract'
import { BROWSER_SKILL_NAME } from './skill'

const skillHint = 'Read skill://' + BROWSER_SKILL_NAME + ' first.'
const MAX_SNAPSHOT_OUTPUT = 32000
const MAX_EVAL_OUTPUT = 20000
const WAIT_POLL_MS = 150

const timeoutLoadParam = z
  .number()
  .int()
  .min(1000)
  .max(120000)
  .optional()
  .describe('Max wait for the page to finish loading, in milliseconds (default 30000).')
const timeoutActionParam = z
  .number()
  .int()
  .min(1000)
  .max(60000)
  .optional()
  .describe('Operation timeout in milliseconds (default 15000).')
const tabParam = z.string().min(1).optional().describe('Target tab id from browser_tabs. Defaults to the active tab.')
const targetFields = {
  ref: z.string().min(1).optional().describe('Element ref from the latest browser_snapshot, e.g. "@e3".'),
  selector: z.string().min(1).optional().describe('CSS selector of the element.'),
  text: z
    .string()
    .min(1)
    .optional()
    .describe('Visible text that identifies the element (exact match preferred, then substring).'),
}

interface TargetFields {
  readonly ref?: string | undefined
  readonly selector?: string | undefined
  readonly text?: string | undefined
}

function hasTarget(value: TargetFields): boolean {
  return value.ref !== undefined || value.selector !== undefined || value.text !== undefined
}

function targetOf(value: TargetFields): BrowserTarget {
  return { ref: value.ref ?? null, selector: value.selector ?? null, text: value.text ?? null }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function truncate(value: string, limit: number): string {
  if (value.length <= limit) return value
  return value.slice(0, limit) + '\n… (truncated, ' + String(value.length) + ' chars total)'
}

function pageLabel(tab: BrowserTabInfo): string {
  const title = tab.title === '' ? '(untitled)' : JSON.stringify(tab.title)
  const url = tab.url === '' ? '(blank)' : tab.url
  return title + ' — ' + url
}

function formatTab(tab: BrowserTabInfo): string {
  const flags: string[] = []
  if (tab.active) flags.push('active')
  if (tab.loading) flags.push('loading')
  if (tab.driven) flags.push('agent-driven')
  if (tab.error !== null) flags.push('error: ' + oneLine(tab.error))
  if (!tab.ready) flags.push('not rendered')
  const title = tab.title === '' ? '(untitled)' : JSON.stringify(tab.title)
  const url = tab.url === '' ? '(blank)' : tab.url
  const suffix = flags.length === 0 ? '' : ' | ' + flags.join(', ')
  return tab.id + ' | ' + title + ' | ' + url + suffix
}

function formatTabs(result: { readonly activeId: string | null; readonly tabs: readonly BrowserTabInfo[] }): string {
  if (result.tabs.length === 0) return 'No built-in browser tabs are open.'
  const header =
    'Built-in browser tabs (' + String(result.tabs.length) + ', active: ' + (result.activeId ?? 'none') + '):'
  const lines = [header, ...result.tabs.map((tab) => '- ' + formatTab(tab))]
  return lines.join('\n')
}

function showRole(el: BrowserElementInfo): boolean {
  if (el.role === null || el.role === el.tag) return false
  if (el.tag === 'a' && el.role === 'link') return false
  return !(el.tag === 'input' && ['textbox', 'checkbox', 'radio', 'button'].includes(el.role))
}

function elementHead(el: BrowserElementInfo): string {
  let head = el.ref + ' <' + el.tag
  if (el.type !== null && el.type !== '' && el.type !== 'text') head += ' type=' + el.type
  if (showRole(el)) head += ' role=' + (el.role ?? '')
  return head + '>'
}

function elementMarks(el: BrowserElementInfo): string {
  const marks: string[] = []
  if (el.checked === true) marks.push('checked')
  if (el.disabled) marks.push('disabled')
  if (!el.inViewport) marks.push('offscreen')
  return marks.length === 0 ? '' : ' [' + marks.join(', ') + ']'
}

function formatElement(el: BrowserElementInfo): string {
  const parts: string[] = [elementHead(el)]
  if (el.name !== '') parts.push(JSON.stringify(el.name))
  if (el.placeholder !== null) parts.push('placeholder=' + JSON.stringify(el.placeholder))
  if (el.value !== null && el.value !== '') parts.push('value=' + JSON.stringify(el.value))
  if (el.href !== null) parts.push('href=' + el.href)
  return parts.join(' ') + elementMarks(el)
}

function viewportSummary(snapshot: BrowserSnapshot): string {
  const vp = snapshot.viewport
  const parts = [
    'readyState=' + snapshot.readyState,
    'viewport ' + String(Math.round(vp.width)) + 'x' + String(Math.round(vp.height)),
    'scroll (' + String(Math.round(vp.scrollX)) + ', ' + String(Math.round(vp.scrollY)) + ')',
    'of ' + String(Math.round(vp.scrollWidth)) + 'x' + String(Math.round(vp.scrollHeight)),
  ]
  if (snapshot.frameCount > 0) parts.push('iframes=' + String(snapshot.frameCount))
  return parts.join(', ')
}

function snapshotMetaLines(snapshot: BrowserSnapshot): string[] {
  return [
    'Title: ' + (snapshot.title === '' ? '(untitled)' : snapshot.title),
    'URL: ' + snapshot.url,
    'Document: ' + viewportSummary(snapshot),
  ]
}

function snapshotTextLines(snapshot: BrowserSnapshot): string[] {
  if (snapshot.text === null) return []
  const lines = ['', '--- Page text ---', snapshot.text === '' ? '(empty)' : snapshot.text]
  if (snapshot.textTruncated) lines.push('… (text truncated)')
  return lines
}

function snapshotElementLines(snapshot: BrowserSnapshot): string[] {
  const suffix = snapshot.elementsTruncated ? '+' : ''
  const lines = ['', '--- Interactive elements (' + String(snapshot.elements.length) + suffix + ') ---']
  if (snapshot.elements.length === 0) {
    lines.push('(none)')
    return lines
  }
  for (const el of snapshot.elements) lines.push(formatElement(el))
  return lines
}

function formatSnapshot(snapshot: BrowserSnapshot, includeElements: boolean): string {
  const lines = [...snapshotMetaLines(snapshot), ...snapshotTextLines(snapshot)]
  if (includeElements) lines.push(...snapshotElementLines(snapshot))
  return lines.join('\n')
}

function openText(timeoutMs: number, timedOut: boolean, tab: BrowserTabInfo): string {
  const lines = [
    'Opened in tab ' + tab.id + ': ' + (tab.title === '' ? '(untitled)' : JSON.stringify(tab.title)),
    'URL: ' + (tab.url === '' ? '(blank)' : tab.url),
  ]
  if (tab.error !== null) lines.push('Load error: ' + tab.error)
  if (timedOut)
    lines.push(
      'Timed out after ' +
        String(timeoutMs) +
        ' ms; the page may still be loading. Use browser_wait or browser_snapshot to check.',
    )
  else if (tab.loading) lines.push('The page is still loading.')
  return lines.join('\n')
}

function historyLabel(action: 'back' | 'forward' | 'reload' | 'stop'): string {
  if (action === 'back') return 'Went back'
  if (action === 'forward') return 'Went forward'
  if (action === 'reload') return 'Reloaded'
  return 'Stopped loading'
}

function historyText(
  action: 'back' | 'forward' | 'reload' | 'stop',
  timedOut: boolean,
  timeoutMs: number,
  tab: BrowserTabInfo,
): string {
  const lines = [historyLabel(action) + ': ' + pageLabel(tab)]
  if (tab.error !== null) lines.push('Load error: ' + tab.error)
  if (timedOut) lines.push('Timed out after ' + String(timeoutMs) + ' ms; the page may still be loading.')
  return lines.join('\n')
}

function clickText(result: {
  readonly detail: string | null
  readonly trusted: boolean
  readonly tab: BrowserTabInfo
}): string {
  const how = result.trusted ? 'trusted input' : 'DOM event'
  const tab = result.tab
  let state = ' Now at: ' + (tab.url === '' ? '(blank)' : tab.url)
  if (tab.loading) state = ' Page is loading: ' + tab.url
  else if (tab.error !== null) state = ' Load error: ' + tab.error
  return 'Clicked ' + (result.detail ?? 'element') + ' (' + how + ').' + state
}

function typeText(result: {
  readonly detail: string | null
  readonly value: string | null
  readonly submitted: boolean
  readonly trusted: boolean
  readonly tab: BrowserTabInfo
}): string {
  const how = result.trusted ? 'trusted input' : 'DOM events'
  const tab = result.tab
  const lines = [
    'Typed into ' + (result.detail ?? 'element') + ' (' + how + ').',
    'Value: ' + (result.value === null ? '(unknown)' : JSON.stringify(result.value)),
  ]
  if (!result.submitted) {
    lines.push('Tab ' + tab.id + ': ' + (tab.url === '' ? '(blank)' : tab.url))
    return lines.join('\n')
  }
  lines.push(
    tab.loading
      ? 'Submitted; page is loading: ' + tab.url
      : 'Submitted; now at: ' + (tab.url === '' ? '(blank)' : tab.url),
  )
  return lines.join('\n')
}

function pressText(
  key: string,
  result: { readonly detail: string | null; readonly trusted: boolean; readonly tab: BrowserTabInfo },
): string {
  const how = result.trusted ? 'trusted input' : 'DOM events'
  const url = result.tab.url === '' ? '(blank)' : result.tab.url
  return 'Pressed ' + key + ' on ' + (result.detail ?? 'the focused element') + ' (' + how + '). Current page: ' + url
}

function scrollText(direction: string, targeted: boolean, scroll: BrowserScrollInfo | null): string {
  const action = targeted ? 'Scrolled the target element into view.' : 'Scrolled ' + direction + '.'
  if (scroll === null) return action
  return (
    action +
    ' Position (' +
    String(scroll.x) +
    ', ' +
    String(scroll.y) +
    ') of ' +
    String(scroll.width) +
    'x' +
    String(scroll.height) +
    '.'
  )
}

function evalText(value: unknown): string {
  let rendered: string
  try {
    rendered = JSON.stringify(value, null, 2) ?? 'null'
  } catch {
    rendered = String(value)
  }
  return truncate(rendered, MAX_EVAL_OUTPUT)
}

function waitDescription(params: WaitParams): string {
  const parts: string[] = []
  if (params.selector !== undefined) parts.push('selector ' + JSON.stringify(params.selector))
  if (params.text !== undefined) parts.push('text ' + JSON.stringify(params.text))
  if (params.urlContains !== undefined) parts.push('URL containing ' + JSON.stringify(params.urlContains))
  return parts.join(' and ')
}

function waitExpression(params: WaitParams): string | null {
  const checks: string[] = []
  if (params.selector !== undefined) checks.push('!!document.querySelector(' + JSON.stringify(params.selector) + ')')
  if (params.text !== undefined) {
    checks.push("!!document.body && (document.body.innerText || '').includes(" + JSON.stringify(params.text) + ')')
  }
  if (checks.length === 0) return null
  return '(() => { try { return { ok: ' + checks.join(' && ') + ' } } catch (error) { return { ok: false } } })()'
}

function pageFlagOf(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  return (value as { readonly ok?: unknown }).ok === true
}

interface WaitProbe {
  readonly matched: boolean
  readonly tab: BrowserTabInfo | null
}

async function waitProbe(
  host: HostCaller,
  targetId: string,
  params: WaitParams,
  expression: string | null,
): Promise<WaitProbe> {
  const listed = await host.call(browserContract, 'browser.host.list', {})
  const tab = listed.tabs.find((candidate) => candidate.id === targetId) ?? null
  if (tab === null) return { matched: false, tab: null }
  if (params.urlContains !== undefined && !tab.url.includes(params.urlContains)) return { matched: false, tab }
  if (expression === null) return { matched: true, tab }
  if (tab.loading) return { matched: false, tab }
  const evaluated = await host.call(browserContract, 'browser.host.eval', {
    tabId: targetId,
    code: expression,
    timeoutMs: 5000,
  })
  return { matched: evaluated.ok && pageFlagOf(evaluated.value), tab }
}

async function waitForMatch(
  host: HostCaller,
  targetId: string,
  params: WaitParams,
  expression: string | null,
  timeoutMs: number,
): Promise<WaitProbe> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const probe = await waitProbe(host, targetId, params, expression)
    if (probe.matched || probe.tab === null) return probe
    const remaining = deadline - Date.now()
    if (remaining <= 0) return probe
    await delay(Math.min(WAIT_POLL_MS, remaining))
  }
}

function waitMatchedText(params: WaitParams, targetId: string, tab: BrowserTabInfo): string {
  return 'Matched: ' + waitDescription(params) + '.\nTab ' + targetId + ': ' + pageLabel(tab)
}

function waitTimeoutText(params: WaitParams, timeoutMs: number, tab: BrowserTabInfo): string {
  return (
    'Timed out after ' +
    String(timeoutMs) +
    ' ms waiting for ' +
    waitDescription(params) +
    '. Current page: ' +
    pageLabel(tab)
  )
}

const tabsParams = z.object({})
const openParams = z
  .object({
    url: z
      .string()
      .min(1)
      .describe(
        'Address to open: a full URL, or a host name (no scheme defaults to https; localhost and IP addresses to http).',
      ),
    newTab: z.boolean().optional().describe('Open in a new tab instead of the active tab.'),
    tabId: z
      .string()
      .min(1)
      .optional()
      .describe('Open in this existing tab (from browser_tabs) instead of the active tab.'),
    timeoutMs: timeoutLoadParam,
  })
  .refine((value) => !(value.newTab === true && value.tabId !== undefined), {
    message: 'newTab and tabId cannot be combined',
    path: ['tabId'],
  })
const navigateParams = z.object({
  action: z
    .enum(['back', 'forward', 'reload', 'stop'])
    .describe('History action: back, forward, reload, or stop loading.'),
  tabId: tabParam,
  timeoutMs: timeoutLoadParam,
})
const closeParams = z.object({ tabId: z.string().min(1).describe('Tab id to close (from browser_tabs).') })
const snapshotParams = z.object({
  tabId: tabParam,
  mode: z
    .enum(['full', 'text', 'interactive'])
    .optional()
    .describe(
      '"full" (default): visible text plus interactive elements; "text": visible text only; "interactive": interactive elements only.',
    ),
  selector: z.string().min(1).optional().describe('Limit the snapshot to the subtree of this CSS selector.'),
  maxElements: z
    .number()
    .int()
    .min(1)
    .max(400)
    .optional()
    .describe('Maximum interactive elements to list (default 120).'),
  maxTextChars: z
    .number()
    .int()
    .min(200)
    .max(60000)
    .optional()
    .describe('Maximum characters of page text (default 8000).'),
  includeHidden: z.boolean().optional().describe('Include hidden interactive elements (default false).'),
  viewportOnly: z.boolean().optional().describe('Only list elements currently inside the viewport (default false).'),
  timeoutMs: timeoutActionParam,
})
const clickParams = z
  .object({ ...targetFields, tabId: tabParam, timeoutMs: timeoutActionParam })
  .refine(hasTarget, { message: 'Provide one of ref, selector or text', path: ['ref'] })
const typeParams = z
  .object({
    ...targetFields,
    text: z.string().describe('Text to enter into the field. Empty string clears the field when clear is true.'),
    clear: z
      .boolean()
      .optional()
      .describe('Clear the field before typing (default true). Set false to append at the end.'),
    submit: z
      .boolean()
      .optional()
      .describe(
        'Submit after typing: click the form submit button / requestSubmit, or press Enter when there is no form.',
      ),
    tabId: tabParam,
    timeoutMs: timeoutActionParam,
  })
  .refine(hasTarget, { message: 'Provide one of ref, selector or text', path: ['ref'] })
const pressParams = z.object({
  key: z
    .enum([
      'Enter',
      'Escape',
      'Tab',
      'Backspace',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'PageUp',
      'PageDown',
      'Home',
      'End',
      'Space',
    ])
    .describe('Key to press.'),
  ...targetFields,
  tabId: tabParam,
  timeoutMs: timeoutActionParam,
})
const scrollParams = z.object({
  direction: z.enum(['up', 'down', 'left', 'right', 'top', 'bottom']).describe('Scroll direction.'),
  amount: z
    .number()
    .int()
    .min(1)
    .max(100000)
    .optional()
    .describe('Pixels to scroll (default about 80% of the viewport height).'),
  ...targetFields,
  tabId: tabParam,
  timeoutMs: timeoutActionParam,
})
const evalParams = z.object({
  code: z
    .string()
    .min(1)
    .describe(
      'JavaScript to run in the page: an expression, or statements with await. The result must be JSON-serializable; DOM nodes are summarized.',
    ),
  tabId: tabParam,
  timeoutMs: z
    .number()
    .int()
    .min(1000)
    .max(60000)
    .optional()
    .describe('Script timeout in milliseconds (default 15000).'),
})
const waitParams = z
  .object({
    tabId: tabParam,
    selector: z.string().min(1).optional().describe('Wait until a CSS selector matches an element in the page.'),
    text: z.string().min(1).optional().describe('Wait until the visible page text contains this text.'),
    urlContains: z.string().min(1).optional().describe('Wait until the tab URL contains this substring.'),
    timeoutMs: z.number().int().min(100).max(60000).optional().describe('Maximum wait in milliseconds (default 5000).'),
  })
  .refine((value) => value.selector !== undefined || value.text !== undefined || value.urlContains !== undefined, {
    message: 'Provide at least one of selector, text or urlContains',
    path: ['selector'],
  })

type OpenParams = z.output<typeof openParams>
type NavigateParams = z.output<typeof navigateParams>
type CloseParams = z.output<typeof closeParams>
type SnapshotParams = z.output<typeof snapshotParams>
type ClickParams = z.output<typeof clickParams>
type TypeParams = z.output<typeof typeParams>
type PressParams = z.output<typeof pressParams>
type ScrollParams = z.output<typeof scrollParams>
type EvalParams = z.output<typeof evalParams>
type WaitParams = z.output<typeof waitParams>

export function registerBrowserTools(d: { readonly tools: AgentToolRegistry; readonly host: HostCaller }): void {
  const { tools, host } = d

  tools.register({
    name: 'browser_tabs',
    label: '内置浏览器标签页',
    description:
      'List the tabs of the built-in browser panel in Poietica (not the external Chromium driven by the browser eval API): tab ids, titles, URLs, the active tab, loading state and whether the agent is driving it. ' +
      skillHint,
    parameters: tabsParams,
    approval: 'read',
    async execute() {
      const result = await host.call(browserContract, 'browser.host.list', {})
      return { text: formatTabs(result), details: { activeId: result.activeId, tabs: result.tabs } }
    },
  })

  tools.register({
    name: 'browser_open',
    label: '打开内置浏览器页面',
    description:
      'Open a URL in the built-in browser panel; the user watches it in the app. Reuses the active tab by default, or opens a new tab (newTab: true) / targets an existing tab (tabId). Waits for the page to finish loading. ' +
      skillHint,
    parameters: openParams,
    approval: 'write',
    async execute(params: OpenParams) {
      const timeoutMs = params.timeoutMs ?? 30000
      const result = await host.call(browserContract, 'browser.host.open', {
        tabId: params.tabId ?? null,
        url: params.url,
        newTab: params.newTab === true,
        timeoutMs,
      })
      const tab = result.tab
      return {
        text: openText(timeoutMs, result.timedOut, tab),
        details: { tabId: tab.id, url: tab.url, title: tab.title, timedOut: result.timedOut, error: tab.error },
        ...(tab.error !== null ? { isError: true } : {}),
      }
    },
  })

  tools.register({
    name: 'browser_navigate',
    label: '内置浏览器历史导航',
    description:
      'Go back, go forward, reload or stop the built-in browser tab. Back, forward and reload wait for the page to finish loading. ' +
      skillHint,
    parameters: navigateParams,
    approval: 'write',
    async execute(params: NavigateParams) {
      const timeoutMs = params.timeoutMs ?? 30000
      const result = await host.call(browserContract, 'browser.host.history', {
        tabId: params.tabId ?? null,
        action: params.action,
        timeoutMs,
      })
      if (!result.ok) {
        return {
          text: result.error ?? 'Navigation failed.',
          isError: true,
          details: { tabId: result.tab.id, url: result.tab.url },
        }
      }
      return {
        text: historyText(params.action, result.timedOut, timeoutMs, result.tab),
        details: { tabId: result.tab.id, url: result.tab.url, title: result.tab.title, timedOut: result.timedOut },
      }
    },
  })

  tools.register({
    name: 'browser_close_tab',
    label: '关闭内置浏览器标签页',
    description:
      'Close one tab of the built-in browser by tab id. Only close tabs you opened or are sure the user no longer needs. ' +
      skillHint,
    parameters: closeParams,
    approval: 'write',
    async execute(params: CloseParams) {
      const result = await host.call(browserContract, 'browser.host.close', { tabId: params.tabId })
      return {
        text: result.closed ? 'Closed tab ' + params.tabId + '.' : 'Tab ' + params.tabId + ' was not open.',
        ...(result.closed ? {} : { isError: true }),
        details: { tabId: params.tabId, closed: result.closed },
      }
    },
  })

  tools.register({
    name: 'browser_snapshot',
    label: '读取内置浏览器页面',
    description:
      'Read the current page of the built-in browser: title, URL, viewport, visible text and interactive elements with refs (@e1, @e2, …) that browser_click / browser_type / browser_press accept. Call it before acting and again after actions that change the page. ' +
      skillHint,
    parameters: snapshotParams,
    approval: 'read',
    async execute(params: SnapshotParams) {
      const mode = params.mode ?? 'full'
      const result = await host.call(browserContract, 'browser.host.snapshot', {
        tabId: params.tabId ?? null,
        selector: params.selector ?? null,
        includeText: mode !== 'interactive',
        includeElements: mode !== 'text',
        includeHidden: params.includeHidden === true,
        viewportOnly: params.viewportOnly === true,
        maxElements: params.maxElements ?? 120,
        maxTextChars: params.maxTextChars ?? 8000,
        timeoutMs: params.timeoutMs ?? 15000,
      })
      if (!result.ok || result.snapshot === null) {
        return {
          text: result.error ?? 'Could not read the page.',
          isError: true,
          details: { tabId: result.tab.id, url: result.tab.url },
        }
      }
      const snapshot = result.snapshot
      return {
        text: truncate(formatSnapshot(snapshot, mode !== 'text'), MAX_SNAPSHOT_OUTPUT),
        details: { tabId: result.tab.id, url: snapshot.url, title: snapshot.title, elements: snapshot.elements.length },
      }
    },
  })

  tools.register({
    name: 'browser_click',
    label: '点击内置浏览器元素',
    description:
      'Click an element in the built-in browser page. Identify it by ref from the latest browser_snapshot, a CSS selector, or its visible text. Uses trusted input when available, otherwise DOM events. Waits briefly for any navigation the click starts. ' +
      skillHint,
    parameters: clickParams,
    approval: 'write',
    async execute(params: ClickParams) {
      const result = await host.call(browserContract, 'browser.host.click', {
        tabId: params.tabId ?? null,
        target: targetOf(params),
        timeoutMs: params.timeoutMs ?? 15000,
      })
      if (!result.ok) {
        return {
          text: 'Click failed: ' + (result.error ?? 'unknown error'),
          isError: true,
          details: { tabId: result.tab.id, url: result.tab.url },
        }
      }
      return {
        text: clickText(result),
        details: { tabId: result.tab.id, url: result.tab.url, trusted: result.trusted },
      }
    },
  })

  tools.register({
    name: 'browser_type',
    label: '向内嵌浏览器输入文本',
    description:
      'Type text into an input, textarea or contenteditable element in the built-in browser page. Identify the element by ref from the latest browser_snapshot, a CSS selector, or its visible text. Clears existing content by default; submit: true submits the form or presses Enter. Uses trusted input when available, otherwise DOM events. ' +
      skillHint,
    parameters: typeParams,
    approval: 'write',
    async execute(params: TypeParams) {
      const result = await host.call(browserContract, 'browser.host.type', {
        tabId: params.tabId ?? null,
        target: targetOf(params),
        text: params.text,
        clear: params.clear !== false,
        submit: params.submit === true,
        timeoutMs: params.timeoutMs ?? 15000,
      })
      if (!result.ok) {
        return {
          text: 'Typing failed: ' + (result.error ?? 'unknown error'),
          isError: true,
          details: { tabId: result.tab.id, url: result.tab.url },
        }
      }
      return {
        text: typeText(result),
        details: { tabId: result.tab.id, url: result.tab.url, submitted: result.submitted, trusted: result.trusted },
      }
    },
  })

  tools.register({
    name: 'browser_press',
    label: '向内嵌浏览器发送按键',
    description:
      'Press a key in the built-in browser page, on the focused element or on an element given by ref / selector / text. Enter, Tab, Escape and Backspace use trusted input when available. ' +
      skillHint,
    parameters: pressParams,
    approval: 'write',
    async execute(params: PressParams) {
      const targeted = hasTarget(params)
      const result = await host.call(browserContract, 'browser.host.press', {
        tabId: params.tabId ?? null,
        key: params.key,
        target: targeted ? targetOf(params) : null,
        timeoutMs: params.timeoutMs ?? 15000,
      })
      if (!result.ok) {
        return {
          text: 'Key press failed: ' + (result.error ?? 'unknown error'),
          isError: true,
          details: { tabId: result.tab.id, url: result.tab.url },
        }
      }
      return {
        text: pressText(params.key, result),
        details: { tabId: result.tab.id, url: result.tab.url, trusted: result.trusted },
      }
    },
  })

  tools.register({
    name: 'browser_scroll',
    label: '滚动内置浏览器页面',
    description:
      'Scroll the built-in browser page up, down, left, right, to the top or to the bottom; or scroll a target element into view when ref / selector / text is given. Returns the new scroll position. ' +
      skillHint,
    parameters: scrollParams,
    approval: 'read',
    async execute(params: ScrollParams) {
      const targeted = hasTarget(params)
      const result = await host.call(browserContract, 'browser.host.scroll', {
        tabId: params.tabId ?? null,
        direction: params.direction,
        amount: params.amount ?? null,
        target: targeted ? targetOf(params) : null,
        timeoutMs: params.timeoutMs ?? 15000,
      })
      if (!result.ok) {
        return {
          text: 'Scroll failed: ' + (result.error ?? 'unknown error'),
          isError: true,
          details: { tabId: result.tab.id, url: result.tab.url },
        }
      }
      return {
        text: scrollText(params.direction, targeted, result.scroll),
        details: { tabId: result.tab.id, url: result.tab.url, scroll: result.scroll },
      }
    },
  })

  tools.register({
    name: 'browser_eval',
    label: '在内置浏览器执行脚本',
    description:
      'Execute JavaScript in the current page of the built-in browser and return its JSON value. Code may be an expression or statements (await works). DOM nodes are summarized; results are truncated. Use for complex pages, special widgets or data extraction when browser_snapshot is not enough. ' +
      skillHint,
    parameters: evalParams,
    approval: 'write',
    async execute(params: EvalParams) {
      const result = await host.call(browserContract, 'browser.host.eval', {
        tabId: params.tabId ?? null,
        code: params.code,
        timeoutMs: params.timeoutMs ?? 15000,
      })
      if (!result.ok) {
        return {
          text: 'Evaluation failed: ' + (result.error ?? 'unknown error'),
          isError: true,
          details: { tabId: result.tab.id, url: result.tab.url },
        }
      }
      return { text: evalText(result.value), details: { tabId: result.tab.id, url: result.tab.url } }
    },
  })

  tools.register({
    name: 'browser_wait',
    label: '等待内置浏览器页面条件',
    description:
      'Wait until the built-in browser page satisfies the given conditions: a CSS selector matches, the visible text contains a string, and/or the tab URL contains a substring. Polls until all given conditions hold or the timeout expires. ' +
      skillHint,
    parameters: waitParams,
    approval: 'read',
    async execute(params: WaitParams) {
      const timeoutMs = params.timeoutMs ?? 5000
      const initial = await host.call(browserContract, 'browser.host.list', {})
      const targetId = params.tabId ?? initial.activeId
      if (targetId === null || !initial.tabs.some((tab) => tab.id === targetId)) {
        return { text: 'No built-in browser tab is open. Use browser_open first.', isError: true }
      }
      const probe = await waitForMatch(host, targetId, params, waitExpression(params), timeoutMs)
      if (probe.tab === null) return { text: 'Tab ' + targetId + ' was closed while waiting.', isError: true }
      if (!probe.matched) {
        return {
          text: waitTimeoutText(params, timeoutMs, probe.tab),
          isError: true,
          details: { tabId: targetId, url: probe.tab.url },
        }
      }
      return { text: waitMatchedText(params, targetId, probe.tab), details: { tabId: targetId, url: probe.tab.url } }
    },
  })
}
