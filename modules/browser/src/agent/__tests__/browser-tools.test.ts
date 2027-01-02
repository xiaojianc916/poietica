import { afterEach, describe, expect, test } from 'bun:test'
import { type CoreHarness, createCoreHarness } from '@poietica/core-kernel/testing'
import { createFakeEngine } from '@poietica/testing/runtime'
import browserModule from '../../core/index'
import { createHarness, place, type TestHarness } from './harness'

interface ToolResult {
  readonly text: string
  readonly isError?: boolean
  readonly details?: unknown
}

interface Fixture {
  readonly harness: TestHarness
  readonly core: CoreHarness
  readonly run: (name: string, args: unknown) => Promise<ToolResult>
}

const ctx = { cwd: 'C:/work', sessionKey: 'thread-1', signal: new AbortController().signal } as never
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop()
    if (cleanup !== undefined) await cleanup()
  }
})

async function setup(options: { readonly trusted?: boolean; readonly muted?: boolean } = {}): Promise<Fixture> {
  const harness = createHarness(options)
  const engine = createFakeEngine()
  const core = await createCoreHarness({ modules: [browserModule], engine, hostHandlers: harness.hostHandlers })
  cleanups.push(async () => {
    await core.dispose()
  })
  const run = async (name: string, args: unknown): Promise<ToolResult> => {
    const spec = engine.toolSpecs().get(name)
    if (spec === undefined) throw new Error('tool not registered: ' + name)
    return (await spec.execute(args as never, ctx)) as ToolResult
  }
  return { harness, core, run }
}

function el(id: string): HTMLElement {
  const found = document.getElementById(id)
  if (found === null) throw new Error('missing element: ' + id)
  return found
}

