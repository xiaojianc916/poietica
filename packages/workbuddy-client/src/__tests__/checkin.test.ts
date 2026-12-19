import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Auth } from '../plugin/types'
import { _internal } from '../plugin/workbuddy'

const ENV_KEYS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'] as const
let saved: Record<string, string | undefined> = {}

beforeEach(() => {
  saved = {}
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key]
    delete process.env[key]
  }
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

const SITE = _internal.SITES.workbuddy!

function auth(): Auth {
  return { type: 'oauth', access: 'at', refresh: 'r', expires: Date.now() + 3600_000, uid: 'u', domain: '' }
}

function answer(data: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ code: 0, msg: 'ok', data }))
}

function business(code: number, msg: string): Response {
  return new Response(JSON.stringify({ code, msg }))
}

function reset(): never {
  throw Object.assign(new TypeError('ECONNRESET: The socket connection was closed unexpectedly.'), {
    code: 'ECONNRESET',
  })
}

function serve(routes: Record<string, () => Response | never>) {
  const real = globalThis.fetch
  const seen: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    seen.push(url.pathname)
    const route = routes[url.pathname]
    return route === undefined ? new Response('', { status: 404 }) : route()
  }) as typeof fetch
  return {
    seen,
    restore: () => {
      globalThis.fetch = real
    },
  }
}

const STATUS = '/v2/billing/meter/checkin-activity-status'
const CLAIM = '/v2/billing/meter/daily-checkin'

describe('WorkBuddy 签到', () => {
  test('状态与领取都答了：claimed，带上积分、连续天数与上游原话', async () => {
    const h = serve({
      [STATUS]: () => answer({ active: true, todayCheckedIn: false }),
      [CLAIM]: () => answer({ credit: 30, streak_days: 3, message: '签到成功，连续签到3天' }),
    })
    try {
      expect(await _internal.checkinOf(SITE, auth(), { waits: [0, 0] })).toEqual({
        outcome: 'claimed',
        credit: 30,
        streak: 3,
        message: '签到成功，连续签到3天',
      })
      expect(h.seen).toEqual([STATUS, CLAIM])
    } finally {
      h.restore()
    }
  })

  test('活动状态那次断线：重问两次再抛出，不写成今天的失败', async () => {
    const h = serve({ [STATUS]: () => reset() })
    try {
      await expect(_internal.checkinOf(SITE, auth(), { waits: [0, 0] })).rejects.toThrow('ECONNRESET')
      expect(h.seen).toHaveLength(3)
    } finally {
      h.restore()
    }
  })

  test('领取那次断线：同样重问两次再抛出', async () => {
    const h = serve({ [STATUS]: () => answer({ active: true, todayCheckedIn: false }), [CLAIM]: () => reset() })
    try {
      await expect(_internal.checkinOf(SITE, auth(), { waits: [0, 0] })).rejects.toThrow('ECONNRESET')
      expect(h.seen).toEqual([STATUS, CLAIM, CLAIM, CLAIM])
    } finally {
      h.restore()
    }
  })

  test('上游答过的失败码仍是这一天的结论：状态 1002 是 failed，领取 1002 是 ineligible', async () => {
    const status = serve({ [STATUS]: () => business(1002, '不在活动范围') })
    try {
      expect(await _internal.checkinOf(SITE, auth(), { waits: [0, 0] })).toEqual({
        outcome: 'failed',
        message: '不在活动范围',
      })
      expect(status.seen).toEqual([STATUS])
    } finally {
      status.restore()
    }
    const claim = serve({
      [STATUS]: () => answer({ active: true, todayCheckedIn: false }),
      [CLAIM]: () => business(1002, '不在活动范围'),
    })
    try {
      expect(await _internal.checkinOf(SITE, auth(), { waits: [0, 0] })).toEqual({
        outcome: 'ineligible',
        message: '不在活动范围',
      })
    } finally {
      claim.restore()
    }
  })

  test('WorkBuddy AI 也能签到，签到两问带 Electron UA（0.2.71 / 0.2.76）', async () => {
    const real = globalThis.fetch
    const seen: { path: string; agent: string | null; lang: string | null }[] = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      const headers = new Headers(init?.headers)
      seen.push({ path: url.pathname, agent: headers.get('user-agent'), lang: headers.get('accept-language') })
      if (url.pathname === '/v2/billing/meter/checkin-activity-status') {
        return answer({ active: true, todayCheckedIn: false })
      }
      return answer({ credit: 5, streak_days: 2 })
    }) as typeof fetch
    try {
      const result = await _internal.checkinOf(_internal.SITES['workbuddy-ai']!, auth(), { waits: [0, 0] })
      expect(result).toMatchObject({ outcome: 'claimed', credit: 5, streak: 2 })
      expect(seen.map((row) => row.path)).toEqual([STATUS, CLAIM])
      expect(seen[0]?.agent).toContain('WorkBuddyAI/5.12.5')
      expect(seen[0]?.agent).toContain('Electron/37.10.3')
      expect(seen[0]?.lang).toBeNull()
    } finally {
      globalThis.fetch = real
    }
  })

  test('签到读失败时把回复正文的消息写进结论并脱敏，不只剩状态码（0.2.70）', async () => {
    const html = new Response('<html><body><h1>服务维护中</h1></body></html>', { status: 403 })
    const served = serve({ [STATUS]: () => html })
    try {
      expect(await _internal.checkinOf(SITE, auth(), { waits: [0, 0] })).toEqual({
        outcome: 'failed',
        message: '服务维护中',
      })
    } finally {
      served.restore()
    }
    const token = 'secret-access-token-123'
    const leak = new Response(
      JSON.stringify({ code: 10000, message: `request failed for ${token} via Bearer abcdef` }),
      { status: 400 },
    )
    const leaked = serve({ [STATUS]: () => leak })
    try {
      const result = await _internal.checkinOf(SITE, { ...auth(), access: token }, { waits: [0, 0] })
      expect(result.outcome).toBe('failed')
      expect(result.message).not.toContain(token)
      expect(result.message).toContain('…')
      expect(result.message).not.toContain('abcdef')
    } finally {
      leaked.restore()
    }
  })
})
