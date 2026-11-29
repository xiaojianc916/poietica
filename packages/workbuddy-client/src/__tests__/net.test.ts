import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { type UpstreamInit, upstreamFetch } from '../net'

/*
 * 上游请求的走法：默认直连（`proxy: false`），只在连接层失败、且环境里配了代理时按代理兜底一次。
 * 两类真实故障钉在这里：VPN 关着时代理端口没人听（ECONNREFUSED）；开着时国内站绕海外出口被 reset。
 */

const ENV_KEYS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'] as const
const URL_TARGET = 'https://copilot.tencent.com/v3/config'

let saved: Record<string, string | undefined> = {}
let real: typeof fetch

beforeEach(() => {
  saved = {}
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key]
    delete process.env[key]
  }
  real = globalThis.fetch
})

afterEach(() => {
  globalThis.fetch = real
  for (const key of ENV_KEYS) {
    const value = saved[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

/** 拦住 fetch：按脚本逐次回话（Response 或抛出），并把每发的 init 记下来。 */
function scripted(steps: readonly (() => Response | never)[]) {
  const inits: UpstreamInit[] = []
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: UpstreamInit) => {
    inits.push(init ?? {})
    const step = steps[inits.length - 1]
    if (step === undefined) throw new Error('fetch 比脚本多叫了一次')
    return step()
  }) as typeof fetch
  return { inits }
}

const ok = (): Response => new Response('{}', { status: 200 })

/** Bun 里一次连接失败的形状：TypeError 带字符串 code，没有 status。 */
function reset(): never {
  throw Object.assign(new TypeError('ECONNRESET: The socket connection was closed unexpectedly.'), {
    code: 'ECONNRESET',
  })
}

describe('upstreamFetch', () => {
  test('默认直连：第一发就带 proxy: false，环境里的代理不碰', async () => {
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7897'
    const h = scripted([ok])
    expect((await upstreamFetch(URL_TARGET)).status).toBe(200)
    expect(h.inits).toHaveLength(1)
    expect(h.inits[0]?.proxy).toBe(false)
  })

  test('直连被断、环境里配了代理：按代理再发一次，之后不再重发', async () => {
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7897'
    const h = scripted([reset, ok])
    expect((await upstreamFetch(URL_TARGET)).status).toBe(200)
    expect(h.inits.map((init) => init.proxy)).toEqual([false, 'http://127.0.0.1:7897'])
  })

  test('没有代理可兜底：断线原样抛出，不重发', async () => {
    const h = scripted([reset, reset])
    await expect(upstreamFetch(URL_TARGET)).rejects.toThrow('ECONNRESET')
    expect(h.inits).toHaveLength(1)
  })

  test('取消与超时不算「没接上」：不拿代理再打一次', async () => {
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7897'
    const aborted = new AbortController()
    aborted.abort()
    const h = scripted([reset, reset])
    await expect(upstreamFetch(URL_TARGET, { signal: aborted.signal })).rejects.toThrow('ECONNRESET')
    expect(h.inits).toHaveLength(1)
  })

  test('请求体是流时不能重发：直连失败就抛出', async () => {
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7897'
    const body = new ReadableStream({ start: (controller) => controller.close() })
    const h = scripted([reset, ok])
    await expect(upstreamFetch(URL_TARGET, { method: 'POST', body })).rejects.toThrow('ECONNRESET')
    expect(h.inits).toHaveLength(1)
  })
})