describe('内置浏览器 agent 工具', () => {
  test('T1 打开页面、列标签、读快照、按引用与文本点击、输入、执行脚本与滚动', async () => {
    const f = await setup()
    f.harness.runtime.fixtures.set('https://example.test/', {
      title: 'Example',
      body: [
        '<h1>Example Domain</h1>',
        '<p>Hello from the built-in browser.</p>',
        '<button id="go">Sign in</button>',
        '<input id="email" name="email" placeholder="Email" />',
        '<a id="more" href="https://example.test/more">More information</a>',
        '<button id="hidden" style="display:none">Hidden</button>',
      ].join(''),
    })
    const opened = await f.run('browser_open', { url: 'https://example.test/', timeoutMs: 3000 })
    expect(opened.isError).toBeUndefined()
    expect(opened.text).toContain('Opened in tab tab-1')
    expect(opened.text).toContain('"Example"')
    expect(f.harness.runtime.reveals.count).toBeGreaterThan(0)
    expect(f.harness.runtime.tabOf('tab-1')?.driven).toBe(true)

    const tabs = await f.run('browser_tabs', {})
    expect(tabs.text).toContain('tab-1 | "Example" | https://example.test/')
    expect(tabs.text).toContain('active')
    expect(tabs.text).toContain('agent-driven')

    place(el('go'), 20, 40, 100, 30)
    place(el('more'), 20, 120, 160, 24)
    place(el('email'), 20, 80, 200, 26)
    place(el('hidden'), 20, 160, 100, 24)

    const snapshot = await f.run('browser_snapshot', {})
    expect(snapshot.text).toContain('Title: Example')
    expect(snapshot.text).toContain('Example Domain')
    expect(snapshot.text).toContain('Hello from the built-in browser.')
    expect(snapshot.text).toContain('@e1 <button> "Sign in"')
    expect(snapshot.text).toContain('@e2 <input> "Email" placeholder="Email"')
    expect(snapshot.text).toContain('@e3 <a> "More information" href=https://example.test/more')
    expect(snapshot.text).not.toContain('Hidden')

    let clicks = 0
    el('go').addEventListener('click', () => {
      clicks += 1
    })
    el('more').addEventListener('click', (event) => {
      event.preventDefault()
    })

    const clicked = await f.run('browser_click', { ref: '@e1' })
    expect(clicked.isError).toBeUndefined()
    expect(clicks).toBe(1)
    expect(clicked.text).toContain('Clicked <button> "Sign in" (DOM event)')

    const byText = await f.run('browser_click', { text: 'Sign in' })
    expect(byText.isError).toBeUndefined()
    expect(clicks).toBe(2)

    const typed = await f.run('browser_type', { ref: '@e2', text: 'a@b.test' })
    expect(typed.isError).toBeUndefined()
    expect((el('email') as HTMLInputElement).value).toBe('a@b.test')
    expect(typed.text).toContain('Value: "a@b.test"')

    const evaluated = await f.run('browser_eval', { code: 'document.querySelector("h1").textContent' })
    expect(evaluated.text).toBe('"Example Domain"')

    const scrolled = await f.run('browser_scroll', { direction: 'down', amount: 300 })
    expect(scrolled.text).toBe('Scrolled down. Position (0, 300) of 1200x2000.')
    const backToTop = await f.run('browser_scroll', { direction: 'top' })
    expect(backToTop.text).toBe('Scrolled top. Position (0, 0) of 1200x2000.')
  })

  test('T2 可信输入启用时走 sendInput；输入没有生效时 finishType 退回 DOM 填写', async () => {
    const f = await setup({ trusted: true })
    f.harness.runtime.fixtures.set('https://app.test/', {
      title: 'App',
      body: [
        '<form id="search-form">',
        '<input id="q" name="q" placeholder="Search" />',
        '<button id="search" type="submit">Search</button>',
        '</form>',
        '<p id="status">idle</p>',
        '<button id="count">Count</button>',
      ].join(''),
    })
    await f.run('browser_open', { url: 'https://app.test/', timeoutMs: 3000 })
    const page = f.harness.runtime.pageOf('tab-1')
    if (page === null) throw new Error('missing page')
    place(el('q'), 10, 20, 200, 28)
    place(el('search'), 220, 20, 80, 28)
    place(el('count'), 10, 80, 80, 28)
    let submitted = 0
    const form = el('search-form') as HTMLFormElement
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      submitted += 1
      el('status').textContent = 'submitted:' + (el('q') as HTMLInputElement).value
    })
    let clicked = 0
    el('count').addEventListener('click', () => {
      clicked += 1
    })

    const snapshot = await f.run('browser_snapshot', { mode: 'interactive' })
    expect(snapshot.text).toContain('@e1 <input> "Search" placeholder="Search"')
    expect(snapshot.text).toContain('@e2 <button> "Search"')
    expect(snapshot.text).toContain('@e3 <button> "Count"')

    const typed = await f.run('browser_type', { ref: '@e1', text: 'coffee', submit: true })
    expect(typed.isError).toBeUndefined()
    expect(typed.text).toContain('(trusted input)')
    expect((el('q') as HTMLInputElement).value).toBe('coffee')
    expect(submitted).toBe(1)
    expect(el('status').textContent).toBe('submitted:coffee')
    expect(page.inputs.some((input) => input.type === 'text' && input.text === 'coffee')).toBe(true)

    const replaced = await f.run('browser_type', { ref: '@e1', text: 'tea' })
    expect(replaced.isError).toBeUndefined()
    expect((el('q') as HTMLInputElement).value).toBe('tea')
    const appended = await f.run('browser_type', { ref: '@e1', text: 'time', clear: false })
    expect(appended.isError).toBeUndefined()
    expect((el('q') as HTMLInputElement).value).toBe('teatime')

    const clickedResult = await f.run('browser_click', { ref: '@e3' })
    expect(clickedResult.isError).toBeUndefined()
    expect(clickedResult.text).toContain('(trusted input)')
    expect(clicked).toBe(1)
    expect(page.inputs.some((input) => input.type === 'click' && input.x === 50 && input.y === 94)).toBe(true)

    const keyResult = await f.run('browser_press', { key: 'Backspace' })
    expect(keyResult.isError).toBeUndefined()
    expect(keyResult.text).toContain('(trusted input)')
    expect((el('q') as HTMLInputElement).value).toBe('teatim')
  })

  test('T3 可信输入静默失效时，文字输入与点击退回 DOM 事件', async () => {
    const f = await setup({ trusted: true, muted: true })
    f.harness.runtime.fixtures.set('https://app.test/', {
      title: 'App',
      body: '<form id="search-form"><input id="q" name="q" /><button id="search" type="submit">Search</button></form><button id="count">Count</button>',
    })
    await f.run('browser_open', { url: 'https://app.test/', timeoutMs: 3000 })
    place(el('q'), 10, 20, 200, 28)
    place(el('search'), 220, 20, 80, 28)
    place(el('count'), 10, 80, 80, 28)
    let submitted = 0
    ;(el('search-form') as HTMLFormElement).addEventListener('submit', (event) => {
      event.preventDefault()
      submitted += 1
    })
    let clicked = 0
    el('count').addEventListener('click', () => {
      clicked += 1
    })
    const snapshot = await f.run('browser_snapshot', { mode: 'interactive' })
    expect(snapshot.text).toContain('@e1 <input>')
    const typed = await f.run('browser_type', { ref: '@e1', text: 'hello', submit: true })
    expect(typed.isError).toBeUndefined()
    expect(typed.text).toContain('(DOM events)')
    expect((el('q') as HTMLInputElement).value).toBe('hello')
    expect(submitted).toBe(1)
    const clickedResult = await f.run('browser_click', { ref: '@e3' })
    expect(clickedResult.isError).toBeUndefined()
    expect(clickedResult.text).toContain('(DOM event)')
    expect(clicked).toBe(1)
  })

  test('T4 等待条件命中与超时；导航、刷新与旧引用失效；关闭标签', async () => {
    const f = await setup()
    f.harness.runtime.fixtures.set('https://app.test/one', {
      title: 'One',
      body: '<div id="root">start</div><button id="late">Go</button>',
    })
    f.harness.runtime.fixtures.set('https://app.test/two', {
      title: 'Two',
      body: '<p id="two">second page</p>',
    })
    await f.run('browser_open', { url: 'https://app.test/one', timeoutMs: 3000 })
    place(el('late'), 20, 60, 100, 30)
    const snapshot = await f.run('browser_snapshot', { mode: 'interactive' })
    expect(snapshot.text).toContain('@e1 <button> "Go"')

    setTimeout(() => {
      const late = document.createElement('div')
      late.id = 'late'
      late.textContent = 'arrived'
      document.getElementById('root')?.appendChild(late)
    }, 60)
    const waited = await f.run('browser_wait', { selector: '#late', timeoutMs: 2000 })
    expect(waited.isError).toBeUndefined()
    expect(waited.text).toContain('Matched')
    expect(waited.text).toContain('selector "#late"')

    const timedOut = await f.run('browser_wait', { selector: '#never', timeoutMs: 250 })
    expect(timedOut.isError).toBe(true)
    expect(timedOut.text).toContain('Timed out after 250 ms waiting for selector "#never"')

    const noBack = await f.run('browser_navigate', { action: 'back' })
    expect(noBack.isError).toBe(true)
    expect(noBack.text).toBe('没有可后退的历史记录')

    const reloaded = await f.run('browser_navigate', { action: 'reload' })
    expect(reloaded.isError).toBeUndefined()
    expect(reloaded.text).toContain('Reloaded: "One"')

    const navigated = await f.run('browser_open', { url: 'https://app.test/two', timeoutMs: 3000 })
    expect(navigated.isError).toBeUndefined()
    expect(navigated.text).toContain('"Two"')

    const stale = await f.run('browser_click', { ref: '@e1' })
    expect(stale.isError).toBe(true)
    expect(stale.text).toContain('Click failed:')
    expect(stale.text).toContain('@e1')

    const closed = await f.run('browser_close_tab', { tabId: 'tab-1' })
    expect(closed.text).toBe('Closed tab tab-1.')
    const noTabs = await f.run('browser_tabs', {})
    expect(noTabs.text).toBe('No built-in browser tabs are open.')
    await expect(f.run('browser_snapshot', {})).rejects.toThrow('内置浏览器还没有标签页')
  })

  test('T5 页面错误与受限元素给出可读失败原因', async () => {
    const f = await setup()
    f.harness.runtime.fixtures.set('https://app.test/', {
      title: 'Edge',
      body: [
        '<button id="disabled" disabled>Disabled</button>',
        '<button id="under">Under</button>',
        '<div id="cover">Cover</div>',
        '<select id="pick"><option value="a">A</option><option value="b">B</option></select>',
        '<a id="shadow-host"></a>',
      ].join(''),
    })
    await f.run('browser_open', { url: 'https://app.test/', timeoutMs: 3000 })
    const host = el('shadow-host')
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<button id="inner">Shadow action</button>'
    const inner = shadow.getElementById('inner')
    if (inner === null) throw new Error('missing shadow button')
    place(inner, 30, 300, 120, 30)
    place(el('under'), 30, 200, 100, 30)
    place(el('cover'), 30, 200, 100, 30)
    place(el('disabled'), 30, 100, 100, 30)

    const snapshot = await f.run('browser_snapshot', { mode: 'interactive' })
    expect(snapshot.text).toContain('Shadow action')
    const shadowMatch = /(@e\d+) <button> "Shadow action"/.exec(snapshot.text)
    expect(shadowMatch?.[1]).toBeDefined()

    const disabled = await f.run('browser_click', { selector: '#disabled' })
    expect(disabled.isError).toBe(true)
    expect(disabled.text).toContain('Click failed: 元素处于禁用状态')

    const covered = await f.run('browser_click', { selector: '#under' })
    expect(covered.isError).toBe(true)
    expect(covered.text).toContain('Click failed: 元素 <button> "Under" 被 <div> "Cover" 遮挡')

    const selectType = await f.run('browser_type', { selector: '#pick', text: 'b' })
    expect(selectType.isError).toBe(true)
    expect(selectType.text).toContain('Typing failed: 这不是可输入的元素')

    const evaluated = await f.run('browser_eval', {
      code: "({ title: document.title, count: document.querySelectorAll('button').length })",
    })
    expect(evaluated.text).toContain('"title": "Edge"')
    expect(evaluated.text).toContain('"count": 2')
  })
})
