import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Auth } from '../plugin/types'
import { _internal } from '../plugin/workbuddy'

/*
 * 签到的两次上游请求与失败分类。断线（socket 被对端关掉）不是「今天签到失败」的结论：
 * Bun 的 fetch 错误自带字符串 code（"ECONNRESET"），只看「code 在不在」会把它当成上游的答复，
 * 记下一条带原始 socket 文案的失败并退避 30 分钟 —— 这正是 2026-11-29 早上界面上那句文案的来路。
 *
 * 这里一律在「环境里没有代理」的前提下数请求次数：有代理时 upstreamFetch 还会兜底一发，
 * 计数就随开发机的环境变量漂（net.test.ts 管那一段）。
 */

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

/** Bun 里一次断线的形状：TypeError 带字符串 code，没有 status。 */
function reset(): never {
  throw Object.assign(new TypeError('ECONNRESET: The socket connection was closed unexpectedly.'), {
    code: 'ECONNRESET',
  })
}

/** 拦住上游的 fetch，按路径回话，并把请求路径记下来。 */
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
})
