import { afterEach, describe, expect, test } from 'bun:test'
import type { Auth } from '../plugin/types'
import { _internal } from '../plugin/workbuddy'

/* 与上游 0.2.40 / 0.2.42 对齐的登录续期：长寿命登录提前续、刷新响应没给新到期时间时按 claims 推。
 * 以及 0.2.32 的云托管企业端点。每一条对应一次真实掉登录或 401，理由在 workbuddy.ts 里。 */

const SITE = _internal.SITES.workbuddy!
const DAY = 86_400_000
const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwt = (claims: Record<string, unknown>): string => `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(claims)}.signature`

/** 拦掉上游的 fetch，把每次请求的 URL 记下来。 */
function stubFetch(answer: (url: string) => Response | Promise<Response>) {
  const real = globalThis.fetch
  const seen: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    seen.push(url)
    return await answer(url)
  }) as typeof fetch
  return {
    seen,
    restore: () => {
      globalThis.fetch = real
    },
  }
}

function auth(over: Partial<Auth> = {}): Auth {
  return {
    type: 'oauth',
    access: 'access-1',
    refresh: 'refresh-1',
    expires: Date.now() + DAY,
    refreshExpiresAt: Date.now() + 30 * DAY,
    uid: 'u1',
    source: 'browser',
    ...over,
  }
}

function clearRenewals(): void {
  _internal.renewing.clear()
  _internal.renewed.clear()
  _internal.aheadHeld.clear()
}

afterEach(clearRenewals)

