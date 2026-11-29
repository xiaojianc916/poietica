/*
 * WorkBuddy 的上游站点都在国内。请求默认直连，环境里配了代理（VPN 客户端留下的 HTTP(S)_PROXY 一类）
 * 只在直连没接上时兜底一次。直连优先为的是两类机器都能开箱即用：
 *   - VPN 一关，本地代理端口就没人监听，Bun 的 fetch 会先敲它，每个请求都以 ECONNREFUSED 收场；
 *   - VPN 一开，国内站绕海外出口，上游会偶发把连接 reset 掉（ECONNRESET）。
 *
 * Bun 用请求上的 `proxy: false` 表示「这一发不走代理」（`BunFetchRequestInit.proxy`），
 * 而 `@types/bun` 还没把这个字段写进 `RequestInit`，所以在这里补上形状。
 */
export interface UpstreamInit extends RequestInit {
  readonly proxy?: string | false
}

/** 环境里的代理地址，按 Bun 自己的优先级取：HTTPS_PROXY / HTTP_PROXY，其次 ALL_PROXY。 */
function proxyOf(url: string): string | null {
  const env = process.env
  const own = /^https:/i.test(url) ? env.HTTPS_PROXY || env.https_proxy : env.HTTP_PROXY || env.http_proxy
  const raw =
    own || env.ALL_PROXY || env.all_proxy || env.HTTP_PROXY || env.http_proxy || env.HTTPS_PROXY || env.https_proxy
  return raw === undefined || raw.trim() === '' ? null : raw
}

/** 连接层失败：socket 被关掉、连不上（Bun 用字符串 code 说这件事）。取消与超时不算。 */
function offline(cause: unknown): boolean {
  return typeof (cause as { code?: unknown } | null)?.code === 'string'
}

/**
 * 一次上游请求：先直连；连接层失败、且环境里配了代理时，按代理再发一次。
 * 只重发「一个字节都没送出去」的失败，且请求体要能再读一遍（字符串 / 字节；流不行）。
 * 代理兜底尊重 NO_PROXY：用户明说这些主机不走代理，就只直连。
 */
export async function upstreamFetch(input: string | URL, init: UpstreamInit = {}): Promise<Response> {
  const direct: UpstreamInit = { ...init, proxy: false }
  try {
    return await fetch(input, direct)
  } catch (cause) {
    const proxy = proxyOf(String(input))
    const resendable = init.body === undefined || init.body === null || !(init.body instanceof ReadableStream)
    if (proxy === null || init.signal?.aborted === true || !resendable || !offline(cause)) throw cause
    return await fetch(input, { ...init, proxy })
  }
}
