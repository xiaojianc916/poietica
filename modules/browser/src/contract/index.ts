import { defineContract, defineErrors, defineMethod } from '@poietica/rpc/contract'
import { z } from 'zod'

const host = { owner: 'host', callers: ['core'] } as const

export const browserTabInfoSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  loading: z.boolean(),
  error: z.string().nullable(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  active: z.boolean(),
  driven: z.boolean(),
  ready: z.boolean(),
})
export type BrowserTabInfo = z.output<typeof browserTabInfoSchema>

export const browserElementSchema = z.object({
  ref: z.string(),
  tag: z.string(),
  type: z.string().nullable(),
  role: z.string().nullable(),
  name: z.string(),
  value: z.string().nullable(),
  placeholder: z.string().nullable(),
  href: z.string().nullable(),
  checked: z.boolean().nullable(),
  disabled: z.boolean(),
  inViewport: z.boolean(),
})
export type BrowserElementInfo = z.output<typeof browserElementSchema>

export const browserViewportSchema = z.object({
  width: z.number(),
  height: z.number(),
  scrollX: z.number(),
  scrollY: z.number(),
  scrollWidth: z.number(),
  scrollHeight: z.number(),
  devicePixelRatio: z.number(),
})

export const browserSnapshotSchema = z.object({
  url: z.string(),
  title: z.string(),
  readyState: z.string(),
  viewport: browserViewportSchema,
  text: z.string().nullable(),
  textTruncated: z.boolean(),
  elements: z.array(browserElementSchema),
  elementsTruncated: z.boolean(),
  frameCount: z.number().int().nonnegative(),
})
export type BrowserSnapshot = z.output<typeof browserSnapshotSchema>

export const browserScrollInfoSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})
export type BrowserScrollInfo = z.output<typeof browserScrollInfoSchema>

export const browserTargetSchema = z.object({
  ref: z.string().nullable(),
  selector: z.string().nullable(),
  text: z.string().nullable(),
})
export type BrowserTarget = z.output<typeof browserTargetSchema>

const tabResult = {
  ok: z.boolean(),
  error: z.string().nullable(),
  tab: browserTabInfoSchema,
}

export const browserContract = defineContract({
  id: 'browser',
  namespaces: ['browser'],
  methods: [
    defineMethod({
      name: 'browser.relayEndpoint',
      owner: 'core',
      params: z.object({}),
      result: z.object({ port: z.number().int().positive().nullable() }),
      description:
        '引擎 browser relay 服务的端口（引擎这一次没开 relay 为 null）；口令不经 RPC，Host 读 relayTokenFile',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.list',
      params: z.object({}),
      result: z.object({
        activeId: z.string().nullable(),
        tabs: z.array(browserTabInfoSchema),
      }),
      timeoutMs: 15_000,
      description: '列出内置浏览器的标签页与当前激活标签',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.open',
      params: z.object({
        tabId: z.string().nullable(),
        url: z.string(),
        newTab: z.boolean(),
        timeoutMs: z.number().int().positive(),
      }),
      result: z.object({ tab: browserTabInfoSchema, timedOut: z.boolean() }),
      timeoutMs: 150_000,
      description: '在内置浏览器标签页打开地址并等待加载完成',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.history',
      params: z.object({
        tabId: z.string().nullable(),
        action: z.enum(['back', 'forward', 'reload', 'stop']),
        timeoutMs: z.number().int().positive(),
      }),
      result: z.object({ ...tabResult, timedOut: z.boolean() }),
      timeoutMs: 150_000,
      description: '内置浏览器标签页后退、前进、刷新或停止加载',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.close',
      params: z.object({ tabId: z.string() }),
      result: z.object({ closed: z.boolean() }),
      timeoutMs: 15_000,
      description: '关闭内置浏览器的指定标签页',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.snapshot',
      params: z.object({
        tabId: z.string().nullable(),
        selector: z.string().nullable(),
        includeText: z.boolean(),
        includeElements: z.boolean(),
        includeHidden: z.boolean(),
        viewportOnly: z.boolean(),
        maxElements: z.number().int().positive(),
        maxTextChars: z.number().int().positive(),
        timeoutMs: z.number().int().positive(),
      }),
      result: z.object({
        ok: z.boolean(),
        error: z.string().nullable(),
        snapshot: browserSnapshotSchema.nullable(),
        tab: browserTabInfoSchema,
      }),
      timeoutMs: 60_000,
      description: '读取内置浏览器标签页的正文与可交互元素',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.click',
      params: z.object({
        tabId: z.string().nullable(),
        target: browserTargetSchema,
        timeoutMs: z.number().int().positive(),
      }),
      result: z.object({
        ...tabResult,
        detail: z.string().nullable(),
        trusted: z.boolean(),
      }),
      timeoutMs: 60_000,
      description: '点击内置浏览器页面里的元素',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.type',
      params: z.object({
        tabId: z.string().nullable(),
        target: browserTargetSchema,
        text: z.string(),
        clear: z.boolean(),
        submit: z.boolean(),
        timeoutMs: z.number().int().positive(),
      }),
      result: z.object({
        ...tabResult,
        detail: z.string().nullable(),
        value: z.string().nullable(),
        submitted: z.boolean(),
        trusted: z.boolean(),
      }),
      timeoutMs: 60_000,
      description: '向内置浏览器页面的输入控件输入文本，可提交',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.press',
      params: z.object({
        tabId: z.string().nullable(),
        key: z.string(),
        target: browserTargetSchema.nullable(),
        timeoutMs: z.number().int().positive(),
      }),
      result: z.object({
        ...tabResult,
        detail: z.string().nullable(),
        trusted: z.boolean(),
      }),
      timeoutMs: 60_000,
      description: '向内置浏览器页面发送按键',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.scroll',
      params: z.object({
        tabId: z.string().nullable(),
        direction: z.enum(['up', 'down', 'left', 'right', 'top', 'bottom']),
        amount: z.number().nullable(),
        target: browserTargetSchema.nullable(),
        timeoutMs: z.number().int().positive(),
      }),
      result: z.object({
        ...tabResult,
        scroll: browserScrollInfoSchema.nullable(),
      }),
      timeoutMs: 30_000,
      description: '滚动内置浏览器页面或把元素滚入视口',
    }),
    defineMethod({
      ...host,
      name: 'browser.host.eval',
      params: z.object({
        tabId: z.string().nullable(),
        code: z.string(),
        timeoutMs: z.number().int().positive(),
      }),
      result: z.object({
        ...tabResult,
        value: z.json().nullable(),
      }),
      timeoutMs: 70_000,
      description: '在内置浏览器页面执行 JavaScript 并返回 JSON 结果',
    }),
  ],
  notifications: [],
  errors: defineErrors('browser', {}),
})