describe('令牌续期（0.2.40 / 0.2.42）', () => {
  const now = Date.now()

  test('claims 读得出寿命与签发时间', () => {
    const token = jwt({ iat: Math.floor((now - 2 * DAY) / 1000), exp: Math.floor((now + 26 * DAY) / 1000) })
    expect(_internal.claimsOf(token)?.iat).toBe(Math.floor((now - 2 * DAY) / 1000))
    expect(_internal.lifeOf(auth({ access: token }))).toBe(28 * DAY)
    expect(_internal.ageOf(auth({ access: token }))).toBeGreaterThanOrEqual(2 * DAY - 1000)
    expect(_internal.claimsOf('not-a-jwt')).toBeNull()
    expect(_internal.lifeOf(auth({ access: 'opaque' }))).toBe(0)
  })

  test('长寿命登录：满一天就提前续，离到期不到十天也续；短令牌不提前', () => {
    const long = (ageDays: number, leftDays: number) =>
      jwt({
        iat: Math.floor((now - ageDays * DAY) / 1000),
        exp: Math.floor((now + leftDays * DAY) / 1000),
      })
    /* 刚签出来的 28 天令牌：不续 */
    expect(_internal.ahead(auth({ access: long(0, 28), expires: now + 28 * DAY }))).toBe(false)
    /* 用了一天：续（桌面端每次启动都续，这里每次请求前看到满一天就续） */
    expect(_internal.ahead(auth({ access: long(1, 27), expires: now + 27 * DAY }))).toBe(true)
    /* 已经用了 19 天，剩 9 天：续 */
    expect(_internal.ahead(auth({ access: long(19, 9), expires: now + 9 * DAY }))).toBe(true)
    /* 一小时的短令牌只在到期前一分钟续，不走 ahead */
    const short = jwt({ iat: Math.floor((now - 59 * 60_000) / 1000), exp: Math.floor((now + 60_000) / 1000) })
    expect(_internal.ahead(auth({ access: short, expires: now + 60_000 }))).toBe(false)
    /* 桌面端的令牌不提前花掉，否则会把桌面端挤下线 */
    expect(_internal.ahead(auth({ access: long(1, 27), expires: now + 27 * DAY, source: 'desktop' }))).toBe(false)
  })

  test('刷新给了新 refresh token 却没说到期：按 claims 推，绝不沿用旧值', () => {
    const old = auth({ refreshExpiresAt: now + 1000 })
    const exp = Math.floor((now + 31 * DAY) / 1000)
    const next = _internal.merge(old, {
      accessToken: 'access-token-2',
      refreshToken: jwt({ exp }),
      expiresIn: 3600,
    })
    expect(next.refreshExpiresAt).toBe(exp * 1000)
  })

  test('新 refresh token 连 claims 都没有：到期时间当未知，不沿用旧的', () => {
    const old = auth({ refreshExpiresAt: now + 1000 })
    const next = _internal.merge(old, { refreshToken: 'opaque-refresh' })
    expect('refreshExpiresAt' in next).toBe(false)
  })

  test('提前续期成功：换成新令牌并交回宿主保存', async () => {
    const stub = stubFetch((url) => {
      expect(url).toBe('https://copilot.tencent.com/v2/plugin/auth/token/refresh')
      return Response.json({
        code: 0,
        data: {
          accessToken: 'access-token-2',
          refreshToken: jwt({ exp: Math.floor((now + 30 * DAY) / 1000) }),
          expiresIn: 604800,
        },
      })
    })
    try {
      const saved: Auth[] = []
      const next = await _internal.fresh(
        SITE,
        { auth: { set: async (input: { path: { id: string }; body: Auth }) => void saved.push(input.body) } },
        auth({
          access: jwt({ iat: Math.floor((now - 2 * DAY) / 1000), exp: Math.floor((now + 26 * DAY) / 1000) }),
          expires: now + 26 * DAY,
        }),
      )
      expect(next.access).toBe('access-token-2')
      expect(saved).toHaveLength(1)
      expect(saved[0]?.access).toBe('access-token-2')
    } finally {
      stub.restore()
    }
  })

  test('提前续期失败：旧令牌照用，退避期内不再打上游', async () => {
    const stub = stubFetch(() => Response.json({ code: 500, msg: 'busy' }, { status: 500 }))
    try {
      const token = jwt({ iat: Math.floor((now - 2 * DAY) / 1000), exp: Math.floor((now + 26 * DAY) / 1000) })
      const a = auth({ access: token, expires: now + 26 * DAY })
      const first = await _internal.fresh(SITE, null, a)
      expect(first.access).toBe(token)
      expect(stub.seen).toHaveLength(1)
      const second = await _internal.fresh(SITE, null, a)
      expect(second.access).toBe(token)
      expect(stub.seen).toHaveLength(1)
    } finally {
      stub.restore()
    }
  })
})

describe('云托管企业端点（0.2.32）', () => {
  test('企业自己的主机改用企业端点；iOA 与 API Key 仍在站点端点', () => {
    expect(_internal.endpointOf(SITE, auth({ domain: 'acme.sso.copilot.tencent.com' }))).toBe(
      'https://acme.sso.copilot.tencent.com',
    )
    expect(_internal.endpointOf(SITE, auth({ domain: 'acme.copilot.qq.com' }))).toBe('https://acme.copilot.qq.com')
    expect(_internal.endpointOf(SITE, auth({ domain: 'acme.sso.codebuddy.cn' }))).toBe('https://acme.sso.codebuddy.cn')
    expect(_internal.endpointOf(SITE, auth({ domain: 'tencent.sso.copilot.tencent.com' }))).toBe(
      'https://copilot.tencent.com',
    )
    expect(_internal.endpointOf(SITE, auth({ domain: 'acme.sso.copilot.tencent.com', source: 'key' }))).toBe(
      'https://copilot.tencent.com',
    )
    expect(_internal.endpointOf(SITE, auth({ domain: 'copilot.tencent.com' }))).toBe('https://copilot.tencent.com')
    expect(
      _internal.moved(SITE, auth({ domain: 'acme.copilot.qq.com' }), 'https://copilot.tencent.com/v2/chat/completions'),
    ).toBe('https://acme.copilot.qq.com/v2/chat/completions')
  })
})

