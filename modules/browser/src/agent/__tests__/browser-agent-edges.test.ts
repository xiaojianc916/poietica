import { afterEach, describe, expect, test } from 'bun:test'
import { type CoreHarness, createCoreHarness } from '@poietica/core-kernel/testing'
import { createFakeEngine } from '@poietica/testing/runtime'
import browserModule from '../../core/index'
import { createHarness, place, type TestHarness, wait } from './harness'

interface ToolResult {
  readonly text: string
  readonly isError?: boolean
  readonly details?: unknown
}

interface Fixture {
  readonly harness: TestHarness
  readonly core: CoreHarness
  readonly run: (name: string, args: unknown) => Promise<ToolResult>
  readonly spec: (
    name: string,
  ) => { readonly parameters: { safeParse: (value: unknown) => { readonly success: boolean } } } | undefined
}

const ctx = { cwd: 'C:/work', sessionKey: 'thread-1', signal: new AbortController().signal } as never
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop()
    if (cleanup !== undefined) await cleanup()
  }
})

async function setup(options: { readonly trusted?: boolean } = {}): Promise<Fixture> {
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
  const spec = (name: string) => {
    const found = engine.toolSpecs().get(name)
    if (found === undefined) return undefined
    return {
      parameters: {
        safeParse: (value: unknown) => ({ success: found.parameters.safeParse(value).success }),
      },
    }
  }
  return { harness, core, run, spec }
}

function el(id: string): HTMLElement {
  const found = document.getElementById(id)
  if (found === null) throw new Error('missing element: ' + id)
  return found
}

