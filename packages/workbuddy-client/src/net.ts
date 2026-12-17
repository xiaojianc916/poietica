export interface UpstreamInit extends RequestInit {
  readonly proxy?: string | false
}

function proxyOf(url: string): string | null {
  const env = process.env
  const own = /^https:/i.test(url) ? env.HTTPS_PROXY || env.https_proxy : env.HTTP_PROXY || env.http_proxy
  const raw =
    own || env.ALL_PROXY || env.all_proxy || env.HTTP_PROXY || env.http_proxy || env.HTTPS_PROXY || env.https_proxy
  return raw === undefined || raw.trim() === '' ? null : raw
}

function offline(cause: unknown): boolean {
  return typeof (cause as { code?: unknown } | null)?.code === 'string'
}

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