describe('续期结果落库（0.2.46 / 0.2.52）', () => {
  const now = Date.now()
  const store = (saved: Auth[]) => ({
    auth: {
      set: async (input: { path: { id: string }; body: Auth }) => {
        saved.push(input.body)
      },
    },
  })

  test('换回来的还是同一个令牌：不落库，退避期内也不再问上游（0.2.46 / plugins#1670）', async () => {
    const token = jwt({ iat: Math.floor((now - 2 * DAY) / 1000), exp: Math.floor((now + 26 * DAY) / 1000) })
    const stub = stubFetch(() =>
      Response.json({ code: 0, data: { accessToken: token, refreshToken: 'refresh-1', expiresIn: 26 * 86400 } }),
    )
    try {
      const saved: Auth[] = []
      const a = auth({ access: token, expires: now + 26 * DAY, refresh: 'refresh-1' })
      const first = await _internal.fresh(SITE, store(saved), a)
      expect(first.access).toBe(token)
      expect(saved).toHaveLength(0)
      expect(stub.seen).toHaveLength(1)
      /* 同一个令牌不算续期：按失败按住，下一次使用不再打上游 */
      await _internal.fresh(SITE, store(saved), a)
      expect(stub.seen).toHaveLength(1)
    } finally {
      stub.restore()
    }
  })

  test('续期存不下：试三次、留日志，下一次使用再存（0.2.52 / plugins#1909）', async () => {
    const stub = stubFetch(() =>
      Response.json({ code: 0, data: { accessToken: 'access-2', refreshToken: 'refresh-2', expiresIn: 3600 } }),
    )
    try {
      const logs: { service: string; level: string; message: string }[] = []
      const busy = {
        auth: {
          set: async () => {
            throw new Error('EBUSY: resource busy or locked')
          },
        },
        app: {
          log: async (input: { body: { service: string; level: string; message: string } }) =>
            void logs.push(input.body),
        },
      }
      const a = auth({ access: 'access-1', expires: now + 30_000, refresh: 'refresh-1' })
      const next = await _internal.fresh(SITE, busy, a)
      expect(next.access).toBe('access-2')
      expect(logs).toHaveLength(1)
      expect(logs[0]?.level).toBe('error')
      expect(logs[0]?.message).toContain('EBUSY')
      expect(_internal.unsavedSignIns.size).toBe(1)

      /* 库还是那份旧登录：接着用没存下的续期，并在这次存下来 */
      const saved: Auth[] = []
      const again = await _internal.fresh(SITE, store(saved), a)
      expect(again.access).toBe('access-2')
      expect(saved).toHaveLength(1)
      expect(saved[0]?.refresh).toBe('refresh-2')
      expect(_internal.unsavedSignIns.size).toBe(0)
      /* 存下了就不再问上游 */
      expect(stub.seen).toHaveLength(1)
    } finally {
      stub.restore()
      _internal.unsavedSignIns.clear()
    }
  })

  test('刷新令牌被另一个进程花掉：等它把结果存下来再判（0.2.52 / plugins#1909）', async () => {
    const stub = stubFetch(() =>
      Response.json(
        { code: 12153, msg: '12153:refresh token failed: invalid_grant: Invalid refresh token' },
        { status: 401 },
      ),
    )
    const old = auth({ access: 'old', refresh: 'r1', expires: now + 30_000 })
    const theirs = auth({ access: 'theirs', refresh: 'r3', expires: now + 3600_000 })
    /* 另一个进程在这一发之后把结果存了下来：第二次读库看到的就是它 */
    let reads = 0
    const getAuth = async () => (++reads > 1 ? theirs : old)
    try {
      const result = await _internal.reissued(SITE, store([]), getAuth, old, 'old')
      expect(result.a?.access).toBe('theirs')
      expect(stub.seen).toHaveLength(1)
    } finally {
      stub.restore()
    }
  })
})