describe('内置浏览器页面操作边界', () => {
  test('E1 eval 支持表达式、语句、await 与 DOM 节点/循环引用的安全序列化', async () => {
    const f = await setup()
    f.harness.runtime.fixtures.set('https://app.test/', {
      title: 'Eval',
      body: '<button id="go">Go</button>',
    })
    await f.run('browser_open', { url: 'https://app.test/', timeoutMs: 3000 })

    const statements = await f.run('browser_eval', {
      code: 'const btn = document.getElementById("go"); const out = { title: document.title, btn, fn() {}, list: [1, 2, 3] }; out.self = out; return out',
    })
    expect(statements.isError).toBeUndefined()
    expect(statements.text).toContain('"title": "Eval"')
    expect(statements.text).toContain('"node": "button"')
    expect(statements.text).toContain('"text": "Go"')
    expect(statements.text).toContain('"<button id=\\"go\\">Go</button>"')
    expect(statements.text).toContain('"[Function fn]"')
    expect(statements.text).toContain('"[Circular]"')

    const awaited = await f.run('browser_eval', {
      code: 'await new Promise((resolve) => setTimeout(() => resolve({ done: true }), 10))',
    })
    expect(awaited.isError).toBeUndefined()
    expect(awaited.text).toContain('"done": true')

    const failed = await f.run('browser_eval', { code: 'throw new Error("boom")' })
    expect(failed.isError).toBe(true)
    expect(failed.text).toContain('Evaluation failed:')
    expect(failed.text).toContain('boom')

    const syntax = await f.run('browser_eval', { code: 'const = ;' })
    expect(syntax.isError).toBe(true)
    expect(syntax.text).toContain('Evaluation failed:')
  })

  test('E2 表单输入与 Enter 提交走 DOM 路径；contenteditable 可输入；选择器限定快照范围', async () => {
    const f = await setup()
    f.harness.runtime.fixtures.set('https://app.test/', {
      title: 'Forms',
      body: [
        '<form id="search-form"><input id="q" name="q" /><button id="submit" type="submit">Submit</button></form>',
        '<div id="note" contenteditable="true">old text</div>',
        '<section id="region"><button id="inside">Region button</button><p>region paragraph</p></section>',
        '<section id="outside"><button id="outside-button">Outside button</button></section>',
        '<button id="ghost" style="display:none">Ghost</button>',
      ].join(''),
    })
    await f.run('browser_open', { url: 'https://app.test/', timeoutMs: 3000 })
    place(el('q'), 10, 10, 200, 28)
    place(el('submit'), 220, 10, 80, 28)
    place(el('note'), 10, 60, 300, 40)
    place(el('inside'), 10, 120, 120, 28)
    place(el('outside-button'), 10, 180, 120, 28)
    let submitted = 0
    ;(el('search-form') as HTMLFormElement).addEventListener('submit', (event) => {
      event.preventDefault()
      submitted += 1
    })

    const full = await f.run('browser_snapshot', { mode: 'interactive' })
    expect(full.text).toContain('@e1 <input> "q"')
    expect(full.text).toContain('@e2 <button> "Submit"')
    expect(full.text).toContain('@e3 <div> "old text" value="old text"')
    expect(full.text).not.toContain('Ghost')

    const hidden = await f.run('browser_snapshot', { mode: 'interactive', includeHidden: true })
    expect(hidden.text).toContain('Ghost')

    const region = await f.run('browser_snapshot', { mode: 'full', selector: '#region' })
    expect(region.text).toContain('Region button')
    expect(region.text).toContain('region paragraph')
    expect(region.text).not.toContain('Outside button')
    expect(region.text).not.toContain('Submit')

    const textOnly = await f.run('browser_snapshot', { mode: 'text' })
    expect(textOnly.text).toContain('--- Page text ---')
    expect(textOnly.text).not.toContain('--- Interactive elements')
    const elementsOnly = await f.run('browser_snapshot', { mode: 'interactive' })
    expect(elementsOnly.text).not.toContain('--- Page text ---')
    expect(elementsOnly.text).toContain('--- Interactive elements')

    const typed = await f.run('browser_type', { ref: '@e1', text: 'hello' })
    expect(typed.isError).toBeUndefined()
    expect((el('q') as HTMLInputElement).value).toBe('hello')
    const entered = await f.run('browser_press', { key: 'Enter' })
    expect(entered.isError).toBeUndefined()
    expect(entered.text).toContain('(DOM events)')
    expect(submitted).toBe(1)

    const note = await f.run('browser_type', { selector: '#note', text: 'new text' })
    expect(note.isError).toBeUndefined()
    expect(el('note').textContent).toBe('new text')

    const scopeMissing = await f.run('browser_snapshot', { selector: '#missing' })
    expect(scopeMissing.isError).toBe(true)
    expect(scopeMissing.text).toContain('页面上找不到选择器匹配的元素：#missing')
  })

  test('E3 滚动目标元素、viewportOnly 过滤、文本截断', async () => {
    const f = await setup()
    f.harness.runtime.fixtures.set('https://app.test/', {
      title: 'Scroll',
      body: '<button id="top-button">Top</button><button id="far-button">Far</button><p>' + 'x'.repeat(400) + '</p>',
    })
    await f.run('browser_open', { url: 'https://app.test/', timeoutMs: 3000 })
    place(el('top-button'), 10, 10, 100, 28)
    place(el('far-button'), 10, 1500, 100, 28)

    const viewport = await f.run('browser_snapshot', { mode: 'interactive', viewportOnly: true })
    expect(viewport.text).toContain('Top')
    expect(viewport.text).not.toContain('Far')

    const target = await f.run('browser_scroll', { direction: 'down', selector: '#far-button' })
    expect(target.isError).toBeUndefined()
    expect(target.text).toContain('Scrolled the target element into view.')

    const truncated = await f.run('browser_snapshot', { mode: 'text', maxTextChars: 200 })
    expect(truncated.text).toContain('… (text truncated)')
  })

  test('E4 新标签页、指定标签刷新与关闭', async () => {
    const f = await setup()
    f.harness.runtime.fixtures.set('https://app.test/one', { title: 'One', body: '<p>one</p>' })
    f.harness.runtime.fixtures.set('https://app.test/two', { title: 'Two', body: '<p>two</p>' })
    const first = await f.run('browser_open', { url: 'https://app.test/one', timeoutMs: 3000 })
    expect(first.text).toContain('tab-1')
    const second = await f.run('browser_open', { url: 'https://app.test/two', newTab: true, timeoutMs: 3000 })
    expect(second.text).toContain('tab-2')
    expect(second.text).toContain('"Two"')
    const tabs = await f.run('browser_tabs', {})
    expect(tabs.text).toContain('Built-in browser tabs (2, active: tab-2)')
    expect(tabs.details).toMatchObject({ activeId: 'tab-2' })

    const reloaded = await f.run('browser_navigate', { action: 'reload', tabId: 'tab-1', timeoutMs: 3000 })
    expect(reloaded.isError).toBeUndefined()
    expect(reloaded.text).toContain('Reloaded: "One"')
    const after = await f.run('browser_tabs', {})
    expect(after.details).toMatchObject({ activeId: 'tab-1' })

    expect(
      f.spec('browser_open')?.parameters.safeParse({ url: 'https://app.test/one', newTab: true, tabId: 'tab-1' })
        .success,
    ).toBe(false)

    const closed = await f.run('browser_close_tab', { tabId: 'tab-2' })
    expect(closed.text).toBe('Closed tab tab-2.')
    const again = await f.run('browser_close_tab', { tabId: 'tab-2' })
    expect(again.isError).toBe(true)
    expect(again.text).toBe('Tab tab-2 was not open.')
  })

  test('E5 加载超时返回 timedOut 且不丢失标签状态', async () => {
    const f = await setup()
    f.harness.runtime.loadDelayMs = 1600
    f.harness.runtime.fixtures.set('https://slow.test/', { title: 'Slow', body: '<p>slow</p>' })
    const opened = await f.run('browser_open', { url: 'https://slow.test/', timeoutMs: 1000 })
    expect(opened.isError).toBeUndefined()
    expect(opened.text).toContain('Timed out after 1000 ms')
    expect(opened.details).toMatchObject({ timedOut: true, tabId: 'tab-1' })
    const tabs = await f.run('browser_tabs', {})
    expect(tabs.text).toContain('loading')
    await wait(900)
    const after = await f.run('browser_tabs', {})
    expect(after.text).toContain('"Slow"')
    expect(after.text).not.toContain('loading')
  })
})
