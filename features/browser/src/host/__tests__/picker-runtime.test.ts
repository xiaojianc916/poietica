import { afterEach, describe, expect, test } from 'bun:test'
import { PICKER_CALLBACK_HOST } from '../../contract/entities'
import { pickerRuntime } from '../picker-runtime'

/* BR-9：注入那一刻的**那份字符串**在 happy-dom 里真跑一遍。宿主用的是 pickerRuntime.toString()，所以自包含是硬要求 ——
 * 函数体里引用任何外部变量，new Function 出来的副本当场就抛 ReferenceError。判据是宿主给的 DOM 契约与 location.assign 收到的地址。 */

const CALLBACK = `https://${PICKER_CALLBACK_HOST}/`

interface Assigned {
  readonly url: string
}

interface Harness {
  readonly assigned: Assigned[]
  readonly location: { assign(url: string): void }
  start(): void
}

function harness(): Harness {
  const assigned: Assigned[] = []
  const location = {
    assign: (url: string): void => {
      assigned.push({ url })
    },
  }

  return {
    assigned,
    location,
    start() {
      const source = `(${pickerRuntime.toString()})`
      const run = new Function(
        'args',
        'location',
        `"use strict"; const window = globalThis; return (${source})(args);`,
      ) as (args: unknown, location: unknown) => void

      run({ token: 'token-1', theme: 'dark', callbackUrl: CALLBACK }, location)
    },
  }
}

function clear(): void {
  for (const node of document.querySelectorAll('[data-poietica-element-picker]')) {
    node.remove()
  }

  delete (window as unknown as { __poieticaElementPicker?: unknown }).__poieticaElementPicker
}

afterEach(() => {
  clear()
  delete (globalThis as unknown as { nsh?: unknown }).nsh
})

describe('BR-9: pickerRuntime.toString() 在 happy-dom 里执行', () => {
  test('overlay 出现：注入后宿主节点挂上了标记与主题', () => {
    const h = harness()

    h.start()

    const host = document.querySelector('[data-poietica-element-picker]')

    expect(host).not.toBeNull()
    expect(host?.getAttribute('data-theme')).toBe('dark')
  })

  test('预定的全局出口存在：宿主随时可以叫停页面上的拾取', () => {
    const h = harness()

    h.start()

    const scope = window as unknown as { __poieticaElementPicker?: { cancel(): void } }

    expect(typeof scope.__poieticaElementPicker?.cancel).toBe('function')
  })

  test('Esc 触发 location.assign，地址带当前 token 与 kind=cancelled', () => {
    const h = harness()

    h.start()
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))

    expect(h.assigned).toHaveLength(1)
    expect(h.assigned[0]?.url).toContain(PICKER_CALLBACK_HOST)
    expect(h.assigned[0]?.url).toContain('token=token-1')
    expect(h.assigned[0]?.url).toContain('kind=cancelled')
  })
})

describe('BR-9b: postMessage 模式（NSH 宿主）', () => {
  test('Esc 取消与提交都经 window.nsh.postMessage 回传，不走 location.assign', async () => {
    const posted: unknown[] = []
    const assigned: string[] = []
    const host = globalThis as unknown as { nsh?: { postMessage: (data: string) => void } }
    host.nsh = {
      postMessage: (data) => {
        posted.push(JSON.parse(data))
      },
    }
    const location = {
      assign: (url: string): void => {
        assigned.push(url)
      },
    }
    const run = (args: unknown): void => {
      const source = `(${pickerRuntime.toString()})`
      const invoke = new Function(
        'args',
        'location',
        `"use strict"; const window = globalThis; return (${source})(args);`,
      ) as (args: unknown, location: unknown) => void
      invoke(args, location)
    }

    run({ token: 'token-2', theme: 'light', postMessage: true })
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
    expect(posted[0]).toEqual({ token: 'token-2', kind: 'cancelled' })
    expect(assigned).toEqual([])

    run({ token: 'token-3', theme: 'dark', postMessage: true })
    const button = document.createElement('button')
    button.textContent = '发送'
    document.body.append(button)
    interface PickerHandle {
      selected: Element | null
      comment: HTMLTextAreaElement | null
      submit(submission: 'attach' | 'send'): Promise<void>
    }
    const handle = (globalThis as unknown as { __poieticaElementPicker?: PickerHandle }).__poieticaElementPicker
    expect(handle).toBeDefined()
    if (handle === undefined) return
    handle.selected = button
    if (handle.comment !== null) handle.comment.value = '看一下'
    await handle.submit('send')
    const submitted = posted[1] as Record<string, unknown> | undefined
    expect(submitted).toMatchObject({
      token: 'token-3',
      kind: 'submitted',
      submission: 'send',
      elementType: 'button',
      comment: '看一下',
    })
    expect(String(submitted?.report)).toContain('# 所选元素')
  })
})
