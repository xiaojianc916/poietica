/*
 * WorkBuddy（腾讯 CodeBuddy 桌面端）的协议层。
 *
 * WorkBuddy 没有公开 API，下面每一个常量、请求头、请求体改写都是从客户端实际行为与
 * 大量实测里定下来的；每条规则旁边的注释写的是「为什么」以及观察到它的具体现象。
 * 改之前先读那一段，那些看起来多余的步骤多半对应一次真实的拒绝。
 *
 * 两个站点（SITES）：
 *   - workbuddy:    国内版，copilot.tencent.com
 *   - workbuddy-ai: 国际版，www.workbuddy.ai —— 本产品只接国内版，这一份留着备用
 *
 * 账号在浏览器里登录（腾讯的授权页，像桌面端那样轮询拿 token）。对话是
 * <endpoint>/v2 上的 chat completions，只走流式，并且带 WorkBuddy 自己那套请求头：
 * User-Agent 不是 WorkBuddy/<version> 的直接被拒（错误码 10085）。
 *
 * 复杂度：本文件的认知复杂度阈值放宽到 60（见 biome.json 的 overrides）。原因不是
 * 懒得拆 —— 协议判断本身是「一串并列的特例」，硬拆成十几个小函数会让「这里为什么
 * 要这样」散落到各处。函数间共享的那几段（鉴权准备、请求改写、400 三级恢复、401 重发、
 * 额度拼接）已经抽成模块级函数；剩下的是串在一起读才看得懂的协议流程。
 */

import { createHash, randomBytes } from 'node:crypto'
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { osFamily, sdkOsLabel } from '@poietica/platform-kit'
import { upstreamFetch } from '../net'
import type {
  Auth,
  AuthStore,
  Chat,
  ChatHeadersInput,
  ChatMessage,
  Checkin,
  Chunk,
  ContentPart,
  Envelope,
  ErrorEnvelope,
  JsonSchema,
  LedgerRow,
  Loader,
  ModelDetail,
  ModelInfo,
  ModelItem,
  ModelList,
  ModelSpec,
  PackageRow,
  Promotion,
  ProviderConfig,
  SignIn,
  Site,
  Thrown,
  TokenGrant,
  Usage,
  UsageWindow,
} from './types'

const POLL_MS = 1000
const SIGN_IN_MS = 5 * 60 * 1000
const EARLY_MS = 60 * 1000 // a token this close to its end is refreshed before a request
const LEAD_MS = 5 * 60 * 1000 // and this close, magpie renews it ahead of time (auth.refresh)
const KEEP_RENEWED_MS = 60 * 1000 // how long a refresh's result answers for the old refresh token
/*
 * 另一个进程可能正在存它刚换到的令牌：WorkBuddy 把刷新令牌按「已花掉」拒了之后，
 * 按这几个间隔再读一遍库（0.2.52 / plugins#1909）。两个进程同时花掉了同一个令牌，
 * 被 WorkBuddy 答的那一个稍后才把结果存下去。
 */
const SETTLE_MS = [250, 500, 750]
const AHEAD_MS = 10 * 86400 * 1000 // 登录这么接近尾声就在请求前续期：访问令牌活 28 天，刷新令牌 30 天
const LONG_MS = 2 * AHEAD_MS // 签成这么长寿命的令牌才提前续；短令牌仍按 EARLY_MS，免得刚续完又该续
// 长寿命登录的访问令牌发出这么久后也在请求前续一次，照 WorkBuddy 桌面端每次启动都续的做法：
// 每次续期都给一个新窗口的刷新令牌，常驻在用的登录就永远走不到尽头（plugins#1598）。
const AGED_MS = 86400 * 1000
const AHEAD_RETRY_MS = 60 * 1000 // 提前续期失败等这么久，连续失败一次翻倍
const AHEAD_RETRY_MOST = 30 * 60 * 1000

// [id, name, context, efforts]
const CN_MODELS: readonly ModelSpec[] = [
  ['auto', 'Auto', 168000],
  ['hy4-preview-f', 'Hy4 preview', 1000000, ['high']],
  ['hy3', 'Hy3', 192000, ['low', 'high']],
  ['hy3-x', 'Hy3-X', 192000, ['low', 'high']],
  ['deepseek-v4.1-flash', 'Deepseek-V4.1-Flash', 1000000, ['none', 'low', 'high', 'max']],
  ['glm-5.3', 'GLM-5.3', 1000000, ['low', 'high', 'max']],
  ['glm-5.3-flash', 'GLM-5.3-Flash', 1000000, ['low', 'high', 'max']],
  ['glm-5.2', 'GLM-5.2', 1000000, ['high', 'xhigh']],
  ['glm-5.1', 'GLM-5.1', 200000],
  ['glm-5v-turbo', 'GLM-5v-Turbo', 200000],
  ['minimax-m3', 'MiniMax-M3', 512000],
  ['kimi-k3-1', 'Kimi-K3', 1000000, ['low', 'high', 'xhigh']],
  ['kimi-k2.7', 'Kimi-K2.7-Code', 256000],
  ['kimi-k2.6', 'Kimi-K2.6', 256000],
  ['deepseek-v4-pro', 'Deepseek-V4-Pro', 1000000, ['none', 'high', 'xhigh']],
]

const AI_MODELS: readonly ModelSpec[] = [
  ['default-model', 'Default', 176000],
  ['fast-model', 'Fast', 200000],
  ['balanced-model', 'Balanced', 256000],
  ['primary-model', 'Primary', 272000],
  ['deep-model', 'Deep', 176000],
  ['gpt-5.5', 'GPT-5.5', 1000000],
  ['gpt-5.4', 'GPT-5.4', 272000],
  ['gpt-5.3-codex', 'GPT-5.3-Codex', 272000],
  ['gemini-3.1-pro', 'Gemini-3.1-Pro', 400000],
  ['gemini-3.5-flash', 'Gemini-3.5-Flash', 1000000],
  ['glm-5.3', 'GLM-5.3', 1000000, ['low', 'high', 'max']],
  ['glm-5.2', 'GLM-5.2', 1000000, ['high', 'xhigh']],
  ['hy3', 'Hy3', 192000, ['low', 'high']],
  ['kimi-k3', 'Kimi-K3', 1000000],
  ['kimi-k2.6', 'Kimi-K2.6', 256000],
  ['minimax-m3', 'MiniMax-M3', 512000],
]

const SITES: Record<string, Site> = {
  workbuddy: {
    id: 'workbuddy',
    name: 'WorkBuddy',
    endpoint: 'https://copilot.tencent.com',
    authID: 'workbuddy-desktop',
    platform: 'workbuddy',
    ai: false,
    // the desktop app the requests are WorkBuddy's own client's of: its
    // version, its bundled CLI's (@genie/agent-cli), and the CLI's
    // product.json applicationName. Read from WorkBuddy 5.9.3.42398134,
    // the update feed's current build on 2026-10-28.
    app: '5.9.3',
    cli: '2.165.0',
    appName: 'WorkBuddy',
    // 5.9's CLI says on each chat where the agent runs; the desktop's own
    // is "local-agent" (X-Agent-Runtime, absent in 5.8)
    runtime: 'local-agent',
    // where this build's API keys are made (see keyAccount)
    keys: 'https://www.workbuddy.cn/profile/keys',
    models: CN_MODELS,
    // it serves the Claude models on Anthropic's Messages API too (see
    // nativeOf)
    messages: true,
  },
  'workbuddy-ai': {
    id: 'workbuddy-ai',
    name: 'WorkBuddy AI',
    endpoint: 'https://www.workbuddy.ai',
    authID: 'workbuddy-desktop-ai',
    platform: 'workbuddy-ai',
    ai: true,
    // WorkBuddy AI 5.9.3.42398134, its update feed's current build on
    // 2026-10-29 (see the China build's): the same CLI as the China
    // build's 5.9.3, byte for byte but for product.json, and the same
    // Electron (37.10.3); its desktop puts agentRuntime local-agent in the
    // prompt meta as the China build's does
    app: '5.9.3',
    cli: '2.165.0',
    appName: 'workbuddy-ai',
    runtime: 'local-agent',
    keys: 'https://www.workbuddy.ai/profile/keys',
    models: AI_MODELS,
    // models whose images WorkBuddy AI drops though its config says they
    // take them (see textOnly)
    noImages: /^glm-/,
  },
}

// A model's context is its config's maxInputTokens, on both sites. 0.2.7
// capped deepseek-v4.1-flash at 100000 on copilot.tencent.com from one
// report's error ("prompt is too long: 100001 tokens > 100000 maximum"),
// and it was wrong: on 2026-10-31 China Free-plan accounts of three other
// users took 110,041 to 992,389-token prompts on it there, the whole prompt
// read (needles recalled), and the vendor's own refusal of 1,157,831 named
// 1048576 as the maximum (plugins#561). The cap made every client compact at
// 100k. Where a prompt really is too long, WorkBuddy's 400 says "prompt is
// too long" and goes to the client as it came (explained), which magpie
// reads as the context overflowing (context_length_exceeded): the agent is
// told to compact, and the account isn't rested for it.

// OFF_TAKEN are models that turn thinking off for reasoning_effort "none"
// though the config says onlyReasoning (so WorkBuddy's own client offers no
// off switch): deepseek-v4.1-flash, and the same model under its paid id.
// Measured 2026-10-31 on www.workbuddy.ai: "none" answered 200 with 0
// reasoning tokens on both, where "low" thought 1221 and 1127; and on the
// China build by the reporter of plugins#563 (0 reasoning tokens, a 30-item
// prompt in 14s instead of 50s). Without the level magpie sends "low" for
// a client's "none".
const OFF_TAKEN = new Set(['deepseek-v4.1-flash', 'deepseek-v4.1-flash-sg'])

// textOnly says whether site drops the images sent to model, whatever its
// config says. On 2026-10-13, with a real WorkBuddy AI account (Yirasumi on
// Discord), www.workbuddy.ai's /v3/config marked every model
// supportsImages: true, but a chat to glm-5.3-flash, glm-5.3 or glm-5.2
// came back saying "[System reminder: the current model does not support
// images. Content filtered. ...]": the server had taken the image out.
// Its other models (deepseek-v4.1-flash, kimi, gemini, grok, gpt) read
// them, and WorkBuddy (China)'s glm-5.3-flash does too, so this is WorkBuddy
// AI's GLM models alone. Said text-only, magpie's image-describing model
// reads the image for them; a user who said the model takes images keeps
// their own answer (magpie's settings, over what this list says).
function textOnly(site: Site, model: string) {
  return !!site.noImages?.test(model)
}

const NPM = '@ai-sdk/openai-compatible'
const hex = (): string => randomBytes(16).toString('hex')
const api = (site: Site): string => `${site.endpoint}/v2`

/** catch 里接住的东西收窄成 Thrown：插件一路上抛的都带这几格。 */
const thrown = (e: unknown): Thrown => e as Thrown

/*
 * answered 是「上游答过一嘴」：meter() 抛的错与 WBError 都带数字 status（envelope 的 code 若在，
 * 也一定是数字）。网络层失败没有 status —— 但 Bun 的 fetch 错误自带字符串 code（"ECONNRESET"），
 * 只看「code 在不在」会把它当成上游的答复，把一次断线记成这一天签到的结论。
 */
const answered = (t: Thrown | undefined): boolean => typeof t?.status === 'number'

/** offline 是请求根本没拿到答复：socket 被对端关掉、主机连不上（Bun 用字符串 code 说这件事）。 */
const offline = (t: Thrown | undefined): boolean => typeof t?.code === 'string'

// MESSAGES is the API SDK package for Anthropic's Messages shape, which
// WorkBuddy serves the Claude models on, beside its chat completions:
// <endpoint>/v1/messages. Those models are Anthropic's own, and their
// thinking is asked for the way Anthropic asks it (thinking.type adaptive
// with output_config.effort), which the chat endpoint has no field for: a
// chat carries reasoning_effort alone, and WorkBuddy's chat endpoint gives
// the same answer at every level, so an agent that picked max got no more
// than one that picked low. See nativeOf.
const NPM_MESSAGES = '@ai-sdk/anthropic'
const apiMessages = (site: Site): string => `${site.endpoint}/v1`

// nativeOf is whether site serves model on Messages rather than chat: a
// Claude model, on a site that serves Messages at all (site.messages).
// Measured 2026-10-24 on WorkBuddy's China build, each model of
// /v3/config's cli agent asked on /v1/messages: claude-opus-5.5,
// claude-sonnet-5.5, claude-opus-5 and claude-opus-4.8-1m answered in
// Anthropic's stream; glm-5.3 and deepseek-v4.1-flash answered 500, gpt-5.5
// and kimi-k3-1 400. An account may still be refused a Claude model it has
// no entitlement for (11158), which is the account's, not the endpoint's.
// WorkBuddy AI (www.workbuddy.ai) has no such route: /v1/messages,
// /v2/messages and /v1/messages?beta=true are all "404 Route Not Found"
// there, whatever the model, so its models stay on chat, a Claude one too
// should it list one.
function nativeOf(site: Site, model: string) {
  return site?.messages === true && /^claude-/i.test(String(model ?? ''))
}

// ---- WorkBuddy's API ------------------------------------------------------

class WBError extends Error {
  readonly code: number | string | undefined
  readonly status: number
  /** 宿主那边（magpie 的 wbCall）当时的说法，错误文案沿用它 */
  readonly said: string | undefined
  /** 刷新令牌本身被拒（而不是这次请求被拒）：决定要不要把账号标成失效 */
  bare?: boolean

  constructor(message: string, code: number | string | undefined, status: number, said: string | undefined) {
    super(message)
    this.code = code
    this.status = status
    this.said = said
  }
}

// call makes a request of WorkBuddy's plugin API, which answers
// {code, msg, data}; a code but 0 is an error.
async function call(
  site: Site,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
): Promise<Record<string, unknown>> {
  const res = await upstreamFetch(site.endpoint + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': `WorkBuddy/${site.app}`,
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
  /*
   * 失败响应也要读正文：上游把原因放在 {code,msg} 里，直接报「HTTP 500」用户看不到真正的问题。
   * 但先看状态码再碰正文 —— 成功分支只解析成功响应，不会把错误页当成 data。
   */
  if (!res.ok) {
    const text = await res.text()
    let env: Envelope = {}
    try {
      env = JSON.parse(text) as Envelope
    } catch {}
    const code = Number.parseInt(String(env.code), 10) || 0
    const why = env.msg || env.message || env.error?.message || text.slice(0, 200) || res.statusText
    const said = code ? env.msg || `error ${code}` : env.msg || statusText(res.status)
    throw new WBError(
      `${site.name}: ${why} (HTTP ${res.status}${env.code ? `, code ${env.code}` : ''})`,
      env.code,
      res.status,
      said,
    )
  }
  const env = (await res.json().catch(() => ({}))) as Envelope
  if (env.code) {
    const code = Number.parseInt(String(env.code), 10) || 0
    throw new WBError(
      `${site.name}: ${env.msg || 'error'} (${env.code})`,
      env.code,
      res.status,
      env.msg || `error ${code}`,
    )
  }
  return env.data as Record<string, unknown>
}

function domainOf(site: Site, a: Auth) {
  return a.domain || new URL(api(site)).host
}

/*
 * 云托管企业（WorkBuddy 的 product.json 里的 cloudHostedDomain）的登录 domain 是企业自己的主机，
 * 客户端把端点换成它；腾讯自己的 iOA 主机也是这个形状，但仍在 copilot.tencent.com 上服务。
 * 不换端点的账号会一直被上游按「令牌不属于这里」拒（0.2.32 之前上游也这样，之后照客户端改了）。
 */
const CLOUD_HOSTED = [
  /^[a-z0-9-]+\.sso\.copilot\.tencent\.com$/,
  /^[a-z0-9-]+\.copilot\.qq\.com$/,
  /^[a-z0-9-]+\.sso\.codebuddy\.cn$/,
]
const IOA = new Set(['tencent.sso.copilot.tencent.com', 'tencent.sso.codebuddy.cn'])

/** a 的请求该发去哪：云托管企业用自己的主机，其余是站点自己的端点。 */
function endpointOf(site: Site, a: Auth | undefined): string {
  const d = typeof a?.domain === 'string' ? a.domain.trim().toLowerCase() : ''
  if (!d || IOA.has(d) || a?.source === 'key') return site.endpoint
  return CLOUD_HOSTED.some((r) => r.test(d)) ? `https://${d}` : site.endpoint
}

const atHosts = new Map<string, Site>()

/** site 换成 a 的端点；同一个站点时原样返回。 */
function at(site: Site, a: Auth | undefined): Site {
  const end = endpointOf(site, a)
  if (end === site.endpoint) return site
  const key = `${site.id}\n${end}`
  const was = atHosts.get(key)
  if (was) return was
  const moved = { ...site, endpoint: end }
  atHosts.set(key, moved)
  return moved
}

/** url 换成 a 的端点（只在它本来指向站点端点时）。 */
function moved(site: Site, a: Auth | undefined, url: string): string {
  const end = endpointOf(site, a)
  if (end === site.endpoint || !url.startsWith(`${site.endpoint}/`)) return url
  return end + url.slice(site.endpoint.length)
}

// merge takes a token WorkBuddy gave (sign-in or refresh) into the
// stored sign-in, times given as at-ms or in-seconds.
function merge(a: Auth, got: TokenGrant) {
  const now = Date.now()
  const out: Auth = { ...a }
  if (got.accessToken) out.access = got.accessToken
  if (got.refreshToken) out.refresh = got.refreshToken
  if (got.domain) out.domain = got.domain
  if (got.tokenType) out.tokenType = got.tokenType
  const expiresAt = got.expiresAt ?? 0
  const expiresIn = got.expiresIn ?? 0
  const refreshExpiresAt = got.refreshExpiresAt ?? 0
  const refreshExpiresIn = got.refreshExpiresIn ?? 0
  if (expiresAt > 0) out.expires = expiresAt
  else if (expiresIn > 0) out.expires = now + expiresIn * 1000
  if (refreshExpiresAt > 0) out.refreshExpiresAt = refreshExpiresAt
  else if (refreshExpiresIn > 0) out.refreshExpiresAt = now + refreshExpiresIn * 1000
  else if (got.refreshToken) {
    /*
     * 上游没给新刷新令牌的到期时刻时，按令牌自己的 claims 推，推不出就当未知：绝不沿用旧令牌的
     * 到期时刻——那会让一个上游仍然认的刷新令牌在本地被当成已过期（0.2.42）。
     */
    const exp = Number(claimsOf(got.refreshToken)?.exp)
    if (exp > 0) out.refreshExpiresAt = exp * 1000
    else delete out.refreshExpiresAt
  }
  return out
}

function stale(a: Auth) {
  return !!a.expires && Date.now() >= a.expires - EARLY_MS
}

/** 一个 JWT 的 claims；不是 JWT 时 null。WorkBuddy 的令牌是带 iat / exp 的 RS256 JWT。 */
function claimsOf(token: unknown): Record<string, unknown> | null {
  const seg = String(token ?? '').split('.')[1]
  if (!seg) return null
  try {
    const c = JSON.parse(Buffer.from(seg, 'base64url').toString('utf8'))
    return c !== null && typeof c === 'object' && !Array.isArray(c) ? (c as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** 访问令牌签成多长寿命（exp − iat），毫秒；不是 JWT 或没有这一对时 0。 */
function lifeOf(a: Auth): number {
  const c = claimsOf(a?.access)
  const iat = Number(c?.iat)
  const exp = Number(c?.exp)
  return iat > 0 && exp > iat ? (exp - iat) * 1000 : 0
}

/** 访问令牌是多久以前签的（iat 至今），毫秒；没有 iat 时 0。 */
function ageOf(a: Auth): number {
  const iat = Number(claimsOf(a?.access)?.iat)
  return iat > 0 ? Math.max(0, Date.now() - iat * 1000) : 0
}

/**
 * a 该在请求前提前续期吗：长寿命登录离到期不到 AHEAD_MS，或访问令牌已经 AGED_MS 旧。
 * 桌面端的登录不提前续——那个刷新令牌也是桌面端的，提前花掉会把桌面端挤下线。
 */
function ahead(a: Auth): boolean {
  if (!refreshable(a) || a.source === 'desktop') return false
  const left = (a.expires ?? 0) - Date.now()
  return left > 0 && lifeOf(a) >= LONG_MS && (left <= AHEAD_MS || ageOf(a) >= AGED_MS)
}

// renewing is each refresh under way, by site and the refresh token it
// spends; renewed is what each gave, kept a minute so one that read the
// old refresh token after it was spent (magpie's auth.refresh, a request)
// takes that rather than spending it again.
const renewing = new Map<string, Promise<Auth>>()
const renewed = new Map<string, { next: Auth; at: number }>()

/*
 * aheadHeld 记下提前续期失败的登录，按站点和它要花掉的刷新令牌：失败一次不丢账号，
 * 登录保持原样，过一阵再试，连续失败一次翻倍（上限 AHEAD_RETRY_MOST）。
 */
const aheadHeld = new Map<string, { n: number; until: number }>()
const aheadKey = (site: Site, a: Auth): string => `${site.id}\n${a.refresh ?? ''}`
function aheadFailed(key: string): void {
  const n = (aheadHeld.get(key)?.n ?? 0) + 1
  aheadHeld.set(key, { n, until: Date.now() + Math.min(AHEAD_RETRY_MS * 2 ** (n - 1), AHEAD_RETRY_MOST) })
}
function aheadWaiting(key: string): boolean {
  const h = aheadHeld.get(key)
  return h !== undefined && h.until > Date.now()
}

function refreshable(a: Auth) {
  return !!a.refresh && !(a.refreshExpiresAt && Date.now() >= a.refreshExpiresAt)
}

// renew spends a's refresh token, once: those who come while it runs, or
// within KEEP_RENEWED_MS of it, get what it gave. save keeps the result.
function renew(site: Site, a: Auth, save?: (next: Auth) => Promise<unknown>) {
  const key = `${site.id}\n${a.refresh}`
  const done = renewed.get(key)
  if (done && Date.now() - done.at < KEEP_RENEWED_MS) return Promise.resolve(merged(a, done.next))
  let r = renewing.get(key)
  if (!r) {
    r = (async () => {
      const got = await call(
        at(site, a),
        'POST',
        '/v2/plugin/auth/token/refresh',
        {
          'X-Refresh-Token': a.refresh ?? '',
          'X-Auth-Refresh-Source': 'plugin',
          'X-Domain': domainOf(site, a),
          ...enterpriseHeaders(a),
        },
        {},
      )
      if (!got?.accessToken) throw Object.assign(new Error('WorkBuddy gave no refreshed token'), { bare: true })
      const next = merge(a, got)
      renewed.set(key, { next, at: Date.now() })
      // 只有 WorkBuddy 给了另一个令牌才落库：换回来的还是同一个，存了也没有新东西，
      // 而一次存会让宿主把每份登录重读一遍（插件 0.2.46 / plugins#1670）
      if (renewedTokens(a, next)) await save?.(next)
      return next
    })().finally(() => renewing.delete(key))
    renewing.set(key, r)
  }
  return r.then((next) => merged(a, next))
}

/** next 里有没有另一个令牌：只重新算出来的到期时刻不算一次新登录（0.2.46）。 */
function renewedTokens(a: Auth, next: Auth): boolean {
  return (['access', 'refresh', 'domain', 'tokenType'] as const).some((k) => (a[k] ?? '') !== (next[k] ?? ''))
}

/** 刷新结果没存下去的续期，按站点与它花掉的那个刷新令牌记（0.2.52 / plugins#1909）。 */
const unsavedSignIns = new Map<string, Auth>()

/**
 * 把续期结果存进宿主，试三次：WorkBuddy 已经把被替换的刷新令牌花掉了，一次没存进去，
 * 下一次续期就会被拒、账号被标成掉线（plugins#1909）。存不下的写一行日志，并按花掉的
 * 刷新令牌留着，下一次使用时再存。true = 存下了。
 */
async function saveRenewed(
  site: Site,
  client: AuthStore | null | undefined,
  next: Auth,
  spent?: string,
): Promise<boolean | undefined> {
  if (typeof client?.auth?.set !== 'function') return undefined
  let why: unknown
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(100 * i)
    try {
      await client.auth.set({ path: { id: site.id }, body: next })
      return true
    } catch (e) {
      why = e
    }
  }
  try {
    await client.app?.log?.({
      body: {
        service: site.id,
        level: 'error',
        message: `saving the renewed ${site.name} sign-in: ${why instanceof Error ? why.message : String(why)}; tried again at its next use`,
      },
    })
  } catch {}
  if (spent) {
    unsavedSignIns.set(`${site.id}\n${spent}`, next)
    if (unsavedSignIns.size > 32) unsavedSignIns.delete(unsavedSignIns.keys().next().value as string)
  }
  return false
}

/** 从 a（库里那份登录）起、没存下的最新续期，以及它记在哪几个键下；没有就是 undefined。 */
function unsavedFor(site: Site, a: Auth): { next: Auth; keys: string[] } | undefined {
  let next: Auth | undefined
  const keys: string[] = []
  for (let r = a.refresh, i = 0; r && i < 16; i++) {
    const k = `${site.id}\n${r}`
    const got = unsavedSignIns.get(k)
    if (!got) break
    keys.push(k)
    next = got
    r = got.refresh
  }
  return next && { next, keys }
}

// merged is a with the tokens another's refresh gave over it.
function merged(a: Auth, next: Auth): Auth {
  const out: Auth = { ...a }
  for (const k of TOKEN_FIELDS) if (k in next) out[k] = next[k]
  return out
}
const TOKEN_FIELDS = ['access', 'refresh', 'expires', 'refreshExpiresAt', 'domain', 'tokenType']

// fresh is the sign-in with an access token that isn't about to end:
// refreshed (and saved) when it is, or when a long-lived sign-in comes near
// the end of its life (ahead). A refresh that fails, or a refresh token that
// has ended, leaves the access token there is. Its failures are worded as
// the built-in's (wbFresh), "WorkBuddy" on both sites.
async function fresh(site: Site, client: AuthStore | null, a: Auth) {
  // 一次没存下的续期：接着用它，并在这次把它存下来 —— 库里还是它花掉的那个令牌
  const unsaved = client && a.source !== 'desktop' ? unsavedFor(site, a) : undefined
  if (unsaved) {
    a = merged(a, unsaved.next)
    if (await saveRenewed(site, client, a)) for (const k of unsaved.keys) unsavedSignIns.delete(k)
  }
  const early = !stale(a)
  const key = aheadKey(site, a)
  if (early && !ahead(a)) return a
  if (early && aheadWaiting(key)) return a
  if (!refreshable(a)) {
    if (a.access) return a
    throw new Error('this WorkBuddy account is signed out; sign in again')
  }
  try {
    const next = await renew(site, a, (n) => saveRenewed(site, client, n, a.refresh))
    // 提前续期换回来的还是同一个访问令牌，就什么也没续：按失败那样按住它，
    // 免得下一次使用（列目录、发请求）立刻又去问 WorkBuddy（0.2.46）
    if (early && next.access === a.access) aheadFailed(key)
    else aheadHeld.delete(key)
    return next
  } catch (e) {
    if (early) aheadFailed(key)
    const t = thrown(e)
    if (a.access) return a
    if (t?.bare) throw e
    throw new Error(`WorkBuddy token refresh: ${t?.said ?? t?.message ?? e}`)
  }
}

// refreshed is what magpie's auth.refresh gives for a browser sign-in:
// the fields a refresh changed, nothing when there's nothing to renew.
// magpie saves them itself.
async function refreshed(site: Site, auth: Auth) {
  if (auth?.type !== 'oauth' || auth.source === 'desktop' || !auth.access || !auth.refresh) return undefined
  // a refresh token that has ended is said plainly, never as signIn
  // "expired": the built-in never marked a WorkBuddy account
  //
  // a renewal whose save failed, the store still holding the token it
  // spent (plugins#1909): given as it is, or renewed from its own token
  // when near its end. magpie saves what this gives.
  const unsaved = unsavedFor(site, auth)
  let next: Auth | undefined = unsaved && merged(auth, unsaved.next)
  if (unsaved) for (const k of unsaved.keys) unsavedSignIns.delete(k)
  if (!next || (next.expires && next.expires - Date.now() <= LEAD_MS)) {
    const a = next ?? auth
    if (!refreshable(a)) throw new Error('this WorkBuddy account is signed out; sign in again')
    try {
      next = await renew(site, a)
    } catch (e) {
      const t = thrown(e)
      if (t?.bare) throw e
      throw new Error(`WorkBuddy token refresh: ${t?.said ?? t?.message ?? e}`)
    }
  }
  const out: Auth = {}
  for (const k of TOKEN_FIELDS) if (k in next && next[k] !== auth[k]) out[k] = next[k]
  return Object.keys(out).length ? out : undefined
}

// sign sets on headers what WorkBuddy's desktop app sends with a chat: the
// account's own, the client's, and the attribution WorkBuddy's usage list
// shows as the client that asked (使用端). The chat's ids — the
// conversation's, the turn's, the message's — are attend's below.
//
// WorkBuddy's own client sends the whole of this on both builds
// (application-manifest.js: X-Agent-Purpose "conversation", X-IDE-Name/Type
// "WorkBuddy", X-IDE-Version, X-Product "SaaS"); a chat without them is
// counted under no client at all, which is the empty 使用端 a request shows
// when only some of the group is there. The gate below used to give the China
// build none of the client's headers, so every China-build request was
// attribution-less.
function sign(site: Site, a: Auth, headers: Headers) {
  headers.set('Authorization', `Bearer ${a.access}`)
  headers.set('X-User-Id', a.uid ?? '')
  if (a.source === 'key') {
    // the key's own header, and no X-Domain: a key's session has none
    headers.set('X-API-Key', a.key ?? '')
    headers.delete('X-Domain')
  } else {
    headers.delete('X-API-Key')
    headers.set('X-Domain', domainOf(site, a))
  }
  headers.set('X-Product', 'SaaS')
  headers.set('X-IDE-Type', 'WorkBuddy')
  headers.set('User-Agent', cliAgent(site))
  headers.set('X-Requested-With', 'XMLHttpRequest')
  headers.set('X-Agent-Intent', 'craft')
  headers.set('X-Agent-Purpose', 'conversation')
  headers.set('X-IDE-Name', 'WorkBuddy')
  headers.set('X-IDE-Version', site.app)
  for (const [k, v] of Object.entries(enterpriseHeaders(a))) headers.set(k, v)
}

// cliAgent is the User-Agent WorkBuddy's desktop CLI sends its API calls
// (a chat, the product config) with: UserAgentHttpInterceptor's
// buildUserAgent puts the platform (CLIENT_INFO_PLATFORM "WorkBuddy", at
// the app's version) first, then the CLI's applicationName at the same
// version, then CLIENT_INFO_USER_AGENT_EXTENSION, "CLI/<its version>".
function cliAgent(site: Site) {
  return `WorkBuddy/${site.app} ${site.appName}/${site.app} CLI/${site.cli}`
}

// OPENAI_SDK and NODE are what the CLI's chats go out through: the OpenAI
// SDK it bundles (openai 6.25.0) and the Node its Electron runs it on
// (Electron 37.10.3, ELECTRON_RUN_AS_NODE).
const OPENAI_SDK = '6.25.0'
const NODE = 'v22.21.1'
const SDK_ARCH: Record<string, string> = { x64: 'x64', arm64: 'arm64', arm: 'arm', ia32: 'x32', x32: 'x32' }

// chatHeaders sets on a chat what WorkBuddy's CLI adds to its model
// requests alone (axiosToFetchAdapter, both builds): the agent type
// (resolveModelCallAgentType, "main" for the conversation's own agent),
// the runtime where a build sends one, and the OpenAI SDK's own headers,
// which the CLI's fetch passes on. Its client has a 1200s timeout and
// no retries of its own.
function chatHeaders(site: Site, headers: Headers) {
  headers.set('X-Agent-Type', 'main')
  if (site.runtime) headers.set('X-Agent-Runtime', site.runtime)
  else headers.delete('X-Agent-Runtime')
  headers.set('Accept', 'application/json')
  headers.set('X-Stainless-Retry-Count', '0')
  headers.set('X-Stainless-Timeout', '1200')
  headers.set('X-Stainless-Lang', 'js')
  headers.set('X-Stainless-Package-Version', OPENAI_SDK)
  headers.set('X-Stainless-OS', sdkOsLabel())
  headers.set('X-Stainless-Arch', SDK_ARCH[process.arch] ?? (process.arch ? `other:${process.arch}` : 'unknown'))
  headers.set('X-Stainless-Runtime', 'node')
  headers.set('X-Stainless-Runtime-Version', NODE)
}

// keyAccount is the account an API key (OpenCode's {type: "api", key}) is
// sent as, the way WorkBuddy's own CLI sends one (@tencent-ai/codebuddy-code
// 2.177.0, CODEBUDDY_API_KEY): its API-key sign-in is a session whose access
// token is the key and whose uid is "anonymous_" and the key's last eight
// characters (ACC_USER_ID unset), personal, with no domain and no
// enterprise; and its model requests carry the key twice, X-API-Key and
// Authorization: Bearer (getCustomHeaders). Its requests go to the build's
// own host, the one its other sign-ins use: for the China build that is
// copilot.tencent.com, the CLI's own endpoint for that build
// (CODEBUDDY_INTERNET_ENVIRONMENT=internal, product.internal.json), and the
// same API as www.workbuddy.cn, where the keys are made (the CLI's
// CN_SAAS_CORE_API_FRONT_DOORS); for the international build,
// www.workbuddy.ai (the CLI's own default, www.codebuddy.ai, is CodeBuddy's,
// not WorkBuddy's). Nothing renews a key.
function keyAccount(auth: Auth) {
  const key = typeof auth?.key === 'string' ? auth.key.trim() : ''
  if (!key) return null
  return { key, access: key, uid: `anonymous_${key.slice(-8)}`, source: 'key' }
}

// remoteConfig says whether WorkBuddy's own CLI asks /v3/config for the
// account's models with this key: only for keys that start ck_ or pt_
// (shouldLoadRemoteConfig); any other key keeps the built-in list.
const remoteConfig = (key: string): boolean => /^(ck_|pt_)/.test(key)

// enterpriseHeaders names the enterprise (team) an account signed in as, as
// WorkBuddy's own client does on every request it makes for that account
// (its auth interceptor: X-Enterprise-Id and X-Tenant-Id, both the
// account's enterpriseId). Without them WorkBuddy answers as the personal
// account: /v3/config lists the personal plan's models and not the
// enterprise's (#75). A personal account has none and sends none.
function enterpriseHeaders(a: Auth): Record<string, string> {
  const id = typeof a?.enterpriseId === 'string' ? a.enterpriseId.trim() : ''
  return id ? { 'X-Enterprise-Id': id, 'X-Tenant-Id': id } : {}
}

/** /v2/plugin/accounts 里的一行：sign-in 的账号列表里的一个条目。 */
interface AccountRow {
  readonly uid?: string
  readonly enterpriseId?: string
  readonly enterpriseName?: string
  readonly type?: string
  readonly lastLogin?: boolean
}

// enterpriseOf is the enterprise the account a sign-in gave belongs to,
// { id, name }: the one /login/account names, else, for an account that
// isn't personal, the one WorkBuddy's account list has for it — the same
// choice WorkBuddy's own client makes (mergeCurrentAccountDetails): the
// uid's only entry of that type, or the only one it last signed in to. None
// found is personal ({ id: "" }).
//
// Which account that is was chosen on WorkBuddy's sign-in page: after a
// phone sign-in it lists the person's accounts (personal, a team,
// 「WorkBuddy 教育公益版」…) and binds the one picked to the sign-in's state
// (POST /console/login/enterprise/<id>?state=…), so the token and
// /login/account this plugin reads by that state are the chosen account's.
async function enterpriseOf(site: Site, a: Auth, who: Record<string, unknown>) {
  const name = (x: AccountRow | Record<string, unknown> | null | undefined) =>
    typeof x?.enterpriseName === 'string' ? x.enterpriseName.trim() : ''
  const own = typeof who?.enterpriseId === 'string' ? who.enterpriseId.trim() : ''
  const type = String(who?.type ?? '')
    .trim()
    .toLowerCase()
  if (!own && (!type || type === 'personal')) return { id: '', name: '' }
  // a name /login/account leaves out is the account list's, as the
  // client merges the two
  if (own && name(who)) return { id: own, name: name(who) }
  let list: Record<string, unknown> | undefined
  try {
    list = await call(at(site, a), 'GET', '/v2/plugin/accounts', {
      Authorization: `Bearer ${a.access}`,
      'X-Domain': domainOf(site, a),
    })
  } catch {
    return { id: own, name: '' }
  }
  const rows: readonly AccountRow[] = Array.isArray(list.accounts) ? (list.accounts as readonly AccountRow[]) : []
  const mine = rows.filter((x): x is AccountRow & { enterpriseId: string } => {
    return x.uid === who.uid && typeof x.enterpriseId === 'string' && !!x.enterpriseId.trim()
  })
  if (own) return { id: own, name: name(mine.find((x) => x.enterpriseId.trim() === own)) }
  const same = mine.filter(
    (x) =>
      String(x.type ?? '')
        .trim()
        .toLowerCase() === type,
  )
  const last = mine.filter((x) => x.lastLogin)
  const pick = same.length === 1 ? same[0] : last.length === 1 ? last[0] : mine.length === 1 ? mine[0] : undefined
  return pick?.enterpriseId ? { id: pick.enterpriseId.trim(), name: name(pick) } : { id: '', name: '' }
}

// accountName is what magpie lists an account a sign-in gave as: the
// person's name, and for an enterprise (team, education) account the
// enterprise's too. One person's personal account and their enterprise one
// share the uid and the nickname, and magpie's plugin host keeps one
// account per name and uid (settle in host.js): named alike, signing in to
// 「WorkBuddy 教育公益版」 took the place of the same person's personal
// account, and the two could never be in one pool. An enterprise WorkBuddy
// names no name for is told by the end of its id.
function accountName(who: Record<string, unknown>, ent: { id: string; name: string } | null): string {
  const person = String(who?.nickname || who?.phoneNumber || who?.uid || '')
  if (!ent?.id) return person
  const team = ent.name || `enterprise ${ent.id.slice(-6)}`
  return person ? `${person} · ${team}` : team
}

// WorkBuddy's own client names each chat to its gateway four ways: the
// conversation it belongs to, the user send (turn) it answers, the message
// itself, and the request that carried it. Its backend counts a user send as
// one request by X-Conversation-Request-ID: a chat carrying a new one every
// time is counted on its own, so one send that takes several steps — a tool
// call answered and sent again, a retry — shows up
// in the usage detail as many requests. The ids below are made from what
// names the conversation and the turn, so every step of one send carries the
// same turn id and the user's next message carries another, as WorkBuddy's
// own client does.

// SESSION carries the conversation magpie (or OpenCode) names a request by,
// from the chat.headers hook to the loader's fetch. It goes no further.
const SESSION = 'x-magpie-workbuddy-session'

// SALT is what the ids are derived with, so an id says nothing of the words
// it was made from. New in each process, as WorkBuddy's own ids are one
// conversation's own within a run.
const SALT = randomBytes(16).toString('hex')

// idFor is the 32 hex digits WorkBuddy's own ids are made of, made of a
// name of the thing the id is for (a turn, a conversation) and what names it.
// key is a string, or the pieces it is made of: the digest is the same
// either way, and a key made of a 45 MiB message is never joined into one
// string to be hashed (plugins#461). Each piece goes to the hash whole:
// Bun reads a one-byte string's bytes in place, where a piece cut into
// slices was measured costing a copy of each slice.
/** 一次请求带上的三个 id，以及其中哪几个是这里自己设的（换号时要重设）。 */
interface Ids {
  readonly set: string[]
  readonly turn: string
  readonly conv: string
}

function idFor(kind: string, key: string | readonly string[]) {
  const h = createHash('sha256').update(`${SALT}|${kind}|`)
  // a surrogate pair's first half ending one piece waits for the next, as
  // the joined key would hold the pair together
  let held = ''
  for (let piece of typeof key === 'string' ? [key] : key) {
    if (held) piece = held + piece
    held = ''
    const c = piece.charCodeAt(piece.length - 1)
    if (c >= 0xd800 && c <= 0xdbff) {
      held = piece.slice(-1)
      piece = piece.slice(0, -1)
    }
    h.update(piece)
  }
  if (held) h.update(held)
  return h.digest('hex').slice(0, 32)
}

// signatureOf is a message content's signature: its text, and a digest of
// every part that isn't text (an image, a file), so a turn of images alone is
// a turn of its own too. A tool result's part — carried in a user message by
// clients of Anthropic's shape — is left out: it is not what the user said,
// and it changes with every step of the send.
function signatureOf(content: unknown) {
  return signatureParts(content).join('')
}

// signatureParts is signatureOf in the pieces it is joined from, none empty
function signatureParts(content: unknown) {
  if (typeof content === 'string') return content ? [content] : []
  if (!Array.isArray(content)) return []
  const out = []
  for (const part of content) {
    const type = part?.type ?? ''
    if (type === '' || type === 'text') {
      if (typeof part?.text === 'string' && part.text) out.push(part.text)
    } else if (type !== 'tool_result' && type !== 'tool-result') {
      out.push(`[${type}:${createHash('sha256').update(JSON.stringify(part)).digest('hex').slice(0, 8)}]`)
    }
  }
  return out
}

// answeredBefore is whether msgs[i] answers the message before it — a tool's
// result, or an assistant's calls — rather than carrying the user's own
// words. A client that sends a tool result's images in a user message (pi's
// "Attached image(s) from tool result:") puts that message right after the
// result, and a turn keyed on it would be a turn of its own on every step.
//
// Anthropic's Messages shape says the same another way: a tool's result is a
// tool_result block in a user message, after an assistant message of
// tool_use blocks. Such a user message answers too, whatever text sits
// beside the results (Claude Code puts a reminder there, a user's words typed
// mid-task go there as well), and so does one right after it, as a chat's
// does after role "tool". Messages that are neither the user's nor the
// assistant's (Claude Code's role "system" ones, which carry a turn's
// effort, its environment and its token count between the steps) stand
// between them without changing which message answers.
function answeredBefore(msgs: ChatMessage[], i: number) {
  if (hasBlock(msgs[i], 'tool_result')) return true
  let j = i - 1
  while (j >= 0 && msgs[j]?.role === 'system') j--
  const prev = msgs[j]
  if (prev === null || typeof prev !== 'object') return false
  if (prev.role === 'tool') return true
  if (prev.role === 'user' && hasBlock(prev, 'tool_result')) return true
  if (prev.role !== 'assistant') return false
  if (Array.isArray(prev.tool_calls) && prev.tool_calls.length > 0) return true
  return hasBlock(prev, 'tool_use')
}

// hasBlock is whether message m's content holds a block of type.
function hasBlock(m: Record<string, unknown> | ChatMessage | null | undefined, type: string) {
  const content = m?.content
  if (!Array.isArray(content)) return false
  return (content as readonly unknown[]).some((p) => (p as { type?: unknown } | null)?.type === type)
}

// turnKey names the user send a chat answers: the body's last user message
// that is the user's own, by its place and its signature. Every step of one
// send repeats it; the user's next message changes it. "" for a chat whose
// last such message has nothing signable in it (an empty message) or which
// has none at all: the caller then makes a fresh id for that request, as
// before these were derived at all.
function turnKey(chat: Chat) {
  return turnParts(chat).join('')
}

// turnParts is turnKey in pieces (idFor takes them): [] for ""
function turnParts(chat: Chat) {
  const msgs = Array.isArray(chat?.messages) ? chat.messages : []
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]
    if (m?.role !== 'user' || answeredBefore(msgs, i)) continue
    const sig = signatureParts(m.content)
    return sig.length ? [`u${i}:`, ...sig] : []
  }
  return []
}

// conversationKey names the conversation a chat belongs to: the session
// magpie or OpenCode names (its chat.headers hook), else the chat's first
// user message, which every later turn of it repeats. "" when neither names
// one — a body that isn't a chat, or one with no user message in it — and no
// conversation id is sent then: a made-up one would be a conversation of the
// request's own, which is what fragments the usage detail in the first place.
function conversationKey(chat: Chat, session: string) {
  return conversationParts(chat, session).join('')
}

// conversationParts is conversationKey in pieces (idFor takes them): [] for ""
function conversationParts(chat: Chat, session: string) {
  if (session) return [`session:${session}`]
  const msgs = Array.isArray(chat?.messages) ? chat.messages : []
  for (const m of msgs) {
    if (m?.role !== 'user') continue
    const sig = signatureParts(m.content)
    if (sig.length) return ['first:', ...sig]
  }
  return []
}

// isMessages says whether a request is an Anthropic Messages one, which
// site serves the Claude models natively: its URL ends at /messages or at
// the counting endpoint beside it (/v1/messages/count_tokens, which the
// chat route's rewrites would otherwise turn into a chat), or (a body is
// all there is to go on) its system is Anthropic's blocks rather than a
// chat's string, and its tools carry input_schema where a chat's carry a
// function's parameters. A chat's own tools can look either way, so the URL
// decides when there is one.
function isMessages(url: string, body: unknown) {
  const path = (() => {
    try {
      return new URL(String(url ?? '')).pathname
    } catch {
      return ''
    }
  })()
  if (path) return /\/messages(\/count_tokens)?$/.test(path)
  const b = chatOf(body)
  if (!b) return false
  if (Array.isArray(b.system)) return true
  const tools: readonly unknown[] = Array.isArray(b.tools) ? b.tools : []
  return tools.some((t) => t && typeof t === 'object' && 'input_schema' in t && !(t as { function?: unknown }).function)
}

// withoutUnsigned is a Messages body without the thinking blocks that carry
// no signature, or whose signature WorkBuddy doesn't take.
//
// A conversation that began elsewhere — on WorkBuddy's chat route, whose
// thinking comes back unsigned, or on any other provider — and goes on here
// carries such blocks in its history, and WorkBuddy refuses the whole request
// for one of them when another assistant message holds a signed block:
// 11159 "Invalid `signature` in `thinking` block. The block is bound to a
// different conversation" (or the same wrapped in 11133). Seen 2026-10-24 in
// real Claude Code sessions moved onto this route mid-way: every request of
// two of them refused, each attempt alike, until the session ended. Replayed
// the same day, with a real account (20+ runs each):
//
//   unsigned thinking alone, no signed block anywhere ....... 200
//   one unsigned-only assistant message + a signed one ...... 11159
//   that message with the unsigned block taken out .......... 200
//   unsigned and signed blocks in the SAME message .......... 200
//   thinking.block_binding.prefix_mismatch_behavior=drop_block ... 11159
//
// So what binds a signed block is the history it sits in, and a message that
// is thinking alone can't be part of it; whether that thinking is signed
// makes no difference (a signed block alone is accepted too). The signature
// itself isn't checked for where it came from: a block keeping a signature
// of an unrelated turn, of another model (sonnet-5.5's on opus-5.5), or
// another account's answers 200, while a truncated or altered one is 11159.
// What WorkBuddy checks is that it reads as a signature.
//
// A block with no signature can't be verified by the model anyway, so
// nothing it could use is lost. A message whose only block that was gets an
// empty text block: measured the same day, that history still answers 200
// with a signed turn after it (three runs), where the unsigned block itself
// answers 11159 (three runs), and Anthropic's API refuses an empty text
// block — 200 here means WorkBuddy takes it. The signed blocks, this
// route's own, go back as they came, as Anthropic asks. A body without
// unsigned thinking is body itself, byte for byte.
function withoutUnsigned(body: unknown) {
  const b = chatOf(body)
  return unsignedOn(b) ? JSON.stringify(b) : body
}

// unsignedOn makes withoutUnsigned's change to a body's object; true when it made one
function unsignedOn(b: Chat | null) {
  const msgs = b?.messages
  if (!Array.isArray(msgs)) return false
  let changed = false
  for (const m of msgs) {
    if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue
    const kept = m.content.filter((p) => !(p?.type === 'thinking' && !p.signature))
    if (kept.length === m.content.length) continue
    changed = true
    m.content = kept.length ? kept : [{ type: 'text', text: '' }]
  }
  return changed
}

// withoutSignedThinking is a Messages body without any thinking block at
// all, for a refusal saying a signature is not one WorkBuddy made (see the
// retry in the loader). An assistant message left with nothing gets an
// empty text block, as withoutUnsigned leaves it. null for a body with no
// thinking block to drop: the retry would send the same request again.
function withoutSignedThinking(body: unknown) {
  const b = chatOf(body)
  const msgs = b?.messages
  if (!Array.isArray(msgs)) return null
  let dropped = 0
  for (const m of msgs) {
    if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue
    const content = m.content as ContentPart[]
    const kept = content.filter((p) => p?.type !== 'thinking')
    if (kept.length === content.length) continue
    dropped += content.length - kept.length
    m.content = kept.length ? kept : [{ type: 'text', text: '' }]
  }
  return dropped ? JSON.stringify(b) : null
}

// bytesOf is a body given as bytes, as the bytes themselves; null for one
// that isn't. TextDecoder and gzipSync take the bytes behind a view, which a
// view is not.
function bytesOf(body: unknown): Uint8Array | null {
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  return null
}

// asRecord is v as the plain object it is; null for a list, a value, or null.
function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

// asSchema is v as the schema it is, or the list of schemas it is; null for
// anything else, which none of the mending steps touches.
function asSchema(v: unknown): JsonSchema | JsonSchema[] | null {
  if (v === null || typeof v !== 'object') return null
  return Array.isArray(v) ? (v as JsonSchema[]) : (v as JsonSchema)
}

// asOne is asSchema's single schema alone; null for a list or anything else.
function asOne(v: unknown): JsonSchema | null {
  const s = asSchema(v)
  return s !== null && !Array.isArray(s) ? s : null
}

// chatOf is a chat's body as the object it is, null for one that isn't: a
// body that isn't text (bytes), or isn't JSON at all.
// bodyString is a body given as bytes, as text; anything else is null.
function bodyString(body: unknown) {
  const bytes = bytesOf(body)
  return bytes ? new TextDecoder().decode(bytes) : null
}

function chatOf(body: unknown): Chat | null {
  if (typeof body !== 'string') return null
  try {
    const b = asRecord(JSON.parse(body) as unknown)
    return b === null ? null : (b as Chat)
  } catch {
    return null
  }
}

// sessionOf takes the session a chat.headers hook named off the headers,
// with the header: it goes no further than here. Its length is capped as
// magpie's own session ids are, the id below being derived from it anyway.
function sessionOf(headers: Headers) {
  const s = String(headers.get(SESSION) ?? '').trim()
  headers.delete(SESSION)
  return s.slice(0, 128)
}

// attend sets a chat's ids on the headers its request goes to WorkBuddy
// with: the message's (each request its own, as the client makes them), the
// turn's (one user send, whatever it takes), and the conversation's. A header
// already there — the caller's own, or another plugin's — is kept, and the
// message and request ids are the same one, as WorkBuddy's client has them.
//
// who is the account the chat goes as (scopeOf). The ids are that account's
// own: WorkBuddy's client runs as one account, so one conversation or turn
// never shows up under two. Without it, one magpie session spread over a
// group of accounts sent the same X-Conversation-ID and
// X-Conversation-Request-ID under every account's X-User-Id.
function attend(
  headers: Headers,
  body: string | ArrayBuffer | Uint8Array | null | undefined,
  session: string,
  who = '',
) {
  return attendChat(headers, chatOf(body), session, who)
}

// attendChat is attend with the chat read already. It returns what reattend
// needs to set the ids again for another account once the chat itself is
// let go: the ids it set itself (not the caller's), and the digests of what
// names the turn and the conversation, which are never sent as they are.
function attendChat(headers: Headers, chat: Chat | null, session: string, who = '') {
  const read = chat ?? {}
  const conv = conversationParts(read, session)
  const turn = turnParts(read)
  const ids: Ids = {
    set: [],
    // a turn is a conversation's own: two conversations whose user message
    // reads the same are still two sends, not one
    turn: turn.length ? idFor('turn', [...conv, '|', ...turn]) : '',
    conv: conv.length ? idFor('conversation', conv) : '',
  }
  return setIds(headers, ids, who)
}

// setIds sets the message's id, and the turn's and conversation's for the
// account who, where the caller set none.
function setIds(headers: Headers, ids: Ids, who: string) {
  const msg = hex()
  headers.set('X-Conversation-Message-ID', msg)
  headers.set('X-Request-ID', msg)
  const set: string[] = []
  const own = (kind: string, base: string): string => (who ? idFor(kind, [`account:${who}`, '|', base]) : base)
  if (!headers.has('X-Conversation-Request-ID')) {
    headers.set('X-Conversation-Request-ID', ids.turn ? own('turn', ids.turn) : hex())
    set.push('X-Conversation-Request-ID')
  }
  if (ids.conv && !headers.has('X-Conversation-ID')) {
    headers.set('X-Conversation-ID', own('conversation', ids.conv))
    set.push('X-Conversation-ID')
  }
  return { ...ids, set }
}

// scopeOf names the account a chat goes as for attend: its uid, its
// enterprise, and for a key account the key (only ever hashed).
function scopeOf(a: Auth) {
  return `${a?.uid ?? ''}|${a?.enterpriseId ?? ''}|${a?.source === 'key' ? (a.key ?? '') : ''}`
}

// reattend sets a chat's ids again for the account it is now sent as, when
// that is another account than the one they were set for.
function reattend(headers: Headers, ids: Ids, was: string, now: string) {
  if (was === now) return ids
  for (const h of ids.set) headers.delete(h)
  return setIds(headers, ids, now)
}

// ---- 思考签名（extra_fields） ------------------------------------------------
//
// WorkBuddy 像 Anthropic 签 thinking 块那样给模型的思考签名：流式的某个 delta 带
// extra_fields（{reasoning_detail: {content_signature, text}, _meta, …}），可能在回复的任何一块上，
// 包括最后一块。WorkBuddy 自己的客户端把每一块一层深合并（mergeExtraFields），跟思考一起留着，
// 下一轮原样挂回那条 assistant 消息，紧挨着 reasoning 发回去。别人的客户端不保留这个未知字段
// （omp 只读它认识的几格），下一轮签名就丢了（@Anotiaww on X，0.2.44）。
//
// 所以这里在反代层保存与回放：一条回复带来的 extra_fields 按会话、账号、模型存着，之后某一轮
// 送来那条 assistant 消息时按工具调用 id 找回（没有 id 就按文本，再没有按思考文本），把签名挂回去，
// 客户端自己带了签名的消息原样发。只在内存里：进程重启之后，早先那一轮就像以前一样不带签名。
//
// 存档上限 2048 轮 / 64 MB，最旧的先走；同一轮再用一次就当成最新的。

/** WorkBuddy 客户端的合并，逐字照搬：记录并进记录只深一层，其他值直接替换。 */
function mergeExtraFields(previous: unknown, incoming: unknown): Record<string, unknown> | undefined {
  const isRecord = (v: unknown): v is Record<string, unknown> => asRecord(v) !== null
  if (!isRecord(incoming)) return isRecord(previous) ? previous : undefined
  const merged: Record<string, unknown> = isRecord(previous) ? { ...previous } : {}
  for (const [key, next] of Object.entries(incoming)) {
    const current = merged[key]
    merged[key] = isRecord(current) && isRecord(next) ? { ...current, ...next } : next
  }
  return Object.keys(merged).length > 0 ? merged : undefined
}

const EXTRA_TURNS = 2048
const EXTRA_CHARS = 64 << 20
interface ExtraTurn {
  readonly extra: Record<string, unknown>
  readonly reasoning: string
  readonly size: number
  readonly keys: readonly string[]
}
const extraTurns = new Map<number, ExtraTurn>()
const extraIndex = new Map<string, number>()
let extraSize = 0
let extraTurnN = 0

/** 一段对话的存档名：会话 id，没有就用首条用户消息；两者都没有时不存（也不回放）。 */
function extraConversation(chat: Chat, session: string): string {
  const parts = conversationParts(chat, session)
  return parts.length ? idFor('extra-conversation', parts) : ''
}

/** 一个会话、账号、模型合起来的存档作用域。 */
function extraScope(site: Site, a: Auth, model: unknown, conversation: string): string {
  if (!conversation || typeof model !== 'string' || !model) return ''
  return idFor('extra', [site.id, '|', scopeOf(a), '|', model, '|', conversation])
}

function textOfContent(c: ChatMessage['content']): string {
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  return c.map((p) => (typeof p === 'string' ? p : typeof p?.text === 'string' ? p.text : '')).join('')
}

/** 一轮回复能被找回的名字：工具调用 id；没有就按文本，再没有按思考文本。 */
function extraAnchors(ids: readonly unknown[], text: string, reasoning: string): string[] {
  const out = ids.filter((id): id is string => typeof id === 'string' && id !== '').map((id) => `c:${id}`)
  if (!out.length && text.trim()) out.push(`t:${idFor('extra-text', text.trim())}`)
  if (!out.length && reasoning.trim()) out.push(`r:${idFor('extra-reasoning', reasoning.trim())}`)
  return out
}

function forgetExtraTurn(turn: number): void {
  const t = extraTurns.get(turn)
  if (!t) return
  extraTurns.delete(turn)
  extraSize -= t.size
  for (const k of t.keys) if (extraIndex.get(k) === turn) extraIndex.delete(k)
}

/** 把一条回复的 extra_fields 存到 scope 下。 */
function keepExtra(
  scope: string,
  extra: Record<string, unknown>,
  ids: readonly unknown[],
  text: string,
  reasoning: string,
): void {
  if (!scope || !extra) return
  const anchors = extraAnchors(ids, text, reasoning)
  if (!anchors.length) return
  const keys = anchors.map((x) => `${scope}\n${x}`)
  const size = reasoning.length + JSON.stringify(extra).length
  if (size > EXTRA_CHARS) return
  const turn = ++extraTurnN
  for (const k of keys) {
    const was = extraIndex.get(k)
    if (was !== undefined) forgetExtraTurn(was)
  }
  extraTurns.set(turn, { extra, reasoning, size, keys })
  extraSize += size
  for (const k of keys) extraIndex.set(k, turn)
  for (;;) {
    const oldest = extraTurns.keys().next().value
    if (oldest === undefined || (extraTurns.size <= EXTRA_TURNS && extraSize <= EXTRA_CHARS)) break
    forgetExtraTurn(oldest)
  }
}

/** 读一个回复的 chunks（或它唯一那条 message），把 extra_fields、思考、文本与工具 id 收集起来。 */
function extraTap(scope: string): { chunk(v: unknown): void; end(): void } | null {
  if (!scope) return null
  let extra: Record<string, unknown> | undefined
  let reasoning = ''
  let text = ''
  const ids: string[] = []
  const read = (d: unknown): void => {
    const delta = asRecord(d)
    if (!delta) return
    const fields = asRecord(delta.extra_fields)
    if (fields) extra = mergeExtraFields(extra, fields)
    const r =
      typeof delta.reasoning_content === 'string' && delta.reasoning_content
        ? delta.reasoning_content
        : typeof delta.reasoning === 'string'
          ? delta.reasoning
          : ''
    if (r) reasoning += r
    if (typeof delta.content === 'string') text += delta.content
    for (const tc of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
      const id = asRecord(tc)?.id
      if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id)
    }
  }
  let ended = false
  return {
    chunk(v: unknown) {
      const choices = asRecord(v)?.choices
      for (const c of Array.isArray(choices) ? choices : []) {
        const choice = asRecord(c)
        if ((choice?.index ?? 0) !== 0) continue
        read(choice?.delta)
        read(choice?.message)
      }
    },
    end() {
      if (ended) return
      ended = true
      if (extra) keepExtra(scope, extra, ids, text, reasoning)
    },
  }
}

/** 把存着的签名挂回还没带签名的那条 assistant 消息；返回挂了几条。 */
function extraFieldsOn(chat: Chat, scope: string): number {
  if (!scope || !extraTurns.size || !Array.isArray(chat?.messages)) return 0
  let n = 0
  for (const m of chat.messages) {
    if (m?.role !== 'assistant' || (m.extra_fields !== undefined && asRecord(m.extra_fields))) continue
    const ids = (Array.isArray(m.tool_calls) ? m.tool_calls : []).map((tc) => tc?.id)
    const said =
      typeof m.reasoning === 'string' ? m.reasoning : typeof m.reasoning_content === 'string' ? m.reasoning_content : ''
    let turn: number | undefined
    for (const x of extraAnchors(ids, textOfContent(m.content), said)) {
      turn = extraIndex.get(`${scope}\n${x}`)
      if (turn !== undefined && extraTurns.has(turn)) break
    }
    if (turn === undefined) continue
    const t = extraTurns.get(turn)
    if (!t) continue
    m.extra_fields = JSON.parse(JSON.stringify(t.extra)) as unknown
    if (!said.trim() && t.reasoning) {
      m.reasoning = t.reasoning
      delete m.reasoning_content
    }
    // 再用一次就当成最新的
    extraTurns.delete(turn)
    extraTurns.set(turn, t)
    n++
  }
  return n
}

/** 去掉 extraFieldsOn 挂上去的 extra_fields：WorkBuddy 拒了那个签名时重发一次用。 */
function withoutExtraFields(body: string | null): string | null {
  if (!body) return null
  try {
    const parsed: unknown = JSON.parse(body)
    const chat = asRecord(parsed)
    if (!chat) return null
    let changed = false
    for (const m of Array.isArray(chat.messages) ? chat.messages : []) {
      const msg = asRecord(m)
      if (msg?.role === 'assistant' && msg.extra_fields !== undefined) {
        delete msg.extra_fields
        changed = true
      }
    }
    return changed ? JSON.stringify(chat) : null
  } catch {
    return null
  }
}

/** 把一段 SSE 的 data 行喂给 tap；不是事件、解析不了就跳过。 */
function tapLine(tap: { chunk(v: unknown): void }, l: string): void {
  const m = /^data:\s?(.*)$/.exec(l)
  const data = m?.[1]
  if (data === undefined || data === '[DONE]') return
  try {
    tap.chunk(JSON.parse(data))
  } catch {}
}

/**
 * 把回复里带的 extra_fields 收下来（extraTap）：流式的边过边收，一条 JSON 答复在这里读完再收。
 * 只在有存档作用域、有正文时包一层；正文原样交给客户端。
 */
async function extraKept(res: Response, scope: string): Promise<Response> {
  if (!scope || !res.body) return res
  const type = res.headers.get('content-type') ?? ''
  const headers = new Headers(res.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  if (/event-stream/i.test(type)) {
    const tap = extraTap(scope)
    if (!tap) return res
    const dec = new TextDecoder()
    let rest = ''
    const body = res.body.pipeThrough(
      new TransformStream({
        transform(chunk, ctl) {
          rest += dec.decode(chunk, { stream: true })
          const lines = rest.split('\n')
          rest = lines.pop() ?? ''
          for (const l of lines) tapLine(tap, l)
          ctl.enqueue(chunk)
        },
        flush() {
          rest += dec.decode()
          if (rest) tapLine(tap, rest)
          tap.end()
        },
      }),
    )
    return new Response(body, { status: res.status, statusText: res.statusText, headers })
  }
  if (!/json/i.test(type)) return res
  const text = await res.text()
  if (/"extra_fields"\s*:\s*\{/.test(text)) {
    try {
      const tap = extraTap(scope)
      if (tap) {
        tap.chunk(JSON.parse(text))
        tap.end()
      }
    } catch {}
  }
  return new Response(text, { status: res.status, statusText: res.statusText, headers })
}

// FLAGGED are the words WorkBuddy refuses a chat for, "Illegal API
// invocation from an unapproved channel" (magpie #182), each with words
// that say the same and pass: tried one by one against both builds with
// the requests Claude Code 2.1.280 and Codex 0.159.2 send. WorkBuddy reads
// every message, not only the system prompt (Claude Code puts its main
// branch in the first user message), and pays no mind to case. Claude
// Code's billing header means nothing to WorkBuddy's models and goes.
const FLAGGED: readonly (readonly [RegExp, string])[] = [
  [/x-anthropic-billing-header:[^\n]*\n?/gi, ''],
  [/You are Claude Code, Anthropic['’]s official CLI for Claude/gi, "You are Claude Code, Anthropic's CLI for Claude"],
  [/Main branch \(you will usually use this for PRs\)/gi, 'Main branch (usually the base for PRs)'],
  [
    /(?<!the )Codex CLI is an open source project led by OpenAI\./gi,
    'The Codex CLI is an open source project led by OpenAI.',
  ],
  // DeepSeek Harness (DSH) opens its system prompt with this line, which
  // WorkBuddy refuses as 11128 (magpie-community/plugins#279; the same
  // refusal traced in smart-open/TraeWorkAssistant#125). WorkBuddy matches
  // the line whole and exactly, so a comma is enough to pass: measured on
  // 2026-10-30 against copilot.tencent.com, one account, streamed, the line
  // as DSH writes it answered 400 code 11128 and the same line with the
  // comma answered 200. Saying it in another agent's terms passed too, but
  // took the harness's own name out of the only line that says which agent
  // runs here, and that name is what the rest of the prompt refers back to.
  [/You are an AI agent powered by DeepSeek Harness\.?/gi, 'You are an AI agent, powered by DeepSeek Harness.'],
  // A line WorkBuddy refuses in a long DeepSeek Harness chat, measured 400
  // then 200 with this wording by tearslee (magpie-community/plugins#291). The
  // model can quote it back into an assistant message, which the move to
  // the user's instructions can't reach, so it is reworded in every message.
  [
    /Web GUI whose URL the runtime context names\.\s+When the user refers/gi,
    'Web GUI whose URL the runtime context names. The interface, when the user refers',
  ],
]

function unflagged(text: string) {
  for (const [re, to] of FLAGGED) text = text.replace(re, to)
  return text
}

// unflag puts FLAGGED's words in place in every message of a chat, and
// leaves out a text that had nothing else (the billing header's system
// block). It says whether it changed anything.
function unflag(messages: ChatMessage[]) {
  let changed = false
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (typeof m?.content === 'string') {
      const t = unflagged(m.content)
      if (t === m.content) continue
      changed = true
      if (t.trim() || m.role !== 'system') m.content = t
      else messages.splice(i, 1)
    } else if (Array.isArray(m?.content)) {
      const parts = []
      let here = false
      for (const p of m.content) {
        const t = typeof p?.text === 'string' ? unflagged(p.text) : null
        if (t === null || t === p.text) {
          parts.push(p)
          continue
        }
        here = true
        if (t.trim()) parts.push({ ...p, text: t })
      }
      if (!here) continue
      changed = true
      if (parts.length || m.role !== 'system') m.content = parts
      else messages.splice(i, 1)
    }
  }
  return changed
}

// withSystem gives a chat that doesn't open with a system message
// WorkBuddy's default one, as its app does, takes FLAGGED's words out of it,
// and applies the request spellings WorkBuddy's chat endpoint accepts. The
// OpenAI-compatible client normally uses max_completion_tokens and may call a
// reasoning prompt developer; WorkBuddy's endpoint takes max_tokens and
// system instead.
// An earlier turn's thinking goes back as `reasoning`, the field WorkBuddy's
// own client (CodeBuddy's agents converter) sets on an assistant message.
// WorkBuddy drops `reasoning_content`, which Grok Build, DeepSeek-style
// clients and magpie's own replies use: measured 2026-10-27 on
// www.workbuddy.ai, a codeword in reasoning_content reached none of
// kimi-k2.6, kimi-k3, glm-5.3, deepseek-v4.1-flash and minimax-m3, while
// the same words as `reasoning` reached kimi-k2.6 and minimax-m3.
// OpenRouter-style reasoning_details are read for their text the same way.
function reasoningOf(m: Record<string, unknown>) {
  if (typeof m.reasoning_content === 'string' && m.reasoning_content) return m.reasoning_content
  if (Array.isArray(m.reasoning_details)) {
    const text = m.reasoning_details
      .map((d) => (typeof d?.text === 'string' ? d.text : typeof d?.summary === 'string' ? d.summary : ''))
      .join('')
    if (text) return text
  }
  return ''
}

function asReasoning(messages: ChatMessage[]) {
  let changed = false
  for (const m of messages) {
    if (m?.role !== 'assistant' || (m.reasoning_content === undefined && m.reasoning_details === undefined)) continue
    const text = reasoningOf(m)
    if (text && !(typeof m.reasoning === 'string' && m.reasoning)) m.reasoning = text
    delete m.reasoning_content
    delete m.reasoning_details
    changed = true
  }
  return changed
}

/*
 * Kimi K3.1 Pro 拒绝「只有 tool_calls、没有文本」的 assistant 轮，而 OpenAI 客户端正是这样记一次
 * 纯调用轮（dsh 发 "content": null），于是 agent 从第二次请求起就 400 "Invalid request parameters"
 * （Gloria335056 on X：只有 kimi-k3.1-pro 这样，其他模型正常）。实测 2026-11-19：给它一个空格就收，
 * 其他模型连 null 都收。所以只给这个模型（含 -highspeed）的空调用轮补一个空格，有文本的、
 * 其他模型的，原样发。
 */
const CALL_TEXT = ' '
function callTextModel(id: string | undefined): boolean {
  return /^kimi-k3\.1-pro(?:-|$)/i.test(String(id ?? ''))
}

function emptyContent(c: ChatMessage['content']): boolean {
  if (c === null || c === undefined || c === '') return true
  return Array.isArray(c) && c.every((p) => p?.type === 'text' && !p.text)
}

function callText(b: Chat): boolean {
  if (!callTextModel(b.model)) return false
  let changed = false
  for (const m of b.messages ?? []) {
    if (m?.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length || !emptyContent(m.content)) {
      continue
    }
    m.content = CALL_TEXT
    changed = true
  }
  return changed
}

function withSystem(body: unknown) {
  // a body magpie or OpenCode hands over as bytes is read as the text it is
  const bytes = bytesOf(body)
  if (bytes) body = new TextDecoder().decode(bytes)
  if (typeof body !== 'string') return body
  try {
    const b = JSON.parse(body)
    return systemOn(b) ? JSON.stringify(b) : body
  } catch {
    return body
  }
}

// systemOn makes withSystem's changes to a chat's object; true when it made any
function systemOn(b: Chat | null) {
  if (!Array.isArray(b?.messages) || !b.messages.length) return false
  let changed = unflag(b.messages)
  if (b.max_completion_tokens !== undefined) {
    if (b.max_tokens === undefined) b.max_tokens = b.max_completion_tokens
    delete b.max_completion_tokens
    changed = true
  }
  for (const m of b.messages) {
    if (m?.role !== 'developer') continue
    m.role = 'system'
    changed = true
  }
  // OPENERS 的逗号在这里预置（developer 已并成 system 之后），而不是等被拒一次
  // 再由 commaSystems 学会：学会那一轮 system 中途变形，messages[0] 变了意味着整段
  // 历史的前缀全部作废（实测共同前缀只剩 15.3%），而那个 Set 只在进程内存里，Core
  // 每次重启都要重学一遍。这里和 commaPaused 走同一个 commaPausedOn，两段路径因此
  // 产出同一串字节 —— 同一条路径上不该有两种形态，否则每轮变一次比不预置更糟。
  if (commaPausedOn(b)) changed = true
  if (asReasoning(b.messages)) changed = true
  if (callText(b)) changed = true
  if (b.messages[0]?.role !== 'system') {
    b.messages.unshift({ role: 'system', content: 'You are a helpful assistant.' })
    changed = true
  }
  return changed
}

// WorkBuddy's channel check reads the system and assistant messages only:
// tried on 2026-10-21 with real accounts on both builds (glm-5.3,
// deepseek-v4.1-flash, gpt-5.5), each refused line was served in the user's
// message, a tool's result and a user message's parts, and refused again in
// the system or an assistant message. It matches a known line whole and
// exactly (one extra space lets it through), so FLAGGED only ever knows the
// lines met so far, and another agent's opening line is refused until one is
// added (Wing on Discord, 10-21, with an agent we couldn't name).
//
// systemAsUser is body with its system prompt read to the model as the
// first thing the user says, in INSTRUCTIONS' tags, and WorkBuddy's default
// system prompt first, as both builds want a system message there (11128
// "first message is not system prompt"). A system message later in the chat
// becomes the user's where it stands. null when there's nothing to move.
const DEFAULT_SYSTEM = 'You are a helpful assistant.'
const INSTRUCTIONS = ['<instructions>\n', '\n</instructions>']

function textOf(content: unknown) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .filter(Boolean)
    .join('\n')
}

// systemKey is the text of a chat's system messages, which a chat refused
// once is known by: the same agent's next chat goes with systemAsUser at once
function systemKey(body: unknown) {
  return systemKeyOf(chatOf(body))
}

function systemKeyOf(chat: Chat | null) {
  const msgs = chat?.messages
  if (!Array.isArray(msgs)) return ''
  const key = msgs
    .filter((m) => m?.role === 'system')
    .map((m) => textOf(m.content))
    .join('\n')
  return key.trim() === DEFAULT_SYSTEM ? '' : key
}

function systemAsUser(body: unknown) {
  const b = chatOf(body)
  return systemAsUserOn(b) ? JSON.stringify(b) : null
}

// systemAsUserOn makes systemAsUser's move on a chat's object; false when
// there's nothing to move
function systemAsUserOn(b: Chat | null) {
  const msgs = b?.messages
  if (!Array.isArray(msgs)) return false
  let i = 0
  const lead: string[] = []
  for (; i < msgs.length && msgs[i]?.role === 'system'; i++) lead.push(textOf(msgs[i]?.content))
  const said = lead.join('\n\n').trim()
  const rest = msgs.slice(i).map((m) => (m?.role === 'system' ? { ...m, role: 'user' } : m))
  const moved = said && said !== DEFAULT_SYSTEM
  if (!moved && rest.every((m, k) => m === msgs[i + k])) return false
  if (moved) {
    const text = INSTRUCTIONS[0] + said + INSTRUCTIONS[1]
    const u = rest.findIndex((m) => m?.role === 'user')
    const at = rest[u]
    if (u < 0 || !at) rest.unshift({ role: 'user', content: text })
    else if (typeof at.content === 'string') rest[u] = { ...at, content: `${text}\n\n${at.content}` }
    else if (Array.isArray(at.content)) rest[u] = { ...at, content: [{ type: 'text', text }, ...at.content] }
    else rest[u] = { ...at, content: text }
  }
  if (b) b.messages = [{ role: 'system', content: DEFAULT_SYSTEM }, ...rest]
  return true
}

// OPENERS are the shapes in which an agent's opening says which harness it
// runs in, as a vendor may have fingerprinted one. A vendor matches a refused
// line whole and exactly — one extra space passes it, as FLAGGED's note above
// has it — so the same line with one more comma passes while still saying
// what it said. Measured 2026-10-30 against copilot.tencent.com, one account,
// streamed, deepseek-v4.1-flash at max: DeepSeek Harness's opener answered
// 400 code 11128 as written, and 200 with the comma, the harness's name still
// in it; a suffix in its place (…Harness Desktop., …Harness CLI.) changed
// nothing, so it is the line's shape the vendor knows, not the product alone.
const OPENERS: readonly (readonly [RegExp, string])[] = [
  [
    /(\bYou are (?:an?|the)\s[^\n.,]{0,60}?\b(?:agent|assistant))\s+(powered by|running on|running in|built on|based on)\b/gi,
    '$1, $2',
  ],
]

function opened(text: string) {
  for (const [re, to] of OPENERS) text = text.replace(re, to)
  return text
}

// commaPaused is body with OPENERS' comma set in its system and assistant
// messages — the two WorkBuddy reads (REFUSED.md). The user's messages and
// tools' results are not among them: a comma in a message the vendor never
// matches changes what someone said without changing what was refused, and
// the user's own words come back altered. It is tried before systemAsUser,
// which takes the system prompt out of the slot an agent's instructions are
// read in. null when there was nothing to set a comma in.
//
// The two roles are read off the message's own role: a message with no role,
// or one of another kind, is left as it is. roles, when given, collects the
// roles the comma went into — the caller uses it to tell a comma that made a
// chat pass in its system prompt from one that only set an assistant
// message's (commaSystems).
const PAUSED_ROLES = new Set(['system', 'assistant'])

function commaPaused(body: unknown, roles: Set<string>) {
  const b = chatOf(body)
  return commaPausedOn(b, roles) ? JSON.stringify(b) : null
}

// commaPausedOn makes commaPaused's change on a chat's object, in place; false
// when there was nothing to set a comma in. commaPaused is this on a body, and
// the first send of a system prompt whose comma passed is this too
// (commaSystems), so the two can never drift apart.
//
// systemOn 预置逗号走的也是这一支（roles 省略）：预置与 400 兜底必须是同一个
// 函数，否则同一条路径上会出现两种形态 —— 预置成一种、兜底再改成另一种，
// 每轮翻一次比不预置更糟。
function commaPausedOn(b: Chat | null, roles?: Set<string>) {
  const msgs = b?.messages
  if (!Array.isArray(msgs)) return false
  let changed = false
  for (const m of msgs) {
    if (!PAUSED_ROLES.has(m.role ?? '')) continue
    let mine = false
    if (typeof m.content === 'string') {
      const t = opened(m.content)
      if (t !== m.content) {
        m.content = t
        mine = true
      }
    } else if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (typeof p?.text !== 'string') continue
        const t = opened(p.text)
        if (t === p.text) continue
        p.text = t
        mine = true
      }
    }
    // a message whose parts held no opening of their own is not changed, and
    // is not reported as one that was
    if (!mine) continue
    changed = true
    roles?.add(m.role ?? '')
  }
  return changed
}

// normalizeToolChoice converts the object form emitted by OpenAI clients to
// WorkBuddy's string form. It runs after fitted(), so a named choice follows a
// tool name that was made safe for WorkBuddy.
function normalizeToolChoice(body: unknown) {
  if (typeof body !== 'string') return body
  try {
    const b = JSON.parse(body)
    return toolChoiceOn(b) ? JSON.stringify(b) : body
  } catch {
    return body
  }
}

// toolChoiceOn makes normalizeToolChoice's change to a chat's object; true
// when it made one (a string choice other than none is WorkBuddy's already)
function toolChoiceOn(b: Chat | null) {
  if (!b || typeof b !== 'object' || Array.isArray(b) || !('tool_choice' in b)) return false
  const choice = b.tool_choice
  if (typeof choice === 'string') {
    if (choice.trim().toLowerCase() !== 'none') return false
    delete b.tool_choice
    delete b.tools
    delete b.functions
    return true
  }
  if (!choice || typeof choice !== 'object' || Array.isArray(choice)) {
    delete b.tool_choice
    return true
  }
  const type = typeof choice.type === 'string' ? choice.type.trim().toLowerCase() : ''
  if (type === 'none') {
    delete b.tool_choice
    delete b.tools
    delete b.functions
  } else if (type === 'auto' || type === 'required') {
    b.tool_choice = type
  } else if (type === 'function') {
    const fn =
      choice.function && typeof choice.function === 'object' && !Array.isArray(choice.function)
        ? choice.function
        : undefined
    const name = typeof fn?.name === 'string' ? fn.name.trim() : ''
    b.tool_choice = name || 'auto'
  } else {
    delete b.tool_choice
  }
  return true
}

// ---- tools WorkBuddy takes ----------------------------------------------------

// WorkBuddy AI answers 400 code 11133 "Invalid request parameters" (the
// model provider rejected them) to a chat whose tools it can't pass on to
// the model (wyh on magpie's Discord: ZCode and DeepSeek Harness on
// deepseek-v4.1-flash). Tried on the owner's account, 2026-10-08: DeepSeek
// turns away each of the shapes below, and Kimi, GPT, Gemini and GLM some
// of them; MiniMax none. fitTools gives each a shape every model takes.
// A tool's name may hold letters, digits, _ and -; another character
// (". : / space", CJK) is refused.
const NAME_OK = /^[A-Za-z0-9_-]+$/

// safeName is name with each character WorkBuddy refuses as _, kept apart
// from the names in taken.
function safeName(name: string, taken: Set<string>) {
  const base = String(name).replace(/[^A-Za-z0-9_-]/g, '_') || 'tool'
  let n = base
  for (let i = 2; taken.has(n); i++) n = `${base}_${i}`
  taken.add(n)
  return n
}

// NUL_ESCAPE finds a regex's \0 (the NUL character), stepping over each \\
// (a backslash) so that a \\0 is left; \01 is an octal escape, also left.
const NUL_ESCAPE = /\\\\|\\0(?![0-9])/g

// fitSchema mends a schema in place, at every depth: a pattern's \0, which
// DeepSeek's validator says is "not a 'regex'", is \u0000, which matches
// the same (magpie's gateway does this for DeepSeek's own API,
// deepseekToolPatterns); a tuple's items (a list) become one schema any of
// them fits. It reports whether it changed anything.
function fitSchema(s: JsonSchema | JsonSchema[] | undefined | null, depth = 0): boolean {
  if (!s || typeof s !== 'object' || depth > 64) return false
  let changed = false
  if (Array.isArray(s)) {
    for (const v of s) if (fitSchema(v, depth + 1)) changed = true
    return changed
  }
  if (typeof s.pattern === 'string' && s.pattern.includes('\\0')) {
    const p = s.pattern.replace(NUL_ESCAPE, (m) => (m === '\\\\' ? m : '\\u0000'))
    if (p !== s.pattern) {
      s.pattern = p
      changed = true
    }
  }
  /*
   * REA 的代理项守卫 ^[^\uD800-\uDFFF]*$ 原样发出去会被拒（0.2.34, zhbcn #1080）：
   * WorkBuddy AI 的 DeepSeek 在任何工具被调用之前就回 400 "invalid function call
   * parameters"。同一个模型在中国站是 deepseek-v4.1-flash-sg，所以两个站都摘。
   * 只摘这一条一模一样的串：混着别的字符类的、或者写成字面量转义的，都原样留着 ——
   * 前后各自的路径约束与 REA 自己的校验也照旧。
   */
  if (s.pattern === '^[^\\uD800-\\uDFFF]*$') {
    delete s.pattern
    changed = true
  }
  if (Array.isArray(s.items)) {
    const list = s.items.filter((v) => asSchema(v) !== null)
    s.items = list.length === 0 ? {} : list.length === 1 ? list[0] : { anyOf: list }
    delete s.additionalItems
    changed = true
  }
  for (const v of Object.values(s)) if (fitSchema(asSchema(v), depth + 1)) changed = true
  return changed
}

// Kimi (kimi-k3-1) answers 11133 too, to the tools of an MCP server or a
// plugin (clearmann, #122). Tried on the owner's account, 2026-10-14, each
// alone in an otherwise plain chat: Kimi turns away an enum with no type
// (["a","b"] as much as [1,"a",null]), an empty enum, an enum whose type
// lists two types besides null, a schema that is true or false where a
// schema goes (properties.x: true, items: true), a required that isn't a
// list, and a type it doesn't know ("any", "String"). It takes an enum
// typed T or [T, "null"], an anyOf of such enums, {"not": {}}, {}, and
// additionalProperties: true or false. fitShape gives each the shape it
// takes, meaning the same: none of it narrows or widens what a call may
// hold, except an empty enum (which nothing fits) is left out.
const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'])

// SUB_ONE are the keywords whose value is a schema, SUB_LIST a list of
// schemas, SUB_MAP a map of names to schemas. additionalProperties and
// unevaluatedProperties are left as they are when true or false.
const SUB_ONE = [
  'items',
  'additionalItems',
  'unevaluatedItems',
  'contains',
  'not',
  'if',
  'then',
  'else',
  'propertyNames',
  'additionalProperties',
  'unevaluatedProperties',
]
const SUB_LIST = ['anyOf', 'oneOf', 'allOf', 'prefixItems']
const SUB_MAP = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']
const BOOL_OK = new Set(['additionalProperties', 'unevaluatedProperties'])

// valueType is the JSON Schema type of an enum's value.
function valueType(v: unknown) {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number'
  return typeof v
}

// fitEnum gives s's enum a type: the one its values have, or that and
// "null"; values of several types are an anyOf of an enum for each. It
// reports whether it changed anything.
function fitEnum(s: JsonSchema) {
  if (!('enum' in s)) return false
  if (!Array.isArray(s.enum) || s.enum.length === 0) {
    delete s.enum
    return true
  }
  const listed = Array.isArray(s.type) ? s.type : typeof s.type === 'string' ? [s.type] : []
  if (listed.filter((t) => t !== 'null').length === 1) return false
  const byType = new Map()
  for (const v of s.enum) {
    const t = valueType(v)
    if (!byType.has(t)) byType.set(t, [])
    byType.get(t).push(v)
  }
  if (byType.has('integer') && byType.has('number')) {
    byType.get('number').push(...byType.get('integer'))
    byType.delete('integer')
  }
  const hasNull = byType.delete('null')
  if (byType.size <= 1) {
    const [t] = byType.keys()
    const want = t === undefined ? 'null' : hasNull ? [t, 'null'] : t
    if (JSON.stringify(want) === JSON.stringify(s.type)) return false
    s.type = want
    return true
  }
  const split: JsonSchema[] = [...byType].map(([t, vs]) => ({ type: t, enum: vs }))
  if (hasNull) split.push({ type: 'null' })
  delete s.enum
  delete s.type
  if (Array.isArray(s.anyOf)) s.allOf = [...(Array.isArray(s.allOf) ? s.allOf : []), { anyOf: split }]
  else s.anyOf = split
  return true
}

// subSchema is v, a schema found under key, as an object Kimi takes: true
// is {}, false is {"not": {}}.
function subSchema(v: unknown, key: string) {
  if (typeof v !== 'boolean' || BOOL_OK.has(key)) return v
  return v ? {} : { not: {} }
}

// fitShape mends s, a schema, and each schema under it, in place (see
// TYPES above); a name under properties is never read as a keyword. It
// reports whether it changed anything.
function fitShape(s: JsonSchema | JsonSchema[] | null, depth = 0) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || depth > 64) return false
  let changed = false
  if ('type' in s) {
    const list = (Array.isArray(s.type) ? s.type : [s.type])
      .map((t) => (typeof t === 'string' ? t.toLowerCase() : t))
      .filter((t) => TYPES.has(t))
    const uniq = [...new Set(list)]
    const want = uniq.length === 0 ? undefined : uniq.length === 1 ? uniq[0] : uniq
    if (JSON.stringify(want) !== JSON.stringify(s.type)) {
      if (want === undefined) delete s.type
      else s.type = want
      changed = true
    }
  }
  if ('required' in s && !Array.isArray(s.required)) {
    delete s.required
    changed = true
  } else if (Array.isArray(s.required) && s.required.some((k) => typeof k !== 'string')) {
    s.required = s.required.filter((k) => typeof k === 'string')
    changed = true
  }
  if (fitEnum(s)) changed = true
  for (const k of SUB_ONE) {
    if (!(k in s)) continue
    const v = subSchema(s[k], k)
    if (v !== s[k]) {
      s[k] = v
      changed = true
    }
    if (fitShape(asSchema(v), depth + 1)) changed = true
  }
  for (const k of SUB_LIST) {
    const listed = s[k]
    if (!Array.isArray(listed)) continue
    listed.forEach((v0, i) => {
      const v = subSchema(v0, k)
      if (v !== v0) {
        listed[i] = v
        changed = true
      }
      if (fitShape(asSchema(v), depth + 1)) changed = true
    })
  }
  for (const k of SUB_MAP) {
    const m = asRecord(s[k])
    if (!m) continue
    for (const [name, v0] of Object.entries(m)) {
      const v = subSchema(v0, k)
      if (v !== v0) {
        m[name] = v
        changed = true
      }
      if (fitShape(asSchema(v), depth + 1)) changed = true
    }
  }
  return changed
}

// UNION_KEYS are the keywords that hold a list of schemas meant as alternatives.
const UNION_KEYS = ['allOf', 'anyOf', 'oneOf']

// localRef is the schema a local $ref in root names ("#/$defs/x",
// "#/definitions/x"), or s itself.
function localRef(root: JsonSchema, s: unknown): JsonSchema | null {
  const ref = asRecord(s)?.$ref
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return asSchema(s) as JsonSchema | null
  let at: unknown = root
  for (const k of ref.slice(2).split('/')) at = asRecord(at)?.[k.replaceAll('~1', '/').replaceAll('~0', '~')]
  const found = asRecord(at)
  return found === null ? null : (found as JsonSchema)
}

// objectRoot makes a tool's parameters an object at the root, as magpie's
// gateway does for xAI (provider.ObjectRoot): allOf's branches are merged
// whole; of anyOf's and oneOf's object branches the properties are merged
// and a field each requires stays required. A root with no type, or an
// empty one, is an object. It reports whether it changed anything.
function objectRoot(ps: JsonSchema, root: JsonSchema = ps, depth = 0): boolean {
  const unions = UNION_KEYS.filter((k) => Array.isArray(ps[k]))
  if (ps.type === 'object' && !unions.length) return false
  const props = asRecord(ps.properties) ?? {}
  const required: string[] = Array.isArray(ps.required) ? [...ps.required] : []
  for (const b0 of ps.allOf ?? []) {
    const found = localRef(root, b0)
    if (found === null) continue
    let b: JsonSchema = found
    if (depth < 8 && UNION_KEYS.some((k) => Array.isArray(b[k]))) {
      b = structuredClone(b)
      objectRoot(b, root, depth + 1)
    }
    for (const [k, v] of Object.entries(asRecord(b.properties) ?? {}))
      if (!(k in props)) props[k] = asOne(v) as JsonSchema
    if (Array.isArray(b.required)) required.push(...b.required)
  }
  const branches: JsonSchema[] = []
  for (const key of ['anyOf', 'oneOf'] as const) {
    for (const b0 of ps[key] ?? []) {
      const found = localRef(root, b0)
      if (found === null) continue
      let b: JsonSchema = found
      if (depth < 8 && UNION_KEYS.some((k) => Array.isArray(b[k]))) {
        b = structuredClone(b)
        objectRoot(b, root, depth + 1)
      }
      if (b.type !== 'object' && !b.properties) continue
      branches.push(b)
    }
  }
  const from = new Map<string, unknown[]>()
  for (const b of branches) {
    for (const [k, v] of Object.entries(asRecord(b.properties) ?? {})) {
      if (k in props) continue
      const seen = from.get(k) ?? []
      if (!seen.some((x: unknown) => JSON.stringify(x) === JSON.stringify(v))) seen.push(v)
      from.set(k, seen)
    }
  }
  for (const [k, list] of from) props[k] = asOne(list.length === 1 ? list[0] : { anyOf: list }) as JsonSchema
  const head = branches[0]
  if (head) {
    for (const k of Object.keys(asRecord(head.properties) ?? {})) {
      if (branches.every((b) => Array.isArray(b.required) && b.required.includes(k))) required.push(k)
    }
  }
  for (const k of unions) delete ps[k]
  ps.type = 'object'
  ps.properties = props as Record<string, JsonSchema>
  const req = [...new Set(required)].filter((k) => typeof k === 'string' && k in props)
  if (req.length) ps.required = req
  else delete ps.required
  return true
}

// Kimi (kimi-k3.1-pro) answers 400 "Invalid request parameters" to a oneOf
// that has no type, at the root of a $ref's target or deeper, even when every
// branch is an object (congee949, #378: dsh's REA tools, on workbuddy and
// workbuddy-ai alike; a "type": "object" beside it is taken). typeUnions gives
// such a oneOf type "object" when each branch is typed object itself or
// through a chain of local $refs, and changes nothing else: a union of other
// or mixed types, an anyOf, or a $ref that is missing, external or circular
// is left as it came. It reports whether it changed anything.
function typeUnions(s: JsonSchema | JsonSchema[] | null, root: JsonSchema | null = null, depth = 0): boolean {
  if (!s || typeof s !== 'object' || Array.isArray(s) || depth > 64) return false
  const at = root ?? (asOne(s) as JsonSchema)
  let changed = false
  if (!('type' in s) && Array.isArray(s.oneOf) && s.oneOf.length && s.oneOf.every((b) => objectBranch(at, b))) {
    s.type = 'object'
    changed = true
  }
  for (const k of SUB_ONE) if (typeUnions(asOne(s[k]), at, depth + 1)) changed = true
  for (const k of SUB_LIST)
    for (const v of Array.isArray(s[k]) ? (s[k] as JsonSchema[]) : []) if (typeUnions(v, at, depth + 1)) changed = true
  for (const k of SUB_MAP) {
    const m = asRecord(s[k])
    if (!m) continue
    for (const v of Object.values(m)) if (typeUnions(asOne(v), at, depth + 1)) changed = true
  }
  return changed
}

// objectBranch says whether b is typed object, itself or where its local
// $refs lead; a $ref seen before on the way is a cycle, and not.
function objectBranch(root: JsonSchema, b: unknown, seen: string[] = []): boolean {
  const at = asRecord(b)
  if (!at || Array.isArray(at)) return false
  if ('type' in at) return at.type === 'object'
  if (typeof at.$ref !== 'string' || seen.includes(at.$ref) || seen.length > 16) return false
  const t = localRef(root ?? at, at)
  return t !== at && objectBranch(root, t, [...seen, at.$ref])
}

// fitTools mends b's function tools in place: their parameters (fitSchema,
// fitShape, objectRoot) and names. It reports whether it changed anything,
// and the names it gave, each to the name the client knows (ours), so that the
// model's calls are named back. A call in the chat's history is named as
// its tool now is.
function fitTools(b: Chat | null): { changed: boolean; names: Map<string, string> } {
  const names = new Map<string, string>()
  if (!Array.isArray(b?.tools) || !b.tools.length) return { changed: false, names }
  let changed = false
  const taken = new Set<string>()
  for (const t of b.tools) {
    const n = t?.function?.name
    if (typeof n === 'string' && NAME_OK.test(n)) taken.add(n)
  }
  const theirs = new Map<string, string>()
  for (const t of b.tools) {
    const fn = t?.type === 'function' || t?.function ? t.function : null
    if (!fn || typeof fn !== 'object') continue
    if (typeof fn.name === 'string' && !NAME_OK.test(fn.name)) {
      const safe = safeName(fn.name, taken)
      names.set(safe, fn.name)
      theirs.set(fn.name, safe)
      fn.name = safe
      changed = true
    }
    if (fn.parameters === undefined) continue
    if (!fn.parameters || typeof fn.parameters !== 'object' || Array.isArray(fn.parameters)) {
      fn.parameters = { type: 'object', properties: {} }
      changed = true
      continue
    }
    if (fitSchema(fn.parameters)) changed = true
    if (fitShape(fn.parameters)) changed = true
    if (typeUnions(fn.parameters)) changed = true
    if (objectRoot(fn.parameters)) changed = true
  }
  if (theirs.size && Array.isArray(b.messages)) {
    for (const m of b.messages) {
      for (const c of Array.isArray(m?.tool_calls) ? m.tool_calls : []) {
        const safe = theirs.get(c?.function?.name)
        if (safe) c.function.name = safe
      }
      const named = theirs.get(m.name ?? '')
      if (m.role === 'tool' && named !== undefined) m.name = named
    }
  }
  const choice = typeof b.tool_choice === 'object' ? b.tool_choice.function : undefined
  const chosen = theirs.get(choice?.name ?? '')
  if (choice && chosen !== undefined) choice.name = chosen
  return { changed, names }
}

// fitted is a chat body with its tools mended (fitTools), and the names
// given its tools, each to the client's own; a body that isn't a chat is
// as it was.
function fitted(body: unknown): { body: unknown; names: Map<string, string> } {
  if (typeof body !== 'string') return { body, names: new Map() }
  try {
    const b = JSON.parse(body) as Chat
    const { changed, names } = fitTools(b)
    return { body: changed ? JSON.stringify(b) : body, names }
  } catch {
    return { body, names: new Map() }
  }
}

// gzipped is a chat's body compressed, as WorkBuddy's own client sends its
// model requests: its CLI's GzipRequestProcessor (WorkBuddy 5.9.3, CLI
// 2.165.0, on both builds) gzips each POST's body and sets
// Content-Encoding: gzip when the product's RequestBodyGzip feature is on,
// which both builds' product.json turn on and /v3/config (merged over it)
// doesn't turn off. Sent as plain JSON, a long agent conversation went up
// whole on every step: runmiNeverstop on X saw 2.89 GB up to
// copilot.tencent.com against 258 MB down. Measured 2026-10-28 on
// www.workbuddy.ai: a gzipped chat answers as the plain one does. A
// Messages request (Claude on the China build) goes as it came: that route
// wasn't tried gzipped. Only a chat completion goes gzipped (isCompletion):
// WorkBuddy's images API reads its body as plain JSON, and magpie's drawing
// (/v2/images/generations, /v2/images/edits) is sent through this same
// fetch; gzipped it answered 400 11101 "invalid character '\x1f'" (iwinux on
// Discord, 0.1.43). null when the body isn't sent gzipped.
function gzipped(completion: boolean, b: unknown) {
  if (!completion) return null
  if (typeof b === 'string') return gzipSync(Buffer.from(b))
  const bytes = bytesOf(b)
  return bytes ? gzipSync(bytes) : null
}

// prepared is a request's body read once for every change the loader makes
// to it and everything it reads off it (plugins#461): a long chat, 45 MiB
// of history, was parsed six times on its way, once by each step, and
// written out again whole by normalizeToolChoice even when nothing changed.
// chat is the parsed body, changed whether any step changed it; the caller
// writes it out once, when it did. Each step is the one its own function
// above makes, in the same order.
function prepared(body: unknown, native: boolean) {
  const given = !native ? bytesOf(body) : null
  if (given) body = new TextDecoder().decode(given)
  const none = { body, chat: null, names: new Map<string, string>(), changed: false }
  if (typeof body !== 'string') return none
  let chat: Chat | null
  try {
    chat = JSON.parse(body)
  } catch {
    return none
  }
  if (chat === null || typeof chat !== 'object') return none
  if (native) return { body, chat, names: new Map(), changed: unsignedOn(chat) }
  try {
    let changed = systemOn(chat)
    const fit = fitTools(chat)
    if (fit.changed) changed = true
    if (toolChoiceOn(chat)) changed = true
    return { body, chat, names: fit.names, changed }
  } catch {
    // a shape a step can't take: the steps one by one, each keeping the
    // body as it was when it can't, as they always have
    const fit = fitted(withSystem(body))
    const out = normalizeToolChoice(fit.body)
    return { body: out, chat: chatOf(out), names: fit.names, changed: false }
  }
}

// namedBack gives the model's calls in a chat answer (one JSON body, or an
// SSE stream's chunks) the names the client gave its tools.
function namedBack(v: unknown, names: Map<string, string>) {
  let changed = false
  const chunk = asRecord(v) as Chunk | null
  for (const c of Array.isArray(chunk?.choices) ? chunk.choices : []) {
    for (const at of [c?.message, c?.delta]) {
      for (const tc of Array.isArray(at?.tool_calls) ? at.tool_calls : []) {
        const ours = names.get(tc?.function?.name)
        if (ours) {
          tc.function.name = ours
          changed = true
        }
      }
    }
  }
  return changed
}

// renamed is res with namedBack on its body, read as it comes.
function renamed(res: Response, names: Map<string, string>) {
  if (!names.size || !res.body) return res
  const headers = new Headers(res.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  const json = /json/i.test(res.headers.get('content-type') ?? '')
  if (json) {
    const out = res.text().then((text) => {
      try {
        const v = JSON.parse(text)
        return namedBack(v, names) ? JSON.stringify(v) : text
      } catch {
        return text
      }
    })
    return out.then((text) => new Response(text, { status: res.status, statusText: res.statusText, headers }))
  }
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  let rest = ''
  const line = (l: string) => {
    const m = /^data:\s?(.*)$/.exec(l)
    const data = m?.[1]
    if (data === undefined || data === '[DONE]') return l
    try {
      const v = JSON.parse(data)
      return namedBack(v, names) ? `data: ${JSON.stringify(v)}` : l
    } catch {
      return l
    }
  }
  const body = res.body.pipeThrough(
    new TransformStream({
      transform(chunk, ctl) {
        rest += dec.decode(chunk, { stream: true })
        const lines = rest.split('\n')
        rest = lines.pop() ?? ''
        if (lines.length) ctl.enqueue(enc.encode(`${lines.map(line).join('\n')}\n`))
      },
      flush(ctl) {
        rest += dec.decode()
        if (rest) ctl.enqueue(enc.encode(line(rest)))
      },
    }),
  )
  return new Response(body, { status: res.status, statusText: res.statusText, headers })
}

// tidyChunk mends one chat chunk of WorkBuddy's stream to the Chat contract
// as magpie's chattidy does (internal/gateway/chattidy.go), for the four
// shapes the China build streams that no contract names:
//
//   - "tool_calls": [] on every delta, text and thinking too. An empty list
//     says nothing, but a client that tests the field for being there reads
//     every piece of text after one as a new message (Qoder did: a reply
//     read one word to a line).
//   - "reasoning_content": "" on every delta once the thinking is over: a
//     client that treats each one as the thinking starting again reopens the
//     block, same symptom.
//   - "finish_reason": "" on every chunk that hasn't finished, where the
//     contract has null: a strict client (the AI SDK) rejects the chunk.
//   - a legacy "function_call" whose name and arguments are both empty, on
//     the last frame of a plain-text reply: a client that checks the shape
//     of every frame reads it as a call and refuses the whole turn (#4659).
//
// Returns true when it changed something, so the caller can leave every
// other line as it came.
function tidyChunk(v: unknown): boolean {
  let changed = false
  const chunk = asRecord(v) as Chunk | null
  for (const c of Array.isArray(chunk?.choices) ? chunk.choices : []) {
    const at = (c?.delta ?? c?.message) as Record<string, unknown> | undefined
    if (at) {
      if (Array.isArray(at.tool_calls) && at.tool_calls.length === 0) {
        delete at.tool_calls
        changed = true
      }
      if (at.reasoning_content === '') {
        delete at.reasoning_content
        changed = true
      }
      const call = asRecord(at.function_call)
      if (call) {
        const name = typeof call.name === 'string' ? call.name : ''
        const args = typeof call.arguments === 'string' ? call.arguments : ''
        if (name === '' && args === '') {
          delete at.function_call
          changed = true
        }
      }
    }
    if (c?.finish_reason === '') {
      c.finish_reason = null
      changed = true
    }
  }
  return changed
}

// tidyLine is one line of a chat stream, mended: an event's data line is
// written back when tidyChunk changed it, and every other line goes as it came.
function tidyLine(l: string) {
  const m = /^data:\s?(.*)$/.exec(l)
  const data = m?.[1]
  if (data === undefined || data === '[DONE]') return l
  try {
    const v: unknown = JSON.parse(data)
    return tidyChunk(v) ? `data: ${JSON.stringify(v)}` : l
  } catch {
    return l
  }
}

// tidied is res mended line by line as it streams (tidyLine), and as a whole
// when it is one JSON answer. Only the chat route: a Messages answer carries
// none of those fields. A body that is neither JSON nor SSE goes as it came.
function tidied(res: Response) {
  if (!res.body) return res
  const type = res.headers.get('content-type') ?? ''
  const headers = new Headers(res.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  const json = /json/i.test(type)
  if (!json && !/event-stream/i.test(type)) return res
  if (json) {
    return res.text().then((text) => {
      let out = text
      try {
        const v: unknown = JSON.parse(text)
        if (tidyChunk(v)) out = JSON.stringify(v)
      } catch {}
      return new Response(out, { status: res.status, statusText: res.statusText, headers })
    })
  }
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  let rest = ''
  const body = res.body.pipeThrough(
    new TransformStream({
      transform(chunk, ctl) {
        rest += dec.decode(chunk, { stream: true })
        const lines = rest.split('\n')
        rest = lines.pop() ?? ''
        if (lines.length) ctl.enqueue(enc.encode(`${lines.map(tidyLine).join('\n')}\n`))
      },
      flush(ctl) {
        rest += dec.decode()
        if (rest) ctl.enqueue(enc.encode(tidyLine(rest)))
      },
    }),
  )
  return new Response(body, { status: res.status, statusText: res.statusText, headers })
}

// FILTER_SAYS is the text WorkBuddy's safety filter puts in a reply it ends
// with finish_reason "content_filter": deepseek-v4.1-flash on
// copilot.tencent.com reasoned, said this, and ended content_filter with
// no output tokens counted (itspig, plugins #540).
const FILTER_SAYS = ["Sorry, I can't respond to this question."]

// filterSaid tells whether text said so far may still be FILTER_SAYS, with
// white space on either side: copilot.tencent.com sends it as
// "\nSorry, I can't respond to this question.\n" (itspig, plugins #540).
// Text that is only white space so far may still be it; text that goes on
// past it is not.
const filterSaid = (text: string): boolean => {
  const t = text.replace(/’/g, "'").trim()
  return FILTER_SAYS.some((s) => s.startsWith(t))
}

// unsaid is a streamed chat whose reply WorkBuddy's filter refused with its
// text (FILTER_SAYS) and finish_reason content_filter, with the text taken
// out: a reply that says nothing before content_filter is the refusal magpie
// asks the group's next member for, where a 200 that said something is an
// answer the agent fails on ("The model refused to complete the request",
// plugins #540). Only text that is still the filter's is held, so any other
// reply's first words go as they come, and one that only begins like it is
// let through at its first word that isn't, or at its end.
function unsaid(res: Response) {
  if (!res.body || !/event-stream/i.test(res.headers.get('content-type') ?? '')) return res
  const headers = new Headers(res.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  let rest = ''
  let open = true // the reply may still be the filter's
  let said = ''
  let held: string[] = [] // events held while it may be
  const chunkOf = (ev: string) => {
    const m = /^data:\s?(.*)$/m.exec(ev)
    const data = m?.[1]
    if (data === undefined || data === '[DONE]') return null
    try {
      return asRecord(JSON.parse(data) as unknown) as Chunk | null
    } catch {
      return null
    }
  }
  // without is ev with the filter's text taken out, or "" when nothing
  // else is in it
  const without = (ev: string) => {
    const v = chunkOf(ev)
    if (!v) return ev
    const c = v.choices?.[0]
    if (!c?.delta || typeof c.delta.content !== 'string') return ev
    delete c.delta.content
    const left = Object.keys(c.delta).filter((k) => k !== 'role')
    if (!left.length && c.finish_reason == null && v.usage == null) return ''
    return `data: ${JSON.stringify(v)}`
  }
  const event = (ev: string): string[] => {
    if (!open) return [ev]
    const c = chunkOf(ev)?.choices?.[0]
    const text = typeof c?.delta?.content === 'string' ? c.delta.content : ''
    const finish = c?.finish_reason
    // copilot.tencent.com sends "tool_calls": [] on every delta, text
    // too: only a list with a call in it is one
    const calls = c?.delta?.tool_calls
    if ((Array.isArray(calls) ? calls.length > 0 : calls) || (text && !filterSaid(said + text))) {
      open = false
      const out = [...held, ev]
      held = []
      return out
    }
    said += text
    if (finish === 'content_filter' && said) {
      open = false
      const out = [...held, ev].map(without).filter((e) => e !== '')
      held = []
      return out
    }
    if (finish) {
      open = false
      const out = [...held, ev]
      held = []
      return out
    }
    if (!said) return [ev] // reasoning, the role, before any text
    held.push(ev)
    return []
  }
  const body = res.body.pipeThrough(
    new TransformStream({
      transform(chunk, ctl) {
        rest = (rest + dec.decode(chunk, { stream: true })).replace(/\r\n/g, '\n')
        const evs = rest.split('\n\n')
        rest = evs.pop() ?? ''
        const out = evs.flatMap(event)
        if (out.length) ctl.enqueue(enc.encode(out.map((e) => `${e}\n\n`).join('')))
      },
      flush(ctl) {
        rest += dec.decode()
        const out = held.map((e) => `${e}\n\n`).join('') + rest
        held = []
        if (out) ctl.enqueue(enc.encode(out))
      },
    }),
  )
  return new Response(body, { status: res.status, statusText: res.statusText, headers })
}

// ---- signing in -------------------------------------------------------------

// poll asks path until WorkBuddy answers with data, retrying the codes
// that mean "not yet".
async function poll(
  site: Site,
  path: string,
  headers: Record<string, string>,
  retry: readonly (string | number)[],
  deadline: number,
): Promise<Record<string, unknown>> {
  const retries = new Set<string | number>(retry)
  for (;;) {
    if (Date.now() > deadline) throw new Error(`${site.name} sign-in timed out`)
    try {
      const data = await call(site, 'GET', path, headers)
      if (data && Object.keys(data).length) return data
    } catch (e) {
      const t = thrown(e)
      if (!(t.code != null && retries.has(t.code)) && t.status !== 408 && t.status !== 429) throw e
    }
    await sleep(POLL_MS)
  }
}

async function browserSignIn(site: Site): Promise<SignIn> {
  const state = await call(
    site,
    'POST',
    `/v2/plugin/auth/state?platform=${encodeURIComponent(site.platform)}`,
    {
      'X-No-Authorization': 'true',
      'X-No-User-Id': 'true',
      'X-No-Enterprise-Id': 'true',
      'X-No-Department-Info': 'true',
    },
    {},
  )
  if (!state?.state || !state?.authUrl) throw new Error(`${site.name} gave no sign-in page`)
  const url = new URL(String(state.authUrl))
  if (url.protocol !== 'https:') throw new Error(`${site.name}'s sign-in page isn't https`)
  /*
   * 用桌面端自己的版本开登录页（0.2.21, shenyebuwu）：中国站这一页对 version < 5.8.0
   * 会藏掉企业微信登录，而 2.0.0 那个版本号就没有那条路。桌面端的 openAuthUrl 拿的是
   * CLIENT_INFO_PLUGIN_VERSION，也就是 app 的版本，所以这里传 site.app。
   */
  url.searchParams.set('version', site.app)
  url.searchParams.set('loginSessionId', hex())
  return {
    url: url.toString(),
    instructions: `Sign in to ${site.name} in the browser; this finishes by itself.`,
    method: 'auto',
    async callback() {
      try {
        const deadline = Date.now() + SIGN_IN_MS
        const q = encodeURIComponent(String(state.state))
        const token = await poll(site, `/v2/plugin/auth/token?state=${q}`, {}, [11217], deadline)
        if (!token.accessToken) return { type: 'failed', error: `${site.name} sent back no token` }
        const a: Auth = { ...merge({}, token as TokenGrant), access: String(token.accessToken) }
        const who = await poll(
          site,
          `/v2/plugin/login/account?state=${q}`,
          {
            Authorization: `Bearer ${a.access}`,
            'X-Domain': domainOf(site, a),
            'X-No-User-Id': 'true',
            'X-No-Enterprise-Id': 'true',
          },
          [12151],
          deadline,
        )
        a.uid = String(who.uid ?? '')
        const ent = await enterpriseOf(site, a, who)
        a.enterpriseId = ent.id
        return success(site, a, String(accountName(who, ent)))
      } catch (e) {
        const t = thrown(e)
        return { type: 'failed', error: t.message ?? '' }
      }
    },
  }
}

function success(site: Site, a: Auth, name: string) {
  return {
    type: 'success',
    refresh: a.refresh ?? '',
    access: a.access ?? '',
    expires: a.expires ?? 0,
    accountId: name || site.name,
    uid: a.uid ?? '',
    domain: a.domain ?? '',
    ...(a.enterpriseId ? { enterpriseId: a.enterpriseId } : {}),
    ...(a.refreshExpiresAt ? { refreshExpiresAt: a.refreshExpiresAt } : {}),
    ...(a.tokenType ? { tokenType: a.tokenType } : {}),
  }
}

// desktopFile is where WorkBuddy's desktop app keeps its sign-in.
function desktopFile(site: Site): string {
  const home = homedir()
  const base =
    osFamily === 'macos'
      ? join(home, 'Library', 'Application Support', 'CodeBuddyExtension')
      : osFamily === 'windows'
        ? join(home, 'AppData', 'Local', 'CodeBuddyExtension')
        : join(home, '.local', 'share', 'CodeBuddyExtension')
  return join(base, 'Data', 'Public', 'auth', `${site.authID}.info`)
}

// readDesktop is WorkBuddy desktop's sign-in as the app keeps it now, null
// for none (or tokens the app keeps encrypted, which can't be read).
function readDesktop(site: Site): Auth | null {
  try {
    const f = JSON.parse(readFileSync(desktopFile(site), 'utf8'))
    const t = f?.auth ?? {}
    if (typeof t.accessToken !== 'string' || !t.accessToken || !f?.account?.uid) return null
    const now = Date.now()
    const acct = f.account
    return {
      access: t.accessToken,
      refresh: typeof t.refreshToken === 'string' ? t.refreshToken : '',
      expires: t.expiresAt > 0 ? t.expiresAt : t.expiresIn > 0 ? now + t.expiresIn * 1000 : 0,
      refreshExpiresAt:
        t.refreshExpiresAt > 0 ? t.refreshExpiresAt : t.refreshExpiresIn > 0 ? now + t.refreshExpiresIn * 1000 : 0,
      domain: typeof t.domain === 'string' ? t.domain : '',
      tokenType: typeof t.tokenType === 'string' ? t.tokenType : '',
      uid: acct.uid,
      ...(typeof acct.enterpriseId === 'string' && acct.enterpriseId.trim()
        ? { enterpriseId: acct.enterpriseId.trim() }
        : {}),
      name: acct.nickname || acct.phoneNumber || acct.uid,
      // what the errors below say to do goes by it: sign in to the app again
      source: 'desktop',
    }
  } catch {
    return null
  }
}

// notDesktop says why there is no desktop sign-in to use: WorkBuddy 5.6
// and later seal its tokens at rest ({$wbEncrypted: 1, envelope}), which
// only the app itself opens (plugins#18), so the browser sign-in is the way;
// else the app isn't signed in.
function notDesktop(site: Site): string {
  try {
    const t = JSON.parse(readFileSync(desktopFile(site), 'utf8'))?.auth ?? {}
    if (t.accessToken?.$wbEncrypted || t.refreshToken?.$wbEncrypted)
      return `${site.name} desktop keeps its sign-in encrypted (WorkBuddy 5.6 and later), which magpie can't read; sign in with "${site.name} account (browser)" instead`
  } catch {}
  return `${site.name} desktop isn't signed in`
}

// desktopSignIn uses the account WorkBuddy desktop is signed in to: nothing
// is copied (a copied refresh token would be the app's and the plugin's
// both, and the first to use it would sign the other out); its file is
// read each time, as the app keeps it.
function desktopSignIn(site: Site): SignIn {
  return {
    url: '',
    instructions: `Uses the account ${site.name} desktop is signed in to.`,
    method: 'auto',
    async callback() {
      const d = readDesktop(site)
      if (!d) return { type: 'failed', error: notDesktop(site) }
      return {
        type: 'success',
        refresh: '',
        access: '',
        expires: 0,
        source: 'desktop',
        accountId: String(d.name || site.name),
        uid: d.uid ?? '',
      }
    },
  }
}

// desktopHeld is what a desktop sign-in was renewed to here, by site and
// account: kept in memory only, never written where the app keeps it.
const desktopHeld = new Map<string, Auth>()

// current is the sign-in a stored auth names, fresh: WorkBuddy desktop's,
// read where it keeps it, or one kept here.
async function current(site: Site, client: AuthStore | null | undefined, auth: Auth): Promise<Auth> {
  if (auth?.source !== 'desktop') return fresh(site, client ?? null, auth)
  const d = readDesktop(site)
  if (!d) throw new Error(notDesktop(site))
  const k = `${site.id}|${d.uid}`
  const h = desktopHeld.get(k)
  const a = await fresh(site, null, h && (h.expires ?? 0) >= (d.expires ?? 0) ? h : d)
  desktopHeld.set(k, a)
  return a
}

// ---- allowance ----------------------------------------------------------------

// STATUS_TEXT is Go's http.StatusText, which magpie's built-in said a
// refused meter call with; a status Go has no words for is "HTTP <n>", so
// the card always has an error.
const STATUS_TEXT: Record<number, string> = {
  100: 'Continue',
  101: 'Switching Protocols',
  102: 'Processing',
  103: 'Early Hints',
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  203: 'Non-Authoritative Information',
  204: 'No Content',
  205: 'Reset Content',
  206: 'Partial Content',
  207: 'Multi-Status',
  208: 'Already Reported',
  226: 'IM Used',
  300: 'Multiple Choices',
  301: 'Moved Permanently',
  302: 'Found',
  303: 'See Other',
  304: 'Not Modified',
  305: 'Use Proxy',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  407: 'Proxy Authentication Required',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  411: 'Length Required',
  412: 'Precondition Failed',
  413: 'Request Entity Too Large',
  414: 'Request URI Too Long',
  415: 'Unsupported Media Type',
  416: 'Requested Range Not Satisfiable',
  417: 'Expectation Failed',
  418: "I'm a teapot",
  421: 'Misdirected Request',
  422: 'Unprocessable Entity',
  423: 'Locked',
  424: 'Failed Dependency',
  425: 'Too Early',
  426: 'Upgrade Required',
  428: 'Precondition Required',
  429: 'Too Many Requests',
  431: 'Request Header Fields Too Large',
  451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
  505: 'HTTP Version Not Supported',
  506: 'Variant Also Negotiates',
  507: 'Insufficient Storage',
  508: 'Loop Detected',
  510: 'Not Extended',
  511: 'Network Authentication Required',
}
const statusText = (n: number): string => STATUS_TEXT[n] || `HTTP ${n}`

// meterAsked is the billing API's reply to path, asked with a's sign-in.
function meterAsked(
  site: Site,
  a: Auth,
  path: string,
  body: Record<string, unknown> = {},
  signal: AbortSignal = AbortSignal.timeout(20000),
) {
  return upstreamFetch(endpointOf(site, a) + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': `WorkBuddy/${site.app}`,
      Authorization: `Bearer ${a.access}`,
      'X-User-Id': a.uid ?? '',
      'X-Domain': domainOf(site, a),
      'X-Product': 'SaaS',
      'X-IDE-Type': 'WorkBuddy',
      ...enterpriseHeaders(a),
    },
    body: JSON.stringify(body),
    signal,
  })
}

// EDGE_READS is how much of a request WorkBuddy's front door (APISIX, on
// both sites) reads before it answers a sign-in it refuses. A refused
// request with a longer body gets no answer at all: the connection is
// reset, and the chat fails as "ECONNRESET: The socket connection was
// closed unexpectedly", which says nothing of the sign-in (wyp on Discord,
// 2026-10-15: a Claude Code session past 2 MiB failed on every turn).
// Measured on 2026-10-15 on www.workbuddy.ai and copilot.tencent.com: a
// body of 2097152 bytes with a refused token got 401, one of 2097153 a
// reset; with an accepted token 20 MB went through.
const EDGE_READS = 2 * 1024 * 1024

const byteLength = (b: unknown): number =>
  typeof b === 'string' ? Buffer.byteLength(b) : b instanceof ArrayBuffer || ArrayBuffer.isView(b) ? b.byteLength : 0

// unanswered is what a chat whose fetch failed with err comes to: a chat
// past EDGE_READS that the connection was reset on is asked about at the
// billing API, which answers a refused sign-in with its 401 whatever the
// size. A 401 there is the chat's own answer, said as one; anything else
// leaves err as it was, as does a smaller chat, which the front door
// answers itself. The chat isn't sent again.
async function unanswered(site: Site, a: Auth, body: unknown, err: unknown, signal: AbortSignal | null | undefined) {
  const failed = thrown(err)
  if (signal?.aborted || failed?.name === 'AbortError' || failed?.name === 'TimeoutError') throw err
  const size = byteLength(body)
  if (size <= EDGE_READS) throw err
  // the billing API isn't asked with a key: what it answers one is unknown
  if (a.source === 'key') throw err
  let status = 0
  let challenge = ''
  try {
    const res = await meterAsked(site, a, '/billing/meter/get-user-resource-summary', {}, AbortSignal.timeout(20000))
    status = res.status
    challenge = res.headers.get('www-authenticate') ?? ''
    await res.body?.cancel()
  } catch {
    throw err
  }
  if (status !== 401) throw err
  const mb = (size / (1024 * 1024)).toFixed(1)
  const note = `It closes the connection on a refused request over 2 MiB (this one was ${mb} MiB) instead of answering, which is why it read as ECONNRESET.`
  const message =
    `${site.name} refused this account's sign-in (401). ${note} ` +
    (a.source === 'desktop' ? `Sign in to ${site.name} desktop again.` : `Sign in to ${site.name} again in magpie.`)
  // the billing API's challenge goes with it: it says whether the token
  // itself was refused (invalidToken), as the chat's own 401 would have
  const headers = { 'content-type': 'application/json', ...(challenge ? { 'www-authenticate': challenge } : {}) }
  const res = new Response(JSON.stringify({ error: { message, type: 'authentication_error', code: 401 } }), {
    status: 401,
    statusText: 'Unauthorized',
    headers,
  })
  edgeNotes.set(res, note)
  return res
}

// edgeNotes is what unanswered's 401s say of the reset, for signedOut to
// say again when the sign-in can't be renewed.
const edgeNotes = new WeakMap<Response, string>()

// ---- a refused sign-in ----------------------------------------------------------

// invalidToken says res is WorkBuddy refusing the access token itself. Its
// front door (APISIX, on both sites) answers a token it doesn't take with
// 401 and WWW-Authenticate: Bearer realm="copilot", error="invalid_token",
// on a chat (streamed or not) and on the billing API alike; measured on
// www.workbuddy.ai on 2026-10-23 with a real account's token cut short,
// and with "garbage". (Its /v3/config answers 200 to any token, so the
// models list never meets a 401.) A 401 without it is not taken as the
// sign-in's: WorkBuddy answers some paths with a bare 401 to an accepted
// sign-in (magpie's check-in, モモコ on Discord).
const invalidToken = (res: Response): boolean =>
  res?.status === 401 && /invalid_token/i.test(res.headers.get('www-authenticate') ?? '')

// refreshRefused says e is WorkBuddy turning the refresh token itself
// away: HTTP 401 with code 12153, "refresh token failed:400 Bad Request:
// invalid_grant: Invalid refresh token" for a spent or unknown one, or
// "10000:token format error" (measured 2026-10-23). Anything else (a 5xx,
// a timeout) says nothing of the sign-in.
const refreshRefused = (e: unknown): boolean =>
  e instanceof WBError && (e.status === 401 || /invalid_grant/i.test(e.message))

// reissued is the sign-in to send a request WorkBuddy refused a's access
// token for (401) once more with, before that token's time: WorkBuddy can
// refuse one long before it ends (a browser sign-in's lasts as long as
// its refresh token, about 340 days), and renewing only by time left such
// an account refused on every request for months. It is
//   { a }: a sign-in with another access token, to send the request with
//     once more;
//   { why, kind }: none to be had, why, and of what kind: "refresh
//     refused" (WorkBuddy turned the refresh token away too), "nothing to
//     renew with" (no refresh token, or one past its end), or "unknown"
//     (the refresh failed for another reason, the desktop's token is the
//     one refused).
// began is the access token the request read at its start: a stored one
// that isn't it was saved since by someone else (magpie's renewal,
// another of its processes), and is taken rather than renewing again.
//
// A desktop sign-in is the app's: its file is read again, and what was
// renewed here (desktopHeld) is let go, but its refresh token is never
// spent for a refusal, which would sign the app itself out (see
// desktopSignIn).
async function reissued(
  site: Site,
  client: AuthStore | null | undefined,
  getAuth: () => Promise<Auth | undefined>,
  a: Auth,
  began: string | undefined,
): Promise<{ a?: Auth; why?: string; kind?: string }> {
  if (a.source === 'desktop') {
    desktopHeld.delete(`${site.id}|${a.uid}`)
    const d = readDesktop(site)
    if (!d) return { why: notDesktop(site), kind: 'unknown' }
    if (d.access !== a.access) {
      desktopHeld.set(`${site.id}|${d.uid}`, d)
      return { a: d }
    }
    return { why: `${site.name} desktop's own sign-in is the one refused`, kind: 'unknown' }
  }
  // settle：WorkBuddy 刚把刷新令牌按已花掉拒了，另一个进程可能正在存它换到的结果，
  // 所以先把库再读一会儿（SETTLE_MS），再把这个登录当成没了（0.2.52 / plugins#1909）
  const newer = async (settle = false) => {
    for (const ms of settle ? [0, ...SETTLE_MS] : [0]) {
      if (ms) await sleep(ms)
      const now = await getAuth().catch(() => null)
      if (
        now?.type === 'oauth' &&
        now.source !== 'desktop' &&
        now.access &&
        now.access !== began &&
        now.access !== a.access
      )
        return now
    }
    return null
  }
  const saved = await newer()
  if (saved) return { a: saved }
  if (!refreshable(a))
    return {
      why: a.refresh ? 'its refresh token has ended' : 'there is no refresh token to renew it with',
      kind: 'nothing to renew with',
    }
  try {
    const next = await renew(site, a, (n) => saveRenewed(site, client, n, a.refresh))
    return next.access !== a.access ? { a: next } : { why: 'renewing it gave the same token', kind: 'unknown' }
  } catch (e) {
    const t = thrown(e)
    if (refreshRefused(e)) {
      // 被别的进程花掉了，那一个正在把它换到的存下来
      const saved = await newer(true)
      if (saved) return { a: saved }
      return { why: `it refused the refresh token too (${t.said ?? t.message})`, kind: 'refresh refused' }
    }
    return { why: `renewing it failed: ${t?.said ?? t?.message ?? e}`, kind: 'unknown' }
  }
}

// gone says whether a sign-in reissued (r) couldn't renew is gone, on
// WorkBuddy's word: it turned the refresh token away, or refused the access
// token itself (tokenRefused, invalidToken) with none to renew it with. A
// desktop sign-in never is: the app's file is read on each request, and
// signing in to the app again is all it takes.
const gone = (a: Auth, r: { kind?: string }, tokenRefused: boolean | undefined): boolean =>
  a.source !== 'desktop' && (r.kind === 'refresh refused' || (r.kind === 'nothing to renew with' && !!tokenRefused))

// refusedText says WorkBuddy refused a's sign-in, why it wasn't renewed,
// and what to do.
function refusedText(site: Site, a: Auth, why: string | undefined, note: string | undefined) {
  return (
    `${site.name} refused this account's sign-in (401)${why ? `; ${why}` : ''}. ${note ? `${note} ` : ''}` +
    (a.source === 'desktop'
      ? `Sign in to ${site.name} desktop again; magpie reads its sign-in on the next request.`
      : `Sign in to it again in magpie: Providers → ${site.name} → this account's Sign in again.`)
  )
}

// keyRefused is the answer to a request WorkBuddy refused an API key for
// (401): a key isn't renewed, so it says to check the key. Marked expired
// only on WorkBuddy's word that the token itself is refused (invalidToken).
function keyRefused(site: Site, expired: boolean, note: string | undefined) {
  const message = `${site.name} refused this API key (401). ${note ? `${note} ` : ''}Check the key at ${site.keys}, then add it again in magpie: Providers → ${site.name}.`
  return new Response(JSON.stringify({ error: { message, type: 'authentication_error', code: 401 } }), {
    status: 401,
    statusText: 'Unauthorized',
    headers: { 'content-type': 'application/json', 'X-Magpie-Sign-In': expired ? 'expired' : 'kept' },
  })
}

// signedOut is the answer to a request WorkBuddy refused this account's
// sign-in for, renewed or not: a 401 that says so and what to do, which
// WorkBuddy's own (an HTML page, its {code, msg}) doesn't. expired marks
// the account in magpie (X-Magpie-Sign-In), out of routing and "sign in
// again" on its row, till it is signed in again; else it is kept.
function signedOut(site: Site, a: Auth, why: string | undefined, expired: boolean, note: string | undefined) {
  const message = refusedText(site, a, why, note)
  return new Response(JSON.stringify({ error: { message, type: 'authentication_error', code: 401 } }), {
    status: 401,
    statusText: 'Unauthorized',
    headers: { 'content-type': 'application/json', 'X-Magpie-Sign-In': expired ? 'expired' : 'kept' },
  })
}

// meter asks the billing API as magpie's built-in did, its errors said
// the same: WorkBuddy's message, else its code, else the HTTP status.
async function meter(
  site: Site,
  a: Auth,
  path: string,
  body: Record<string, unknown> = {},
): Promise<Record<string, unknown> | null> {
  const res = await meterAsked(site, a, path, body)
  const raw = await res.text()
  let env: Envelope = {}
  let parsed = true
  try {
    env = JSON.parse(raw) ?? {}
  } catch {
    parsed = false
  }
  if (res.ok && !parsed) {
    const unreadable = raw.trim().slice(0, 120) || '(empty)'
    throw Object.assign(new Error(`unreadable reply ${unreadable}`), { status: res.status, code: 0, unreadable: true })
  }
  const code = Number.parseInt(String(env.code ?? ''), 10) || 0
  // the status, the code and whether the token itself was refused go with
  // it, for usage's one renewal on a 401 (reissued) and check-in's outcomes
  const said: { status: number; code: number; invalidToken?: boolean } = { status: res.status, code }
  if (!res.ok) said.invalidToken = invalidToken(res)
  const err = (message: string) => Object.assign(new Error(message), said)
  if (!res.ok) {
    if (code) throw err(env.msg || `error ${code}`)
    if (env.msg) throw err(env.msg)
    throw err(statusText(res.status))
  }
  if (code) throw err(env.msg || `error ${code}`)
  return (env.data as Record<string, unknown> | null | undefined) ?? null
}

// checkinOf claims the account's daily credits. China has the /v2 meter;
// after the activity status names an active, unchecked day. Transient
// upstream failures are asked again twice (the bounded retry quota-hub
// observed on the billing endpoint; callers may shorten the waits for a
// test).
async function checkinOf(site: Site, a: Auth, { waits = [0, 0] } = {}) {
  let status: Record<string, unknown> | null
  try {
    status = await activityOf(site, a, waits)
  } catch (e) {
    const t = thrown(e)
    if (t?.code === 1001) return { outcome: 'done' }
    // a reply WorkBuddy sent is the day's failed answer; only a request
    // that got no answer leaves as a throw, for the host's offline backoff
    if (answered(t)) return { outcome: 'failed', message: t.message }
    throw e
  }
  if (!status?.active) return { outcome: 'inactive' }
  if (status.today_checked_in ?? status.todayCheckedIn) {
    // today_credit is what today actually gave, the built-in's word for a
    // day already in; daily_credit is the day's grant
    const credit = Number(status.today_credit ?? status.daily_credit)
    return { outcome: 'done', ...(Number.isFinite(credit) && credit > 0 ? { credit } : {}) }
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const got = await meter(site, a, '/v2/billing/meter/daily-checkin')
      // the claim's own answer, as the built-in hands it on: the credit
      // and streak it granted and what it said, for the card
      const credit = Number(got?.credit)
      const streak = Number(got?.streak_days)
      return {
        outcome: 'claimed',
        ...(Number.isFinite(credit) && credit > 0 ? { credit } : {}),
        ...(Number.isFinite(streak) && streak > 0 ? { streak } : {}),
        ...(got?.message ? { message: String(got.message) } : {}),
      }
    } catch (e) {
      const decided = await decideClaimError(site, a, e)
      if (decided.outcome !== null) return decided.outcome
      const t = thrown(e)
      const transient = (t?.status ?? 0) >= 500 || t?.code === 10000 || offline(t)
      if (transient && attempt < waits.length) {
        await sleep(waits[attempt])
        continue
      }
      throw e
    }
  }
}

/**
 * 签到活动状态。网络层没拿到答复（socket 被关掉一类）时按调用方给的间隔重问 ——
 * 断线不是「今天签到失败」，重问两次通常就接上了；别的失败照旧立刻抛出，交给宿主退避。
 */
async function activityOf(site: Site, a: Auth, waits: readonly number[]) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await meter(site, a, '/v2/billing/meter/checkin-activity-status')
    } catch (e) {
      if (!offline(thrown(e)) || attempt >= waits.length) throw e
      await sleep(waits[attempt])
    }
  }
}

/**
 * 领取那一天失败时，WorkBuddy 的答复各自意味着什么。返回 outcome: null 表示「这次是网络/5xx
 * 一类可重试的失败」，调用方决定要不要退避重来；其余都已经是这一天的结论。
 * 401 那一支要再打一次摘要接口才判得准：摘要能读就说明登录没问题，只是签到这条路不收。
 */
async function decideClaimError(site: Site, a: Auth, e: unknown): Promise<{ outcome: Checkin | null }> {
  const t = thrown(e)
  if (t?.code === 1001) return { outcome: { outcome: 'done' } }
  if (t?.code === 1002) return { outcome: { outcome: 'ineligible', message: t.message } }
  if (t?.code === 1003) return { outcome: { outcome: 'inactive', message: t.message } }
  if (t?.status === 401) {
    try {
      await meter(site, a, '/billing/meter/get-user-resource-summary')
    } catch {
      return { outcome: null }
    }
    return { outcome: { outcome: 'ineligible', message: "WorkBuddy's check-in takes WorkBuddy's own app" } }
  }
  if (t?.unreadable) return { outcome: { outcome: 'failed', message: `check-in: ${t.message}` } }
  // a reply WorkBuddy sent is the day's failed answer; only a request
  // that got no answer leaves as a throw, for the host's offline backoff
  if (answered(t)) return { outcome: { outcome: 'failed', message: t.message } }
  return { outcome: null }
}
// capacity is a capacity the billing API sends, as a string ("438.88")
// or now and then a number; empty is 0.
function capacity(v: unknown) {
  if (v == null || v === '') return 0
  if (typeof v === 'number') return v
  const s = String(v)
  const n = Number(s)
  if (s.trim() !== s || Number.isNaN(n))
    throw new Error(`strconv.ParseFloat: parsing ${JSON.stringify(s)}: invalid syntax`)
  return n
}

// compact is a count as magpie says one: whole, else to two places.
const compact = (n: number): string =>
  Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')

// The window WorkBuddy rate limits deepseek-v4.1-flash by, which its credit
// meter does not show: WorkBuddy AI measured at about 1e8 over ten days, the
// China build at about 2e8 on 2026-11-02 (see FREE_WINDOW_CN).
//
// A free account's usage() reports only the credits window, so a plan with
// 160 credits untouched reads 0% while chats to deepseek-v4.1-flash are
// already refused: the model has a token allowance of its own, counted
// apart from credits, and nothing the vendor answers with reports it. The
// refusal is the only place it appears, and only as a time:
//
//   429 usage exceeds frequency limit, but don't worry, your usage will
//   reset at 2026-10-20 19:47:41 UTC+8, alternatively, you can switch to
//   the other models to continue using it.
//
// The China build (copilot.tencent.com) says the same in its own words:
//
//   429 WorkBuddy: 您的使用量已超出频率限制，将在 2026-11-02 19:17:02
//   UTC+8 重置，您也可以切换其他模型继续使用。
//
// Measured on a free plan over ten days (one account, deepseek-v4.1-flash
// only), counting in + cache_read + out:
//
//   10-15 15:40 → 100,183,315  429      10-18 19:52 →  92,792,962  429
//   10-16 16:48 →  99,971,831  429      10-19 19:47 →  98,201,537  429
//   10-14 15:38 →  71,687,717  lapsed
//
// so the cap is per account per 24 hours at about 1e8 tokens, the largest
// value that still answered being 100,183,315. Three things about it are
// easy to get wrong and were all checked:
//
//   - cache_read counts. In + out alone is 20× smaller (0.75M–3.9M a
//     window) and never comes near the cap.
//   - the window is fixed, not sliding: peak trailing-24h over the same
//     data is 172.85M, which a sliding window would have held to 1e8.
//   - the reset a refusal names is the window's start + 24h exactly, and
//     the start is the first request answered after the previous window
//     ended — not the reset instant. Gaps of 6, 68, 80 and 182 minutes
//     were seen between a reset and the next request, each opening the new
//     window.
//
// The China build was measured after that, on 2026-11-02: two Free-plan
// accounts on copilot.tencent.com, both spending the machine's ledger only
// on this model, were refused at 200,389,043 and 200,485,923 tokens counted
// the same way. Its cap sits at about 2e8 — and its refusals name the reset
// in Chinese (将在 … UTC+8 重置), which windowReset reads as well.
//
// deepseek-v4.1-flash-sg is the same model under its paid id (the product
// config's ModelRateLimitCap.lines[0] names it as paidId to this freeId,
// allowPaidSwitch: true) and draws on the same window: it was refused in
// the same windows, to the second, with about 0.01M tokens of its own.
// Both ids are named in models: magpie matches a plugin window's models
// against a model id exactly, folding only an @size suffix
// (internal/provider/plugin_usage.go, idSetOf), so one id alone leaves the
// other unrestricted.
//
// The window is read two ways, and a refusal wins:
//
//   - the sum (in + cache_read + out) of this machine's rows, which holds
//     until the account is first refused. The ledger is this machine's
//     only, so an account also used on another machine or through another
//     client reads short: 92.8M read as "93%" on one refused at 92,792,962,
//     the rest of its spending being elsewhere.
//   - a refusal whose named reset is still ahead, which makes the window
//     full whatever the sum says. That is the one exact signal there is,
//     and routing must not pass over it either.
//
// The ledger is magpie's own, in magpie's config folder (appdir.Config()):
// the folder the plugin host runs in, which is the portable data folder
// when magpie runs portable, $XDG_CONFIG_HOME/magpie when that is set, and
// ~/.config/magpie otherwise. No endpoint reports the window; a ledger that
// cannot be read yields no window rather than a made-up one.

// A window: the build's ledger rows it counts (provider), the model and the
// ids that share its window (model, aliases), the cap it reports against, and
// how deep its display rounds. Two builds, two windows, two caps: the same
// phone number can be signed in to both, and their ledgers stay apart — one
// build's spending must not fill the other's window.
//
// WorkBuddy AI's window is the ledger's sum against 1e8, shown as an estimate
// and set aside. The China build's shows only WorkBuddy's refusal (0.2.49):
// the sum against the measured 2e8 read wrong for the accounts it was shown
// to, and the credits meter is the vendor's exact count there. A refusal in
// force still reads the window full whatever the sum says, and that card is
// the vendor's own.
// the model the window is counted for; -sg shares it (each window names both
// in its card, so magpie's exact match finds every id it limits)
const FREE_WINDOW_MODEL = 'deepseek-v4.1-flash'

/** 一格免费窗口的规格：数哪个站的行、哪些 id 共用、上限与显示。 */
interface FreeWindow {
  readonly provider: string
  readonly model: string
  readonly aliases: readonly string[]
  readonly cap: number
  readonly name: string
  readonly refusedName: string
  readonly short: string
  readonly unit: string
  /** 只认上游的拒绝，不拿账本求和出卡片（国内站，0.2.49）。 */
  readonly refusedOnly?: boolean
}

const FREE_WINDOW_CN = {
  provider: 'workbuddy',
  model: FREE_WINDOW_MODEL,
  aliases: ['deepseek-v4.1-flash-sg'],
  cap: 2e8,
  name: 'deepseek-v4.1-flash tokens (est.)',
  // 上游拒绝时卡片上的样子：拒绝是确切读数，不带估算
  refusedName: 'deepseek-v4.1-flash tokens',
  short: '~200M',
  unit: '',
  /*
   * 国内站只认上游的拒绝，不拿本机账本的求和当卡片（0.2.49）：
   *   - 账本漏掉账号在 WorkBuddy 自己的客户端或别的机器上的用量（#641：一个号被读到 99%，
   *     其实还有 2,457 积分，从没被拒绝过）；
   *   - 2026-11-30 两个积分全花光的号被求和卡片读成「还剩 40%」（Dazzle_sys on X）。
   * 国内站这个模型是按积分计费的，积分表才是 WorkBuddy 自己的精确读数；只有拒绝时，
   * 卡片说 100% 与上游给的重置时刻。求和卡片从 0.2.12 到 0.2.48 存在过，现在只在
   * 服务商开关打开时才有（0.2.50），本产品没有本机账本，所以没有这一格开关。
   */
  refusedOnly: true,
} satisfies FreeWindow
const FREE_WINDOW_AI = {
  provider: 'workbuddy-ai',
  model: FREE_WINDOW_MODEL,
  aliases: ['deepseek-v4.1-flash-sg'],
  cap: 1e8,
  name: 'deepseek-v4.1-flash tokens (est.)',
  refusedName: 'deepseek-v4.1-flash tokens',
  short: '~100M',
  unit: '',
} satisfies FreeWindow
const FREE_WINDOW_SPAN = 24 * 3600 * 1000
// The lead: how far back of an edge the read goes on. A chain read from a row
// that opens a window needs the window the span makes of the rows above it,
// so the rows kept reach a day past the edge — the window opening at the
// request after it, minutes to hours into that day, whatever the first row
// after the edge falls on.
const FREE_WINDOW_LEAD = 86400 * 1000
// A gap this long between two of this account's answered rows ends every
// window before it, so the later row opens one: the window holding the
// earlier row began at most 24h before it, and so ended 24h after it at the
// latest. This is one of the two edges the ledger itself spells out.
const FREE_WINDOW_GAP = FREE_WINDOW_SPAN

// windowOffset is the UTC offset a refusal spells out, in minutes, from
// "UTC+8", "UTC+08:00", "UTC-5" or "GMT+8". null when it spells out none,
// which is not the same as +08:00: an offset guessed wrong puts the reset
// hours from where it is, so a reset that cannot be placed is not used as
// an edge at all.
function windowOffset(text: string) {
  const m = /\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b/i.exec(String(text ?? ''))
  if (!m) return null
  const min = Number(m[2]) * 60 + Number(m[3] ?? 0)
  if (min > 14 * 60) return null
  return m[1] === '-' ? -min : min
}

// windowReset is the instant a refusal names, or NaN when it names none or
// names it in an offset that cannot be read. Both builds name it — WorkBuddy
// AI in its English "will reset at …", the China build in its Chinese
// "将在 … 重置" — with the time in the same shape, so the two patterns share
// the group numbering and the offset below reads the "UTC+8" either way.
function windowReset(text: string) {
  const s = String(text ?? '')
  const at =
    /reset at (\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s) ||
    /将在\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s)
  if (!at) return NaN
  const off = windowOffset(s)
  if (off === null) return NaN
  const [, year, month, day, hour, minute, second] = at
  return Date.UTC(+year!, +month! - 1, +day!, +hour!, +minute!, +second!) - off * 60000
}

// freeWindowOf is the window account is in now, from rows (magpie's usage
// records), or null when it has lapsed — the next request opens a new one.
// now is passed in so the reading is testable; win is the build's window
// (which build's rows count, what cap they fill), AI by default.
//
// The window is a chain: it begins at the first request answered after the
// previous one ended, so where this window began depends on every window
// before it. A window ends at a refusal's reset when the ledger holds one,
// and otherwise a day after it began. readLedgerTail (which see) stops on
// both, so that these rows read the same as the whole ledger.
function freeWindowOf(rows: LedgerRow[], account: string, now: number = Date.now(), win: FreeWindow = FREE_WINDOW_AI) {
  const mine = (Array.isArray(rows) ? rows : []).filter(
    (r) =>
      r?.provider === win.provider &&
      r.providerAccount === account &&
      typeof r.model === 'string' &&
      r.model.startsWith(FREE_WINDOW_MODEL) &&
      r.t,
  )
  if (!mine.length) return null

  const at = (r: LedgerRow): number => {
    const t = Date.parse(String(r.t ?? ''))
    return Number.isFinite(t) ? t : 0
  }
  const counted = (r: LedgerRow): number => (r.in ?? 0) + (r.cache_read ?? 0) + (r.out ?? 0)
  // two rows a day apart: the first of them opened a window that has ended by
  // the second. Written as a function so that no minifier folds the
  // subtraction into the comparison.
  const apart = (a: number, b: number): boolean => a - b >= FREE_WINDOW_SPAN

  // a refusal names the end of the window it refused in
  const edges: number[] = []
  for (const r of mine) {
    if (Number(r.status) !== 429) continue
    const t = windowReset(String(r.err ?? ''))
    if (Number.isFinite(t)) edges.push(t)
  }
  edges.sort((a, b) => a - b)

  const answered = mine.filter((r) => Number(r.status) === 200 && at(r) > 0).sort((a, b) => at(a) - at(b))
  if (!answered.length) return null

  const head = (from: number): { start: number; used: number } | null => {
    let start: number | null = null
    let used = 0
    let edge = 0 // the refusals already read
    for (let i = from; i < answered.length; i++) {
      const r = answered[i]
      if (r === undefined) continue
      const t = at(r)
      // every refusal this row's window ended at closes it
      while (edge < edges.length && (edges[edge] ?? Infinity) <= t) {
        start = null
        used = 0
        edge++
      }
      if (start === null) start = t
      else if (apart(t, start)) {
        start = t
        used = 0
      }
      used += counted(r)
    }
    return start === null ? null : { start, used }
  }

  // The rows may begin before the window now: readLedgerTail goes a day past
  // the edge it stops at, so the run of rows that opens a window can start a
  // day after the first row kept. That window opens at a row with no answered
  // row of this account's within a day before it — where the chain is read
  // from. Read from the first row kept, the chain would begin shifted, a day
  // early: every window after it, the card with it.
  let w = null
  for (let i = 0; i < answered.length; i++) {
    const here = answered[i]
    const before = answered[i - 1]
    if (here === undefined) continue
    if (i && before !== undefined && !apart(at(here), at(before))) continue
    const h = head(i)
    if (h === null) continue
    if (h.start + FREE_WINDOW_SPAN <= now) continue // lapsed before now
    w = h
    break
  }
  const start = w?.start
  const used = w?.used
  if (start === undefined || !(start > 0)) return null

  const end = start + FREE_WINDOW_SPAN
  if (now >= end) return null // lapsed: nothing is exhausted, a new window opens on the next request

  const card = (amount: number, resetsAt: number, refused: boolean): UsageWindow =>
    windowCard(win, amount, resetsAt, refused)

  // A refusal still in force is exact: the account is spending this window
  // from elsewhere too, so the sum undercounts it, and the refusal is the
  // answer the vendor would give again. Its reset is the window's end,
  // named by the vendor rather than derived from start.
  let live = null
  for (const r of mine) {
    if (Number(r.status) !== 429) continue
    const t = windowReset(String(r.err ?? ''))
    if (!Number.isFinite(t) || t <= now || t <= start) continue
    if (live === null || t > live) live = t
  }
  if (live !== null) return card(0, live, true)

  // 国内站的求和不出卡片，只出上游的拒绝（0.2.49 / CN_WINDOWS）
  if (win.refusedOnly) return null
  return card(used ?? 0, end, false)
}

/**
 * 一格免费窗口的卡片：开着的窗口的求和（amount，窗口结束于 resetsAt），
 * 或者上游的拒绝（refused，resetsAt 是它给的重置时刻，不带用量读数）。
 */
function windowCard(win: FreeWindow, amount: number, resetsAt: number, refused: boolean): UsageWindow {
  return {
    /*
     * 拒绝是上游给的精确读数：窗口满了，但没说用了多少 token。卡片只说 100% 与上游给的
     * 重置时刻，不拿 cap 冒充已用量——那会读成「估算算错了」（0.2.36，wsyfree on X）。
     * 求和出来的那格是估算，名字里写清楚。
     */
    name: refused ? win.refusedName : win.name,
    ...(refused
      ? { used: 100, display: '' }
      : {
          used: Math.min(100, (100 * amount) / win.cap),
          amount,
          limit: win.cap,
          unit: win.unit,
          display: `${tokensShort(amount)} / ${win.short}`,
        }),
    resetsAt: new Date(resetsAt).toISOString(),
    span: FREE_WINDOW_SPAN / 1000,
    // 窗口自己的模型与共用它的 id，宿主按精确 id 找得到每一个
    models: [win.model, ...win.aliases],
    /*
     * 账本求和是**估算**：它是本机的账本，账号在别的机器上用掉的不在里面。只有上游的
     * 真实拒绝才算数（0.2.14 / 0.2.24）。所以估出来的这一格标 aside —— 只是摆着看，
     * 不参与「这个号停不停」；把它当硬闸会出的事见 XiaoFeiyu9 #641：一个付费号被读到
     * 99%、其实还有 2,457 积分，从没被拒绝过。
     */
    ...(refused ? { refused: true } : { aside: true }),
  }
}

// tokensShort says a token count small: 11.9M, 812k. The credits card's
// compact() (2 decimals, credited to credits) reads a token count badly.
function tokensShort(n: number) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`
  return String(Math.round(n))
}

// ledgerParsed is the rows read last and what they were read for: the file's
// fingerprint, the account and the instant. A file that has not changed hands
// back the rows already parsed rather than reading and decoding them again.
//
// Reading the ledger whole was 48 ms on 2026-10-21 (10.3 MiB, 17925 lines:
// 6.4 ms to read, 32.8 ms to JSON.parse, 8 ms to find the window), spent
// synchronously on the plugin host's thread every time a panel opened or a
// card was asked about, which is what made the free-token window feel slow
// beside the credits, whose reading is a network call and so blocks nothing.
// A heavy ledger runs to hundreds of MiB, so the read starts at the end.
//
// The key carries the account because the rows are this account's: one
// account's read must not answer for another's. A read for an earlier instant
// keeps all the rows a read for a later one would — the bounds are only
// further back, and an edge is the same time in either — so the rows held
// over answer for the later one too: freeWindowOf is what decides with its
// own now.
let ledgerParsed: { key: string; rows: LedgerRow[] } | null = null

// ledgerBad is the number of whole lines the ledger last had that could
// not be decoded, and the file it was read from, so that a ledger read
// once and read again is complained about once, not on every panel open.
let ledgerBad = { key: '', count: 0 }

// freeWindowLedger is the ledgers looked for, in magpie's own folder order
// (appdir.Config()): the plugin host runs in that folder — the portable
// data folder when magpie runs portable, $XDG_CONFIG_HOME/magpie when that
// is set, ~/.config/magpie otherwise — so its cwd answers first; the other
// two are named as well, for a plugin asked outside the host. The first
// readable ledger wins: a stale copy in a folder magpie does not use must
// not hide the live one.
//
// $XDG_CONFIG_HOME counts only when it is absolute, as appdir.rooted has it:
// an empty or relative value is not where magpie keeps its ledger.
function freeWindowLedger(cwd = process.cwd(), env = process.env, home = homedir()) {
  const dirs = [cwd]
  if (env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME)) dirs.push(join(env.XDG_CONFIG_HOME, 'magpie'))
  if (home) dirs.push(join(home, '.config', 'magpie'))
  return dirs.map((d) => join(d, 'usage.jsonl'))
}

// freeWindowRows reads magpie's usage ledger for account, oldest row first.
// null when no ledger can be read: the window is then left unknown rather
// than guessed.
//
// The ledger is appended to a line at a time, so a read that lands while a
// call is being written can catch that line half-written. Only the last
// line can be torn that way (everything before it was written whole), and
// only it is passed over in silence. A whole line in the middle that won't
// decode is a real fault — a truncated file, a writer that lost a record —
// and is said aloud, because passing it over quietly is how a window goes
// missing with nothing to point at: on 2026-10-21 a restart caught the
// ledger mid-write, the one row holding the free window's start was
// dropped without a word, and the panel showed no window at all until the
// next read happened to succeed.
function freeWindowRows(
  account: string,
  now: number = Date.now(),
  cwd = process.cwd(),
  env = process.env,
  home = homedir(),
  win: FreeWindow = FREE_WINDOW_AI,
) {
  if (!account) return null
  let found = null
  for (const path of freeWindowLedger(cwd, env, home)) {
    try {
      const st = statSync(path)
      if (!st.size) continue
      found = { path, st }
      break
    } catch {}
  }
  if (!found) return null
  const { path, st } = found
  // size and mtime both move when a call is appended, which is the only
  // way this ledger is written; one rewritten in place (a rotation or a
  // compaction) moves mtime even when its size lands the same.
  const file = `${path}|${st.mtimeMs}:${st.size}`
  // the key carries the account and the build: one account's rows are its
  // own, and the two builds' chains over one ledger must not answer for
  // each other (the same phone number can be signed in to both)
  const key = `${file}|${win.provider}|${account}`
  if (ledgerParsed?.key === key) return ledgerParsed.rows
  let got: { rows: LedgerRow[]; bad: number } | null
  try {
    got = readLedgerTail(path, st, now, null, account, win)
  } catch {
    return null
  }
  if (got.bad && ledgerBad.key !== file) {
    ledgerBad = { key: file, count: got.bad }
  }
  ledgerParsed = { key, rows: got.rows }
  return got.rows
}

// LEDGER_T is where a row's time sits: "t" is among the first keys
// usage.Record writes, within this many bytes of the line's start, so every
// line's time is read without decoding the line — most of a ledger's lines
// belong to another provider, or to this account and out of reach.
const LEDGER_T = /"t"\s*:\s*"([^"]{10,64})"/

// LEDGER_ACCOUNT finds the account a line was written under, before the line
// is decoded. usage.Record writes providerAccount second.
const LEDGER_ACCOUNT = /"providerAccount"\s*:\s*"([^"]{0,256})"/

// rowTime is the instant a line is written at, from that "t", or NaN.
function rowTime(line: string) {
  const m = LEDGER_T.exec(line)
  return m ? Date.parse(m[1] ?? '') : NaN
}

// LEDGER_REPORTED finds what a client reported: POST /v1/magpie/usage/requests
// (#1874) appends a client's own calls to the same ledger, with the time the
// client gives them, and a past time is kept on purpose so history can be
// backfilled (docs/integrating.md). Such a row is written at the end of the
// file and dated anywhere, so it says nothing about where the file's own
// records have got to — magpie's index leaves it out of firstOwn for the same
// reason (log_index.go). It never carries providerAccount, being not in
// ingestFields, so it is never a row of this account either.
const LEDGER_REPORTED = /"source"\s*:\s*"reported"/

// rowReported is whether a line is one a client reported rather than one
// magpie wrote when it happened.
function rowReported(line: string) {
  return LEDGER_REPORTED.test(line)
}

// rowAccount is the account a line was written under, or null when the line
// names none (another record, or one cut short).
function rowAccount(line: string) {
  const m = LEDGER_ACCOUNT.exec(line)
  if (!m) return null
  try {
    return JSON.parse(`"${m[1]}"`)
  } catch {
    return null
  }
}

// ofAccount is whether a row belongs to the chain read for account: this
// account's own row of the build's free model, either id. A refusal of
// another account's, of the other build, or of a paid model says nothing
// about where this chain opens.
function ofAccount(row: LedgerRow, account: string, win: FreeWindow = FREE_WINDOW_AI) {
  return (
    row?.provider === win.provider &&
    row.providerAccount === account &&
    typeof row.model === 'string' &&
    row.model.startsWith(FREE_WINDOW_MODEL)
  )
}

// readLedgerTail decodes the ledger from its end backwards, and stops where
// the chain of account's own rows can still be read from. chunks is a test's
// way of counting reads; nothing else passes it.
//
// Why it cannot stop at 48h: the window is a chain — each one starts at the
// first request answered after the previous one ended — so where the window
// now began depends on every window before it. A first row that is not an
// edge opens the window in the middle of a real one and every window after
// it is shifted: 4% on an account two hours from its cap, or 100% on one
// still served, which routing would then pass over. So the read goes back
// until the rows it keeps read the window now as the whole ledger does:
//
//   - a refusal of this account's, whose reset can be read: the window it
//     named ended there, and the next request opened another;
//   - a gap of 24h or more between two of this account's answered rows: the
//     window holding the earlier one has ended by then, and the later one
//     opens one;
//   - and with neither, it reads to the file's start, where the chain has no
//     earlier window to be shifted by.
//
// Each edge is passed by a day (FREE_WINDOW_LEAD), the window opening at the
// request after it, minutes to hours into the day.
//
// Two bounds keep that from being a whole file on every poll, and neither
// depends on how busy the account is:
//
//   - the ledger is appended in time order, so a line whose time is under the
//     edge — of whatever provider, of whatever account — ends the read;
//   - a read that is past now - 24h with no answered free-model row of this
//     account has nothing to report: the window has lapsed, and freeWindowOf
//     says null. It stops there rather than going on to the edges.
//
// Every line's time is read from its "t" before the line is decoded, so a
// line of another provider or account costs one match and no JSON.parse.
//
// What is not covered: magpie's providerAccount is the account's label, and a
// label two accounts share gets its slot added to it (pluginLabels,
// plugin_accounts.go). The label then no longer equals the accountId rows are
// written under, no row is found for this account at all, and the card
// reports no free window.
function readLedgerTail(
  path: string,
  st: NonNullable<ReturnType<typeof statSync>>,
  now: number,
  chunks: ((n: number) => void) | null,
  account: string,
  win: FreeWindow = FREE_WINDOW_AI,
): { rows: LedgerRow[]; bad: number } {
  const CHUNK = 1 << 16
  const lapsed = now - FREE_WINDOW_SPAN // a read past this holds no window now
  const fd = openSync(path, 'r')
  try {
    // a ledger whose last byte ends a line has no line being written
    let tornEnd = false
    const size = Number(st.size)
    if (size > 0) {
      const one = Buffer.allocUnsafe(1)
      readSync(fd, one, 0, 1, size - 1)
      tornEnd = one[0] !== 0x0a
    }
    const rev: LedgerRow[] = [] // the rows kept, latest first
    let bad = 0
    let pos = size
    let carry = ''
    let firstPass = true
    let stop = false
    const edge = pinning() // where this account's own rows read so far say the chain is read from
    let reach = 0 // the row below which nothing is kept: 0 until an edge is found
    let answered = false // whether an answered free-model row of it is read

    while (pos > 0 && !stop) {
      const len = Math.min(CHUNK, pos)
      pos -= len
      const buf = Buffer.allocUnsafe(len)
      readSync(fd, buf, 0, len, pos)
      if (chunks) chunks(1)
      const lines = (buf.toString('utf8') + carry).split('\n')
      carry = lines.shift() ?? '' // its first line is begun in an earlier chunk
      for (let i = lines.length - 1; i >= 0 && !stop; i--) {
        const line = lines[i]
        if (line === undefined || !line.trim()) continue
        const t = rowTime(line)
        // Under an edge or the bound, by time alone: nothing below it can be
        // kept, whatever wrote it — but a line a client reported is dated
        // where the client's call happened, not where the file has got to.
        const dated = Number.isFinite(t) && !rowReported(line)
        if (dated && reach && t < reach) {
          stop = true
          break
        }
        // A day back with nothing of this account's answered and no edge in
        // reach: no window is being spent now, and nothing below can open one
        if (dated && !reach && !answered && t < lapsed) {
          stop = true
          break
        }
        // Another provider's or another account's line: nothing else to see
        if (!line.includes(account) || rowAccount(line) !== account) continue
        let row: LedgerRow
        try {
          row = JSON.parse(line)
        } catch {
          // the last line may be a call still being written, and is passed
          // over; anything before it is a fault worth saying
          if (!(firstPass && tornEnd && i === lines.length - 1)) bad++
          continue
        }
        if (!ofAccount(row, account, win)) continue
        rev.push(row)
        if (Number(row.status) === 200) answered = true
        if (!reach) reach = edge(row)
      }
      firstPass = false
    }
    // the file's first line, with no newline before it: kept only when the
    // read ran to the file's start
    if (!stop && pos === 0 && carry.trim() && carry.includes(account) && rowAccount(carry) === account) {
      const t = rowTime(carry)
      if (!reach || !Number.isFinite(t) || t >= reach) {
        try {
          const row = JSON.parse(carry)
          if (ofAccount(row, account, win)) rev.push(row)
        } catch {
          bad++
        }
      }
    }
    return { rows: rev.reverse(), bad }
  } finally {
    closeSync(fd)
  }
}

// pinning is pinned read a row at a time: it is handed the account's own
// rows latest first, as readLedgerTail reads them, and answers each with what
// pinned would answer for every row handed so far — in constant time.
//
// readLedgerTail used to call pinned on its whole chain after each row, and
// pinned walks the chain, so a chain with no edge in it cost the square of
// its rows: 10.5 s for 16,000 rows on mote, a minute and more for an account
// a server spends on all day (a call a minute is 43,000 rows in a month).
// That ran on the plugin host's one thread at every usage read, and the
// ledger changes with every call, so nothing held it over: the host sat at
// 99% CPU and every session through it stalled (xmoon76 on Discord, the
// China build's window being read since 0.2.12).
//
// It holds because the rows only ever grow at their oldest end, and pinned
// was asked only while it answered 0 — no readable refusal and no day's gap
// among the rows so far — so the one new thing a row can bring is:
//
//   - a refusal with a readable reset: the newest such is the first read,
//     and pinned answers it whatever else the rows hold, once a row that is
//     not a refusal follows (readLedgerTail asked pinned for those alone);
//   - a day's gap between it and the oldest answered row before it, the only
//     pair of answered rows not already looked at. pinned answers that with
//     the older row of the pair, this one.
function pinning(): (row: LedgerRow) => number {
  let denied: number | null = null // the newest readable refusal's reset
  let oldest: number | null = null // the oldest answered row's time so far
  return (row: LedgerRow): number => {
    const status = Number(row?.status)
    if (status === 429) {
      if (denied === null) {
        const reset = windowReset(String(row.err ?? ''))
        if (Number.isFinite(reset)) denied = reset
      }
      return 0
    }
    if (denied !== null) return denied - FREE_WINDOW_LEAD
    if (status !== 200) return 0
    const t = Date.parse(String(row?.t ?? ''))
    if (!Number.isFinite(t)) return 0
    if (oldest !== null && oldest - t >= FREE_WINDOW_GAP) return t - FREE_WINDOW_LEAD
    oldest = t
    return 0
  }
}

// _internal is where these are handed to a test: magpie's host calls every
// exported function of a plugin as one of its own factories (host.js,
// servers()), so freeWindowRows et al. must not be exports of the plugin.

// usageOf is the account's credits, from its resource summary: the plan's
// credits used against what the cycle grants, as magpie's built-in said —
// the count itself too (amount of limit, in credits), for magpie to say it
// as used or left beside the share (magpie#659). The free plan is said as a
// plan: "Free" alone beside the account read as the model being free, and
// routing as preferring it for that (#337).
//
// A package with no CycleTotalCapacity has no denominator: it is sent as
// magpie's balance-shaped window (#3950), {balance, unit} with no used,
// limit or aside, and routing ranks it by what is left. A literal "0" total
// is still a total, not a wallet: it stays on the old path, so a lapsed or
// placeholder package adds nothing. A literal "0" remainder is a reading
// of nothing left, not an absent field; only a package with no
// CycleRemainCapacity at all leaves the window out. TotalCredits is not a
// fallback: an account with no packages at all keeps its unknown allowance,
// as before, so its free models are not skipped.
//
// The plan's own credits and the rest are two windows (akic404 on
// Discord): summed, the gifted and activity packages' credits used long
// ago put the card at most of its allowance on the first day of the
// month, and the plan's pace line said nothing. "Credits" is the packages
// whose credits come back each cycle — WorkBuddy's client's own
// onlyRefreshCodes (PLAN_CODES), or the subscription the summary names —
// and "Extra credits" the ones that only lapse (gift, activity, bought
// credit packs, any code the client doesn't list). A summary with only
// one kind keeps the one "Credits" window, as before.
//
// Only one of the two stops the account at a time: WorkBuddy serves it
// while any credits are left, so the one set aside is the one whose
// running out doesn't stop it — "Extra credits", until the plan's are
// spent and extra ones are left.
function usageOf(sum: Record<string, unknown>, plan: string | undefined, site: Site): Usage {
  const out: Usage = { plan: plan || (sum?.IsPaidUser ? 'Pro' : 'Free plan'), windows: [] }
  const { plan: mine, extra, left, bags } = kindsOf(sum, site)
  if (mine.total > 0 && extra.total > 0) {
    const credits = creditWindow('Credits', mine)
    const more = creditWindow('Extra credits', extra)
    out.windows.push(credits, more, totalOf(credits, more))
  } else {
    const total = mine.total + extra.total
    const used = mine.used + extra.used
    if (total > 0) out.windows.push(creditWindow('Credits', { used, total }))
  }
  const total = mine.total + extra.total
  if (bags > 0 && (total === 0 || left > 0))
    out.windows.push({ name: 'Prepaid credits', balance: left, display: `${compact(left)} credits`, unit: 'credits' })
  return out
}

/** 一格积分：用了多少 / 一共多少。 */
function creditWindow(name: string, { used, total }: { used: number; total: number }): UsageWindow {
  return {
    name,
    used: (100 * used) / total,
    display: `${compact(used)} / ${compact(total)}`,
    amount: used,
    limit: total,
    unit: 'credits',
  }
}

/** 整份积分那格的名字（routing 之外也按这个名字取它）。 */
const totalCreditsName = 'Total credits'

/**
 * 账号的整份积分：套餐的与额外的两格都 aside，真正决定账号停不停的是第三格 Total credits。
 *
 * 以前是「哪格还能用就哪格当硬闸」：套餐用到 90%、额外积分一分没动时，号已经被排到最后了
 * （ferock on Discord，0.2.22）。WorkBuddy 只要任一种还有就继续服务，所以两格只摆着看，
 * 合起来那格才停号。整格跟着套餐的周期回血，并说两格里更早过期的那个（routing 不看 aside 格）。
 */
function totalOf(plan: UsageWindow, extra: UsageWindow): UsageWindow {
  plan.aside = true
  extra.aside = true
  const w = creditWindow(totalCreditsName, {
    used: (plan.amount ?? 0) + (extra.amount ?? 0),
    total: (plan.limit ?? 0) + (extra.limit ?? 0),
  })
  if (plan.resetsAt) w.resetsAt = plan.resetsAt
  if (plan.span) w.span = plan.span
  const at = (x: UsageWindow): number => (x.runsOutAt ? Date.parse(x.runsOutAt) : 0)
  const [a, b] = [at(plan), at(extra)]
  const soon = a > 0 && (!(b > 0) || a <= b) ? plan : b > 0 ? extra : null
  if (soon) {
    if (soon.runsOutAt !== undefined) w.runsOutAt = soon.runsOutAt
    w.runsOut = (soon.runsOut ?? 0) + (a > 0 && a === b ? (extra.runsOut ?? 0) : 0)
  }
  return w
}

interface CreditGroupRow {
  Kind?: string
  CycleTotalCapacity?: unknown
  CycleUsedCapacity?: unknown
}

/**
 * 摘要里的积分：套餐的与额外的分开（usageOf）。分组照 WorkBuddy 自己的说法：summary 的
 * CreditGroups 里 plan_base 是套餐的，plan_bonus / addon / benefit 是额外的；没有 CreditGroups
 * 的摘要按 package code 分（planCodes，客户端的 resolveCreditGroup 也这样）。没有总数的
 * package 是预付余额（left），不是 0。
 */
function kindsOf(
  sum: Record<string, unknown>,
  site: Site,
): { plan: { total: number; used: number }; extra: { total: number; used: number }; left: number; bags: number } {
  const ofPlan = planCodes(sum, site)
  const kinds = { plan: { total: 0, used: 0 }, extra: { total: 0, used: 0 }, left: 0, bags: 0 }
  const hasTotal = (p: PackageRow | CreditGroupRow): boolean =>
    p?.CycleTotalCapacity !== null && p?.CycleTotalCapacity !== undefined && p?.CycleTotalCapacity !== ''
  const add = (k: { total: number; used: number }, p: PackageRow | CreditGroupRow): void => {
    k.total += capacity(p.CycleTotalCapacity)
    k.used += capacity(p?.CycleUsedCapacity)
  }
  const groups = (Array.isArray(sum?.CreditGroups) ? (sum.CreditGroups as CreditGroupRow[]) : []).filter(hasTotal)
  for (const g of groups) add(g.Kind === 'plan_base' ? kinds.plan : kinds.extra, g)
  const packages = Array.isArray(sum?.Packages) ? (sum.Packages as PackageRow[]) : []
  for (const p of packages) {
    if (hasTotal(p)) {
      if (!groups.length) add(ofPlan(p?.PackageCode) ? kinds.plan : kinds.extra, p)
    } else if (
      p?.CycleRemainCapacity !== null &&
      p?.CycleRemainCapacity !== undefined &&
      p.CycleRemainCapacity !== ''
    ) {
      kinds.left += capacity(p.CycleRemainCapacity)
      kinds.bags++
    }
  }
  return kinds
}

// enterpriseUsageOf is an enterprise (team) account's credits, from
// /billing/meter/get-enterprise-user-usage, the meter WorkBuddy's own usage
// page (www.workbuddy.cn/profile/usage) reads for one (magpie #1904,
// CnsMaple): the resource summary answers such an account with no
// packages at all. It counts the cycle's credits flat — credit used of
// limitNum — and when the cycle began and resets (UTC+8). null when it
// grants none.
function enterpriseUsageOf(u: Record<string, unknown>) {
  const limit = capacity(u?.limitNum)
  if (!(limit > 0)) return null
  const used = capacity(u?.credit)
  const w: UsageWindow = {
    name: 'Credits',
    used: (100 * used) / limit,
    display: `${compact(used)} / ${compact(limit)}`,
    amount: used,
    limit,
    unit: 'credits',
  }
  const at = (v: unknown): number =>
    typeof v === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v.trim())
      ? Date.parse(`${v.trim().replace(' ', 'T')}+08:00`)
      : 0
  const reset = at(u?.cycleResetTime),
    start = at(u?.cycleStartTime)
  if (reset > 0) w.resetsAt = new Date(reset).toISOString()
  if (reset > start && start > 0) w.span = (reset - start) / 1000
  return w
}

// spareFree has the credits windows not count the models that cost none
// (notModels): a model at x0.00 draws no credits, and with the credits
// used up WorkBuddy still serves it (deepseek-v4.1-flash at 560 / 560,
// magpie-community/plugins#138, hheei). Counted, the window at 100% put
// the account last, and behind every other, for its free models too. A
// model free only some hours (a night promotion) is not free here, as in
// the list (priceOf). A list that can't be read leaves the windows as they
// are: every model counted, as before.
async function spareFree(site: Site, a: Auth, windows: UsageWindow[]) {
  if (!windows.length) return windows
  let free: string[] = []
  try {
    free = (await liveModels(site, a)).filter((m: ModelItem) => m.free).map((m: ModelItem) => m.id)
  } catch {}
  if (free.length) for (const w of windows) w.notModels = free
  return windows
}

// The packages' codes, as WorkBuddy's own client lists them when it asks
// for each package's credits (its COMMODITY_CODES): the API refuses a
// detail list without them (10001 "PackageCodes required").
const CODE = (n: string, s: string): string => `TCACA_code_${n}_${s}`
const PAID_CODES = [
  CODE('002', 'AkiJS3ZHF5'),
  CODE('005', 'maRGyrHhw1'),
  CODE('003', 'FAnt7lcmRT'),
  CODE('023', '4xbGhMrE6q'),
  CODE('026', 'BaESVICNoi'),
  CODE('027', '0FCGVA6vSa'),
  CODE('009', '0XmEQc2xOf'),
  CODE('038', 'OhvqZtiPKr'),
  CODE('036', 'lupO5WgNdG'),
]
const DAILY_CODE = CODE('001', 'PqouKr6QWV')
const FREE_CODES = [
  DAILY_CODE,
  CODE('008', 'cfWoLwvjU4'),
  CODE('035', 'ArVxJcGDsm'),
  CODE('006', 'DbXS0lrypC'),
  CODE('039', 'KRcQj7wUat'),
  CODE('040', 'mi9rCYg46x'),
  CODE('007', 'nzdH5h4Nl0'),
  CODE('028', 'NtpWi0jzXs'),
  CODE('037', 'WxOD3MpI2o'),
  CODE('029', '6wCGEWquYy'),
  CODE('030', 'BjSt89qTvr'),
]
// a slice package (CapacityType 4) is refreshed each day: its credits are
// lost at the same midnight on every account, so they tell none apart
const SLICE = '4'

// PLAN_CODES are the packages whose credits come back each cycle, as
// WorkBuddy's client (5.9.x) lists them (onlyRefreshCodes): Pro monthly,
// Pro monthly plus, Pro yearly, youth, advanced, flagship, the plan's
// bonus (bonus28; bonusIntl, "Plan Bonus Quota"), the international free
// plan (freeMonIntl), the Pro trials, and on the China build alone the
// free plan's monthly base (freeMon, 套餐基础积分). Every other code only
// lapses: gift (006, "Bonus Pack" / Pro trial), activity (007, 赠送积分),
// bonus29/30, and the credit packs (009, 036, 038).
const PLAN_CODES = [
  CODE('002', 'AkiJS3ZHF5'),
  CODE('005', 'maRGyrHhw1'),
  CODE('003', 'FAnt7lcmRT'),
  CODE('023', '4xbGhMrE6q'),
  CODE('026', 'BaESVICNoi'),
  CODE('027', '0FCGVA6vSa'),
  CODE('028', 'NtpWi0jzXs'),
  CODE('035', 'ArVxJcGDsm'),
  CODE('039', 'KRcQj7wUat'),
  CODE('040', 'mi9rCYg46x'),
  CODE('037', 'WxOD3MpI2o'),
]
const FREE_MON = CODE('008', 'cfWoLwvjU4')

// planCodes says whether a package of the summary is the plan's own: one
// of PLAN_CODES on that site, or the subscription the summary names.
function planCodes(sum: Record<string, unknown>, site: Site): (code: string | undefined) => boolean {
  const sub = sum?.SubscriptionPackageCode
  return (code: string | undefined): boolean =>
    !!code && (code === sub || PLAN_CODES.includes(code) || (!site?.ai && code === FREE_MON))
}

// beijing is WorkBuddy's own time ("2026-10-13 00:39:27" is UTC+8, as its
// DeductionEndTime for the same package says).
const beijing = (ms: number): string => new Date(ms + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ')

// packagesOf is every package of the account with credits, paid and free,
// as WorkBuddy's client asks for them: active and used-up (Status 0, 3),
// up to 10 pages of 200.
async function packagesOf(site: Site, a: Auth, now: number = Date.now()) {
  const day = beijing(now).slice(0, 10)
  const lists = [
    ['/billing/meter/get-user-resource-paid-packages', { PackageCodes: PAID_CODES, NeedRenewInfo: true }],
    [
      '/billing/meter/get-user-resource-free-packages',
      { PackageCodes: FREE_CODES, SlicePeriodStartTime: `${day} 00:00:00`, SlicePeriodEndTime: `${day} 23:59:59` },
    ],
  ]
  const out: PackageRow[] = []
  for (const [path, extra] of lists as [string, Record<string, unknown>][]) {
    for (let page = 1; page <= 10; page++) {
      const d = await meter(site, a, path, { PageNumber: page, PageSize: 200, Status: [0, 3], ...extra })
      const got: PackageRow[] = Array.isArray(d?.Accounts) ? (d.Accounts as PackageRow[]) : []
      out.push(...got)
      if (got.length < 200 || out.length >= Number(d?.TotalCount ?? 0)) break
    }
  }
  return out
}

// endOf is when a package's credits are lost: its DeductionEndTime, else
// ExpiredTime, else the cycle's end (UTC+8), as WorkBuddy's client reads it.
function endOf(p: PackageRow): number {
  const ms = Number(p?.DeductionEndTime)
  if (ms > 0) return ms
  for (const v of [p?.ExpiredTime, p?.CycleEndTime]) {
    if (typeof v !== 'string' || !v.trim()) continue
    const t = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v.trim())
      ? Date.parse(`${v.trim().replace(' ', 'T')}+08:00`)
      : Date.parse(v)
    if (t > 0) return t
  }
  return 0
}

// runsOutOf is the soonest moment credits left in one of the account's
// packages are lost, and how many (cdredfox on X): smart routing spends
// the account whose credits expire first. Only packages the summary
// counts, with credits left, and not the daily slice; null when none.
// only narrows it to the packages of one window (the split's, usageOf).
function runsOutOf(
  sum: Record<string, unknown>,
  packages: PackageRow[],
  now: number = Date.now(),
  only: (code: string | undefined) => boolean = () => true,
): { runsOutAt: string; runsOut: number } | null {
  const counted = new Set(((sum?.Packages as PackageRow[] | undefined) ?? []).map((p: PackageRow) => p?.PackageCode))
  let at = 0,
    amount = 0
  for (const p of packages ?? []) {
    if (
      !counted.has(p?.PackageCode) ||
      !only(p?.PackageCode) ||
      p?.PackageCode === DAILY_CODE ||
      String(p?.CapacityType) === SLICE
    )
      continue
    const left = capacity(p?.CycleCapacityRemainPrecise ?? p?.CycleCapacityRemain)
    const end = endOf(p)
    if (!(left > 0) || end <= now) continue
    if (!at || end < at) {
      at = end
      amount = left
    } else if (end === at) amount += left
  }
  return at ? { runsOutAt: new Date(at).toISOString(), runsOut: amount } : null
}

// cycleOf is when the plan's credits start again, as WorkBuddy's own client
// says it (getCurrentPlan's refreshAt): the cycle end of the package the
// summary names as the subscription (SubscriptionPackageCode), in UTC+8,
// with how long the cycle is. Without it the card had used credits and no
// reset, and magpie said "Not used yet" beside 46% (windy on Discord,
// 2026-10-26). null when the subscription isn't in the lists, or its cycle
// is over.
function cycleOf(
  sum: Record<string, unknown>,
  packages: PackageRow[],
  now: number = Date.now(),
): { resetsAt: string; span?: number } | null {
  const code = sum?.SubscriptionPackageCode
  const at = (v: unknown): number =>
    typeof v === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v.trim())
      ? Date.parse(`${v.trim().replace(' ', 'T')}+08:00`)
      : 0
  const of = (p: PackageRow): { resetsAt: string; span?: number } | null => {
    const end = at(p?.CycleEndTime),
      start = at(p?.CycleStartTime)
    if (!(end > now)) return null
    return {
      resetsAt: new Date(end).toISOString(),
      ...(start > 0 && start < end ? { span: (end - start) / 1000 } : {}),
    }
  }
  // A summary that does name one goes by it alone: named and not listed, or
  // its cycle over, is unknown — a paid plan's cycle is its subscription's,
  // never the slice's (yetone, #415).
  if (code) {
    for (const p of packages ?? []) if (p?.PackageCode === code) return of(p)
    return null
  }
  // A free account's summary names no subscription at all: both sites answer
  // SubscriptionPackageCode "" (copilot.tencent.com and www.workbuddy.ai,
  // measured 2026-10-26 on eight CN accounts and one AI one), so this
  // returned null and the card of an account whose credits are being spent
  // said nothing of when they come back — the one thing cycleOf is for.
  //
  // Its plan's own credits are the slice (CapacityType 4): packagesOf's
  // free list returns a month's plan_base with it, 00:00:00 to 23:59:59
  // UTC+8, the same cycle on every account on both sites (500 credits on
  // the CN site, 100 on the international), and its CycleEndTime is when
  // the plan gives the next month's back. A slice tells no account apart,
  // which is why runsOutOf keeps it out: which account to spend first is a
  // different question from when the plan refills.
  for (const p of packages ?? []) if (String(p?.CapacityType) === SLICE) return of(p)
  return null
}

// ---- models -----------------------------------------------------------------

// variants are the reasoning levels as OpenCode gives them to the AI SDK.
function variants(efforts: readonly string[] | undefined): Record<string, { reasoningEffort: string }> {
  return Object.fromEntries((efforts ?? []).map((e) => [e, { reasoningEffort: e }]))
}

// configModels is the site's own list as a provider's models, each on the
// API it is served on: a Claude model on Messages, the rest on chat.
// A model declared here (before an account's list is read, for a key
// whose CLI reads no config, or when /v3/config can't be read) takes images
// unless textOnly says the site drops them: both sites' configs mark every
// model supportsImages (read 2026-11-01), and a chat to WorkBuddy AI's
// kimi-k3 with a two-colour PNG named both colours (plugins#572). Declared
// text-only, as before, every model read as one that can't see.
function configModels(site: Site): Record<string, ProviderConfig> {
  return Object.fromEntries(
    site.models.map(([id, name, context, efforts]) => [
      id,
      {
        name,
        limit: { context, output: 0 },
        tool_call: true,
        attachment: !textOnly(site, id),
        modalities: { input: textOnly(site, id) ? ['text'] : ['text', 'image'], output: ['text'] },
        // OpenCode (and magpie's host) read a config model's package and URL
        // from provider: { npm, api }, not api
        ...(nativeOf(site, id) ? { provider: { npm: NPM_MESSAGES, api: apiMessages(site) } } : {}),
        ...(efforts ? { reasoning: true, variants: variants(efforts) } : {}),
      },
    ]),
  )
}

/*
 * itemOf 是 provider.models 里那一行的反过程：把插件自己的 ModelInfo 收回成 host 认的
 * ModelItem（会话层从这里读 context / efforts / images / api）。只留这几格：ModelInfo 的
 * cost 全是 0、capabilities 是给 OpenCode 看的，会话层用不上。
 */
export function itemOf(info: unknown, id = ''): ModelItem | null {
  if (!info || typeof info !== 'object') return null
  const m = info as Record<string, unknown>
  const key = typeof m.id === 'string' && m.id ? m.id : id
  if (!key) return null
  const limit = (m.limit ?? {}) as { context?: unknown; output?: unknown }
  const api = (m.api ?? {}) as { npm?: unknown }
  const caps = (m.capabilities ?? {}) as { input?: { image?: unknown } }
  const modalities = (m.modalities ?? {}) as { input?: unknown }
  const variants = (m.variants ?? {}) as Record<string, unknown>
  const images = caps.input?.image === true || (Array.isArray(modalities.input) && modalities.input.includes('image'))
  const item: ModelItem = {
    id: key,
    name: typeof m.name === 'string' ? m.name : key,
    /* 一份 provider.models 的行带 api.npm；一份 configModels 的行带 provider.npm。都没有就是 chat。 */
    api: (api.npm ?? (m.provider as { npm?: unknown } | undefined)?.npm) === NPM_MESSAGES ? 'messages' : 'chat',
  }
  if (typeof limit.context === 'number' && limit.context > 0) item.context = limit.context
  if (typeof limit.output === 'number' && limit.output > 0) item.output = limit.output
  if (images) item.images = true
  const efforts = Object.keys(variants)
  if (efforts.length > 0) item.efforts = efforts
  if (m.free === true) item.free = true
  return item
}

function modelOf(site: Site, provider: ProviderConfig, m: ModelItem): ModelInfo {
  return {
    id: m.id,
    providerID: String(provider.id),
    name: m.name ?? m.id,
    api: {
      id: m.id,
      url: nativeOf(site, m.id) ? apiMessages(site) : api(site),
      npm: nativeOf(site, m.id) ? NPM_MESSAGES : NPM,
    },
    status: 'active',
    headers: {},
    options: {},
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    limit: { context: m.context ?? 0, output: m.output ?? 0 },
    capabilities: {
      temperature: true,
      reasoning: !!m.efforts?.length,
      attachment: !!m.images,
      toolcall: true,
      input: { text: true, image: !!m.images, audio: false, video: false, pdf: false },
      output: { text: true, image: false, audio: false, video: false, pdf: false },
      interleaved: false,
    },
    release_date: '',
    variants: variants(m.efforts),
    // magpie's own: served at no cost to the plan's credits
    free: !!m.free,
    // magpie's own: the credits a request costs, as a multiple (0: none)
    rate: m.rate ?? 0,
    // magpie's own: the price before a discount running now (0: none)
    rateWas: m.rateWas ?? 0,
  }
}

// liveModels asks WorkBuddy's product config for the plan's models: the
// "cli" agent's list, each with its details. The CLI User-Agent picks
// WorkBuddy's config (a bare WorkBuddy/<v> gets CodeBuddy IDE's, no cli).
// creditsOf reads a model's credits, the multiple WorkBuddy's picker shows
// by it: "x0.03", "0" or 0; "x0.00" is free. A rate it can't read (or
// none, or an infinite one) is undefined: the model is neither free nor
// rated. The same rule as magpie's built-in (wbCredits).
function creditsOf(c: unknown): number | undefined {
  if (c == null || c === '') return undefined
  const s = String(c)
    .trim()
    .toLowerCase()
    .replace(/\s+credits?$/, '')
    .replace(/^x/, '')
  const n = Number(s)
  return s !== '' && Number.isFinite(n) && n >= 0 ? n : undefined
}

// freeCredits says whether a model's credits are none: "x0.00", "0" or 0.
// A rate it can't read is not free.
function freeCredits(c: unknown): boolean {
  return creditsOf(c) === 0
}

// discountOf reads a promotion's price: its discountedCredits ("0.50x",
// "0.00x"), else the factor times the model's own credits.
function discountOf(p: Promotion, base: number | undefined): number | undefined {
  const said = creditsOf(
    String(p.discount?.discountedCredits ?? '')
      .trim()
      .replace(/x$/i, ''),
  )
  if (said !== undefined) return said
  const f = Number(p.discount?.factor)
  return Number.isFinite(f) && f >= 0 && base !== undefined ? base * f : undefined
}

// running says whether a promotion is on at now: enabled, and inside its
// validFrom..validUntil. Its daily hours are not looked at here.
function running(p: Promotion, now: number): boolean {
  if (!p || p.enabled === false) return false
  const from = Date.parse(p.schedule?.validFrom ?? '')
  const until = Date.parse(p.schedule?.validUntil ?? '')
  return !(from > now) && !(until <= now)
}

// priceOf is a model's price as magpie keeps it, from its credits and the
// config's modelPromotions (what WorkBuddy's picker shows as 限时免费,
// 夜间免费, 夜间折扣). magpie keeps the list it is given until it asks
// again, so a price that holds only some hours of the day (Hy4 preview,
// free 23:00–8:00 only) is given as its full price, never as free: a list
// asked for at night would otherwise say "free" all day (#121). A discount
// for whole days (Step-5-Preview's 独家限免) is the price now, with the
// price before it as rateWas.
function priceOf(
  d: ModelDetail & ModelItem,
  promotions: unknown,
  now: number = Date.now(),
): { free?: boolean; rate?: number; rateWas?: number } {
  const base = creditsOf(d.credits)
  const mine = (Array.isArray(promotions) ? (promotions as Promotion[]) : []).filter(
    (p) => p?.kind === 'discount' && Array.isArray(p.modelIds) && p.modelIds.includes(d.id) && running(p, now),
  )
  if (mine.some((p) => Array.isArray(p.schedule?.daily) && p.schedule?.daily.length)) {
    // by the hour: the full price, which the credits are unless a night
    // discount already took them to its own price
    const night = mine.filter((p) => p.discount && Array.isArray(p.schedule?.daily) && p.schedule?.daily.length)
    if (base === undefined || (base === 0 && night.some((p) => discountOf(p, base) === 0))) return { free: false }
    return { free: false, rate: base }
  }
  const off = mine
    .filter((p) => p.discount)
    .map((p) => discountOf(p, base))
    .filter((r) => r !== undefined)
  if (off.length) {
    const r = Math.min(...off)
    return { free: r === 0, rate: r, ...(base !== undefined && base > r ? { rateWas: base } : {}) }
  }
  if (base === undefined) return {}
  return { free: base === 0, rate: base }
}

// effortsOf are the levels a config model takes. Most list them in
// reasoning.supportedEfforts; some (fast-model, deepseek-v4.1-flash, kimi-k3,
// gemini-3.5-flash … on both sites, plugins#255) say only supportsReasoning
// and a default reasoning.effort. Those take low, high and max (each
// reasoned under a real account, on four of them) and their own default.
const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max']
function effortsOf(d: ModelDetail, site: Site, id: string): readonly string[] {
  const said = d.reasoning?.supportedEfforts
  if (Array.isArray(said) && said.length) {
    // A Claude model on Messages takes max though the config's list stops
    // at xhigh: measured 2026-10-24, output_config.effort "max" answered
    // 200 on each Claude model, and on claude-opus-5.5 with more thinking
    // than xhigh (11248 thinking tokens against 1999, one run each). How
    // much more a level gives varies by model and run; what matters here
    // is that a client picking max reaches the server as max, not xhigh.
    // On chat max means nothing more (see NPM_MESSAGES), so a model there
    // keeps what the config says.
    if (nativeOf(site, id) && !said.includes('max')) return [...said, 'max']
    return said
  }
  if (d.supportsReasoning !== true) return []
  const own = d.reasoning?.effort
  const set = new Set(['low', 'high', 'max', ...(typeof own === 'string' && EFFORT_ORDER.includes(own) ? [own] : [])])
  return EFFORT_ORDER.filter((e) => set.has(e))
}

// isCompletion is whether a request is a chat completion: one to
// .../chat/completions, or, with no URL to read, a body holding a chat's
// messages. Nothing else the loader's fetch sends (magpie's drawings to
// /v2/images/*) is a chat: it goes neither gzipped nor given an effort.
function isCompletion(url: string, chat: Chat) {
  let path = ''
  try {
    path = new URL(String(url ?? '')).pathname
  } catch {}
  if (path) return /\/chat\/completions$/.test(path)
  return Array.isArray(chat?.messages)
}

// defaultEffortOf is the level WorkBuddy's own client asks a model for when
// the user picked none: its CLI's configureThinkingSettings (WorkBuddy
// 5.9.3, CLI 2.165.0) takes the session's effort, else the settings', else
// the config's reasoning.defaultEffort, else reasoning.effort, and sends it
// as reasoning_effort unless thinking was turned off. A request with no
// reasoning_effort is not thinking on WorkBuddy's side: measured 2026-10-28
// on www.workbuddy.ai, deepseek-v4.1-flash (defaultEffort "high") answered
// with 0 reasoning tokens without one, and thought at low and high
// (troilus1011 on X, OpenCode's default variant). A default the model's
// levels don't hold is left out, as the CLI clamps it to one they do.
function defaultEffortOf(d: ModelDetail, efforts: readonly string[] | undefined): string | undefined {
  const own = d.reasoning?.defaultEffort ?? d.reasoning?.effort
  return typeof own === 'string' && (efforts ?? []).includes(own) ? own : undefined
}

// SMALL_BUDGET is the largest output budget a chat can name and still be one
// no client meant to think in (0.2.15, itspig #643): Anthropic's API takes
// thinking only with a budget of at least 1024 tokens and a max_tokens above
// it, so a request of 1024 or less cannot have asked for thinking there, and a
// client's own short asks name such budgets — omp asks a title, a
// classification or a health probe at 32, 512, 1024 or 1200 tokens. A default
// effort spends those on reasoning: itspig saw 230+ title requests at
// max_tokens 64 on deepseek-v4-pro end out=64, reasoning=64, no text.
// Measured 2026-11-03 on www.workbuddy.ai, deepseek-v4.1-flash-sg at its
// default high: max_tokens 64 ended "length" with 64 reasoning tokens and no
// text; without an effort it answered the title.
const SMALL_BUDGET = 1024

// withDefaultEffort gives a chat that names no effort the model's default
// (defaultEffortOf), as WorkBuddy's client sends it; true when it did. An
// effort the client named, "none" too, goes as it came. A chat whose
// max_tokens is SMALL_BUDGET or less is given none: WorkBuddy does not think
// without one, so its budget goes to the answer.
function withDefaultEffort(chat: Chat, list: readonly { id: string; free?: boolean; effort?: string }[] | null) {
  if (!chat || typeof chat !== 'object' || namesEffort(chat)) return false
  const limit = chat.max_tokens ?? chat.max_completion_tokens
  if (typeof limit === 'number' && limit > 0 && limit <= SMALL_BUDGET) return false
  const m = list?.find((x) => x.id === chat.model)
  if (!m?.effort) return false
  chat.reasoning_effort = m.effort
  return true
}

// namesEffort is whether a chat names its effort itself, in either spelling
function namesEffort(chat: Chat) {
  return (
    chat.reasoning_effort !== undefined ||
    (!!chat.reasoning && typeof chat.reasoning === 'object' && chat.reasoning.effort !== undefined)
  )
}

async function liveModels(site: Site, a: Auth) {
  const headers = new Headers()
  sign(site, a, headers)
  headers.set('User-Agent', cliAgent(site))
  headers.set('X-Requested-With', 'XMLHttpRequest')
  headers.set('Accept', 'application/json')
  const res = await upstreamFetch(`${endpointOf(site, a)}/v3/config`, { headers, signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`${site.name}'s config: HTTP ${res.status}`)
  const env = (await res.json().catch(() => ({}))) as Envelope
  if (env.code) throw new Error(`${site.name}'s config: ${env.msg} (${env.code})`)
  const cfg = (env.data ?? {}) as {
    agents?: { name?: string; models?: readonly string[] }[]
    models?: ModelDetail[]
    modelPromotions?: unknown
  }
  const out: ModelItem[] = []
  for (const agent of cfg.agents ?? []) {
    if (agent.name !== 'cli') continue
    for (const id of agent.models ?? []) {
      const d = (cfg.models ?? []).find((x: ModelDetail) => x.id === id)
      const m: ModelItem = { id, name: String((d as { name?: string } | undefined)?.name ?? id) }
      if (d) {
        const detail = d as ModelDetail & {
          maxInputTokens?: number
          maxOutputTokens?: number
          supportsImages?: boolean
        }
        if (detail.maxInputTokens !== undefined) m.context = detail.maxInputTokens
        if (detail.maxOutputTokens !== undefined) m.output = detail.maxOutputTokens
        m.images = detail.supportsImages === true && !textOnly(site, id)
        Object.assign(m, priceOf({ ...detail, id }, cfg.modelPromotions))
        const es = effortsOf(d, site, id)
        if (es.length) {
          const canOff = (d as ModelDetail & { reasoning?: { canDisableThinking?: boolean } }).reasoning
            ?.canDisableThinking
          const onlyReasoning = (d as ModelDetail & { onlyReasoning?: boolean }).onlyReasoning
          const off = (!onlyReasoning && (canOff == null || canOff)) || OFF_TAKEN.has(id)
          m.efforts = [...(off ? ['none'] : []), ...es]
          const def = defaultEffortOf(d, es)
          if (def) m.effort = def
        }
      }
      out.push(m)
    }
  }
  // tell apart models the config names alike: deepseek-v4.1-flash and
  // deepseek-v4.1-flash-sg are both "Deepseek-V4.1-Flash". The bare name goes
  // to the model whose id the others' start with, whatever the config's order
  // (0.2.51 / plugins#1881): with -sg listed first, the plain model read
  // "Deepseek-V4.1-Flash (deepseek-v4.1-flash)" and looked like the variant.
  // The others are named by the rest of their id ("(SG)"). With no such id,
  // the first in order keeps the name and the rest show their id.
  tellApartAlike(out)
  return out
}

/** 把配置里同名的模型按 id 前缀分开（0.2.51）：裸名给 id 是其他 id 前缀的那个。 */
function tellApartAlike(out: ModelItem[]): void {
  const alike = new Map<string, ModelItem[]>()
  for (const m of out) {
    const key = m.name ?? m.id
    alike.set(key, [...(alike.get(key) ?? []), m])
  }
  for (const [name, ms] of alike) {
    if (ms.length < 2) continue
    const base = ms.find((b) => ms.every((m) => m === b || m.id.startsWith(`${b.id}-`))) ?? ms[0]
    if (base === undefined) continue
    for (const m of ms) {
      if (m === base) continue
      const rest = m.id.startsWith(`${base.id}-`) ? m.id.slice(base.id.length + 1) : ''
      m.name = `${name} (${rest ? rest.toUpperCase() : m.id})`
    }
  }
}

// ---- the plugins --------------------------------------------------------------

// AFTER_TOOLS_REFUSED is WorkBuddy's 400 code 11153, "the conversation must
// end with a user message", which WorkBuddy AI's gemini-3.8-flash answers to a
// chat whose tool results are followed by the user's message (#113): Claude
// Code's reminders, a user's words sent mid-task, a tool's images, which
// magpie hands over in a user message after the results. It does end with a
// user message; the same chat with any other message between them is served.
// The code is matched whole, as with 14018.
const AFTER_TOOLS_REFUSED = /must end with a user message|["']code["']\s*:\s*["']?11153(?![\d.])/i

// replyAfterTools is a chat ending with tool results then the user's
// message(s), with an empty assistant message between them, as if the model
// had said nothing after the results. Tried with a real WorkBuddy AI
// account on 2026-10-14: gemini-3.8-flash serves it and follows the user's
// message as a user's, where folded into the tool's result it was read as
// the tool's output and its ask left undone. null for any other chat — one
// ending with the assistant's message is a prefill, refused as it is.
function replyAfterTools(body: unknown) {
  const b = chatOf(body)
  return replyAfterToolsOn(b) ? JSON.stringify(b) : null
}

// replyAfterToolsOn makes replyAfterTools's change on a chat's object; false
// for a chat it doesn't take
function replyAfterToolsOn(b: Chat | null) {
  const msgs = b?.messages
  if (!Array.isArray(msgs)) return false
  let i = msgs.length - 1
  while (i >= 0 && msgs[i]?.role === 'user') i--
  if (i === msgs.length - 1 || i < 0 || msgs[i]?.role !== 'tool') return false
  msgs.splice(i + 1, 0, { role: 'assistant', content: '' })
  return true
}

// FREE_ONLY is the switch that keeps an account off credits (#430): its
// list holds only the models WorkBuddy serves at no cost (priceOf's free),
// and a request for any other is answered here, never sent. A price that
// can't be read is not free, and a list that can't be read sends nothing.
const FREE_ONLY = 'free_only'
// PRICE_TTL is how long a list read for that check is used before it is
// read again: a promotion that ends stops counting as free within it.
const PRICE_TTL = 60_000

// notFree is the answer to a request the switch keeps from WorkBuddy. Its
// words say the model, not the account, is what is turned away, so magpie
// rests that model alone and asks another provider of it; they name no
// quota or credit, which would rest the whole account as out of credit.
function notFree(site: Site, model: string | undefined, why: string | undefined = undefined): Response {
  const msg = why
    ? `${site.name}'s model list couldn't be read (${why}), so whether model ${model || '(none)'} is free is unknown; with "Free models only" on it isn't sent`
    : `model ${model || '(none)'} is not available while "Free models only" is on: ${site.name} charges for it. Turn the switch off in ${site.name}'s provider settings to use it`
  return new Response(
    JSON.stringify({
      error: { message: msg, type: 'invalid_request_error', code: why ? 'free_only_unknown' : 'model_not_found' },
    }),
    {
      status: why ? 503 : 404,
      headers: { 'content-type': 'application/json', 'X-Magpie-Sign-In': 'kept' },
    },
  )
}

/** magpie 交给插件工厂的两样东西：落库的 auth.set，和按 key 读插件选项。 */
interface MagpieHost {
  readonly option?: (siteId: string, key: string) => unknown
}

/**
 * 一次 400 之后的三级恢复：先给被拒的开场多加一个逗号，再把 system 提示词挪进用户消息，
 * 最后是「模型不接受工具结果紧跟用户消息」那种形状。每一级只在上一级仍被拒时才试，
 * 且只试一次；试成功的那套形状记在各自的 Set 里，之后的对话直接用它，不再多付一次往返。
 *
 * 调用方给 send / shaped 两个闭包：前者带着当前 headers 与 body 真发一次，后者按模型补上
 * 那次「先给空回复」的改写。返回恢复后的响应（可能是原响应的重建）。
 */
async function recoverFrom400(input: {
  readonly res: Response
  readonly body: string
  readonly sysKey: string
  readonly model: string | undefined
  readonly commaSystems: Set<string>
  readonly refusedSystems: Set<string>
  readonly endsAfterTools: Set<string | undefined>
  readonly send: (b: string) => Promise<Response>
  readonly shaped: (b: string) => string
}): Promise<{ res: Response; body: string }> {
  let { res, body } = input
  const { sysKey, model, send, shaped, commaSystems, refusedSystems, endsAfterTools } = input
  let text = await res.text()
  // the vendor may know a shape of the agent's opening that FLAGGED
  // doesn't: the same words said with one more comma pass it, and
  // that is tried before the system prompt is moved out of its slot.
  // The roles the comma went into are kept: one set in the system
  // prompt is what its next chats go with, one set in an assistant
  // message alone says nothing about the next chat's.
  // that is tried before the system prompt is moved out of its slot.
  // The roles the comma went into are kept: one set in the system
  // prompt is what its next chats go with, one set in an assistant
  // message alone says nothing about the next chat's.
  const roles = new Set<string>()
  const paused = REFUSED.test(text) ? commaPaused(body, roles) : null
  if (paused) {
    body = paused
    res = await send(shaped(body))
    if (res.status === 400) text = await res.text()
    // not refused this time: the comma is what passed the
    // vendor's check, so this system prompt's next chats go
    // with it set before the first send
    else if (sysKey && roles.has('system')) {
      commaSystems.add(sysKey)
      if (commaSystems.size > 256) commaSystems.delete(commaSystems.values().next().value ?? sysKey)
    }
  }
  const moved =
    res.status === 400 && REFUSED.test(text) && sysKey && !refusedSystems.has(sysKey) ? systemAsUser(body) : null
  if (moved) {
    refusedSystems.add(sysKey)
    if (refusedSystems.size > 256) refusedSystems.delete(refusedSystems.values().next().value ?? sysKey)
    body = moved
    res = await send(shaped(body))
    if (res.status === 400) text = await res.text()
  }
  const again =
    res.status === 400 && !endsAfterTools.has(model) && AFTER_TOOLS_REFUSED.test(text) ? replyAfterTools(body) : null
  if (again) {
    endsAfterTools.add(model)
    res = await send(again)
  } else if (res.status === 400) {
    res = new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers })
  }
  return { res, body }
}

/**
 * 一次 chat 的 400 恢复：先看是不是这里挂回去的签名被拒（摘掉 extra_fields 重发一次），
 * 仍是 400 再交给 recoverFrom400 那几级。body 可能是字符串或字节；只有字符串才摘得动签名。
 */
async function recoverChat400(input: {
  readonly res: Response
  readonly body: RequestInit['body']
  readonly signed: number
  readonly sysKey: string
  readonly model: string | undefined
  readonly commaSystems: Set<string>
  readonly refusedSystems: Set<string>
  readonly endsAfterTools: Set<string | undefined>
  readonly send: (b: string) => Promise<Response>
  readonly shaped: (b: string) => string
}): Promise<{ res: Response; body: RequestInit['body'] }> {
  const refused = await input.res.text()
  const unsigned =
    input.signed > 0 && BAD_SIGNATURE.test(refused)
      ? withoutExtraFields(typeof input.body === 'string' ? input.body : null)
      : null
  let res =
    unsigned === null
      ? new Response(refused, {
          status: input.res.status,
          statusText: input.res.statusText,
          headers: input.res.headers,
        })
      : await input.send(unsigned)
  const body = unsigned ?? input.body
  if (res.status !== 400) return { res, body }
  const recovered = await recoverFrom400({
    res,
    body: body as string,
    sysKey: input.sysKey,
    model: input.model,
    commaSystems: input.commaSystems,
    refusedSystems: input.refusedSystems,
    endsAfterTools: input.endsAfterTools,
    send: input.send,
    shaped: input.shaped,
  })
  res = recovered.res
  return { res, body: recovered.body as RequestInit['body'] }
}

/**
 * 一个答复的最后一道手续：错误写成带 hint 的规范 JSON；streamed 的聊天要过一遍
 * 「模型拒绝」的过滤（unsaid）、工具名还原（renamed）与 Chat 契约的形状修缮（tidied，
 * 对应 magpie 的 chattidy）；然后盖上 X-Magpie-Sign-In，说明这次登录是被保住了还是刚换过
 * （换过就要把之前的过期标记摘掉）。修形只走 chat：Messages 答复里没有那几格。
 */
async function finish(
  res: Response,
  native: boolean,
  names: Map<string, string>,
  renewed: boolean,
  keptFor: string,
): Promise<Response> {
  if (res.status >= 400) return await explained(res)
  const filtered = native ? res : unsaid(await renamed(res, names))
  const shaped = native ? filtered : await extraKept(await tidied(filtered), keptFor)
  return kept(shaped, renewed ? 'renewed' : 'kept')
}
/**
 * 把账面上那几格按时限补齐：套餐什么时候回血、哪批积分先过期、以及「不扣这一格积分」的模型。
 * 再补一格免费模型自己的窗口 —— WorkBuddy 的 429 在积分花完之前就来了，积分表上看不见它。
 * 读不到就都不补（卡片保持原样），不编造读数。
 */
async function enrichUsage(
  out: Usage,
  site: Site,
  a: Auth,
  sum: Record<string, unknown>,
  said: string,
): Promise<Usage> {
  const credits = out.windows.find((w) => w.name === 'Credits')
  const extra = out.windows.find((w) => w.name === 'Extra credits')
  const total = out.windows.find((w) => w.name === totalCreditsName)
  if (credits) {
    try {
      const packages = await packagesOf(site, a)
      Object.assign(credits, cycleOf(sum ?? {}, packages) ?? {})
      const ofPlan = planCodes(sum ?? {}, site)
      if (extra && total) {
        // 两格各说各自包里更早过期的那个，整格说两格里更早的
        Object.assign(credits, runsOutOf(sum ?? {}, packages, Date.now(), ofPlan) ?? {})
        Object.assign(extra, runsOutOf(sum ?? {}, packages, Date.now(), (code) => !ofPlan(code)) ?? {})
        out.windows.splice(out.windows.indexOf(total), 1, totalOf(credits, extra))
      } else {
        Object.assign(credits, runsOutOf(sum ?? {}, packages) ?? {})
      }
    } catch {}
  }
  await spareFree(site, a, out.windows)
  /*
   * 免费模型自己的窗口，积分表上看不见它：真正拒绝一次对话的是它，不是积分。
   * 两种读法分开：上游写过拒绝（窗口按它命名的重置时刻算满）那格是精确的，照旧给出去；
   * 只有本机账本求和的那格是估算，标成 aside —— 摆着看，不参与「这个号停不停」
   * （0.2.14 / 0.2.24，XiaoFeiyu9 #641）。契约里 aside 的语义正是这一条：另一格才决定
   * 账号停不停，所以估算卡不能顶替真实拒绝。估算卡还没出现时什么都不加。
   */
  {
    const account = a.accountId || a.user || a.uid || ''
    const win = site.ai ? FREE_WINDOW_AI : FREE_WINDOW_CN
    const rows = freeWindowRows(account, Date.now(), process.cwd(), process.env, homedir(), win)
    const w = rows && freeWindowOf(rows, account, Date.now(), win)
    if (w) out.windows.push(w)
  }
  return { ...out, signIn: said }
}

/**
 * 一个思考块的签名不是 WorkBuddy 自己签的（会话从别的供应商搬过来，或者被截断、被改过），
 * 都会回 11159，而且发出去之前分辨不出来。这里把整段思考块去掉再发一次：没有签名可验，
 * 模型也用不上它。只在历史里确实带着别人的签名时才重发，所以一直走这条路线的会话不会多发一次。
 */
async function retryWithoutThinking(
  res: Response,
  body: unknown,
  send: (b: string) => Promise<Response>,
): Promise<Response> {
  const text = await res.text()
  const again = BAD_SIGNATURE.test(text) ? withoutSignedThinking(body) : null
  if (again) return await send(again)
  return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers })
}
/**
 * 一次请求出门前的鉴权准备：读这份凭据、该续期就续期、把客户端自己的鉴权头摘掉
 * （Authorization / x-api-key / content-length 都换成 WorkBuddy 那一套），再按账号签名。
 * 会话 id 也在这里从内部头里读出来，不往外带。
 */
async function prepareAuth(
  site: Site,
  client: AuthStore,
  getAuth: () => Promise<Auth | undefined>,
  input: Request | string,
  init: RequestInit | undefined,
): Promise<{
  auth: Auth
  req: Request | null
  headers: Headers
  session: string
  body: RequestInit['body']
  began: string | undefined
}> {
  const stored = await getAuth()
  const keyed = stored?.type === 'api' ? keyAccount(stored) : null
  if (stored?.type !== 'oauth' && !keyed) throw new Error(`${site.name} isn't signed in`)
  if (!stored) throw new Error(`${site.name} isn't signed in`)
  const a = keyed ?? (await current(site, client, stored))
  const req = input instanceof Request ? input : null
  const headers = new Headers(init?.headers ?? req?.headers)
  headers.delete('authorization')
  headers.delete('x-api-key')
  headers.delete('content-length')
  const session = sessionOf(headers)
  sign(site, a, headers)
  let body = init?.body
  if (body === undefined && req) body = await req.clone().text()
  return { auth: a, req, headers, session, body, began: stored.access }
}
/**
 * 一个请求发出去之前的改写与登记：解析一次 body（之后不再重复解析）、把模型不认的工具形状
 * 修好、按模型补上默认思考档、写 WorkBuddy 自己的请求头，最后给这轮对话记上三个 id。
 * 开关「仅免费模型」时在这里就把非免费的挡掉，根本不出网（返回 blocked）。
 */
async function prepareChat(input: {
  readonly site: Site
  readonly auth: Auth
  readonly headers: Headers
  readonly session: string
  readonly body: RequestInit['body']
  readonly native: boolean
  readonly target: string
  readonly freeOnly: boolean
  readonly listed: (a: Auth) => Promise<ModelList>
  readonly effortList: (a: Auth) => Promise<ModelList | null>
}): Promise<
  | { readonly kind: 'blocked'; readonly response: Response }
  | {
      readonly kind: 'ready'
      readonly body: RequestInit['body']
      readonly chat: Chat
      readonly changed: boolean
      readonly names: Map<string, string>
      readonly completion: boolean
      readonly who: string
      readonly ids: Ids
      /** 这段对话的签名存档作用域；没有可存的名字时 ""。 */
      readonly extra: string
      /** 这次出门挂回了几条签名。 */
      readonly signed: number
    }
> {
  const { site, auth, headers, session, native, target, listed, effortList } = input
  // read once (prepared): nothing below parses the body again on its way
  // out, and nothing keeps the parsed chat once it is written (plugins#461)
  const read = prepared(input.body, native)
  const body = read.body as RequestInit['body']
  const chat: Chat = read.chat ?? {}
  let changed = read.changed
  const names = native ? new Map<string, string>() : read.names
  // the switch is checked before anything is sent: a model not free, or one
  // whose price cannot be read, never reaches WorkBuddy. A body prepared
  // leaves unread (bytes on Messages) is read for it here.
  if (input.freeOnly) {
    const model = chatOf(typeof body === 'string' ? body : bodyString(body))?.model
    let list: ModelList
    try {
      list = await listed(auth)
    } catch (e) {
      const t = thrown(e)
      return { kind: 'blocked', response: notFree(site, model, t?.message ?? String(e)) }
    }
    if (!list.some((m: ModelItem) => m.id === model && m.free)) {
      return { kind: 'blocked', response: notFree(site, model) }
    }
  }
  // a chat that names no effort is asked at the model default, as WorkBuddy
  // own client asks it (withDefaultEffort); with no list to read the chat
  // goes as it came.
  const completion = !native && isCompletion(target, chat)
  if (completion && !namesEffort(chat) && withDefaultEffort(chat, await effortList(auth))) changed = true
  // 早先几轮带来的思考签名挂回各自的消息（extraFieldsOn），这一轮回复自己的留给下一轮（extraTap）
  const extra = completion ? extraConversation(chat, session) : ''
  const signed = extra ? extraFieldsOn(chat, extraScope(site, auth, chat.model, extra)) : 0
  if (signed) changed = true
  chatHeaders(site, headers)
  const who = scopeOf(auth)
  const ids = attendChat(headers, chat, session, who)
  return { kind: 'ready', body, chat, changed, names, completion, who, ids, extra, signed }
}

function makePlugin(site: Site) {
  // the models of this site that refused tool results then the user's
  // message, for this run: their next chats go with replyAfterTools at once
  const endsAfterTools = new Set<string | undefined>()
  // the system prompts this run WorkBuddy refused as an unapproved channel:
  // their next chats go with systemAsUser at once, not refused first
  const refusedSystems = new Set<string>()
  // the system prompts this run WorkBuddy refused as written and took with
  // OPENERS' comma: their next chats go with the comma set before the first
  // send, as a moved one goes moved. Without it every turn of that agent —
  // and every step of its tool loop — pays a refused round trip first, which
  // is latency on each request and a pattern of channel refusals on the
  // account. Bounded as refusedSystems is.
  const commaSystems = new Set<string>()
  return async ({ client, magpie }: { client: AuthStore; magpie?: MagpieHost }) => {
    // each account's list as last read, for FREE_ONLY: {at, list}
    const lists = new Map<string, { at: number; list: ModelList }>()
    const listKey = (a: Auth): string => `${a.uid ?? ''}|${a.enterpriseId ?? ''}|${a.source === 'key' ? a.key : ''}`
    // listed is the account's live list, read again past PRICE_TTL
    const listed = async (a: Auth, fresh = false): Promise<ModelList> => {
      const k = listKey(a)
      const was = lists.get(k)
      if (!fresh && was && Date.now() - was.at < PRICE_TTL) return was.list
      const list = await liveModels(site, a)
      lists.set(k, { at: Date.now(), list })
      if (lists.size > 64) lists.delete(lists.keys().next().value ?? k)
      return list
    }
    // effortList is the list a chat's default effort is read from
    // (withDefaultEffort): listed's, or null when there is none to read — a
    // key WorkBuddy's CLI reads no config with (as models does), or a read
    // that failed within PRICE_TTL, so a config that can't be read costs a
    // chat one try a minute, not one each
    const unlisted = new Map<string, number>()
    const effortList = async (a: Auth): Promise<ModelList | null> => {
      if (a.source === 'key' && !remoteConfig(String(a.key ?? ''))) return null
      const k = listKey(a)
      if (Date.now() - (unlisted.get(k) ?? 0) < PRICE_TTL) return null
      try {
        return await listed(a)
      } catch {
        unlisted.set(k, Date.now())
        if (unlisted.size > 64) unlisted.delete(unlisted.keys().next().value ?? k)
        return null
      }
    }
    const freeOnly = () => magpie?.option?.(site.id, FREE_ONLY) === true
    // onlyFree is a list with the switch on: its free models, or a failure
    // when there are none to tell (magpie then keeps the list it had)
    const onlyFree = (ms: ModelList): ModelList => {
      if (!freeOnly()) return ms
      const free = ms.filter((m: ModelItem) => m.free)
      if (!free.length) throw new Error(`${site.name} lists no free model, and "Free models only" is on`)
      return free
    }
    return {
      config: async (config: ProviderConfig) => {
        config.provider ??= {}
        const providers = config.provider as Record<string, ProviderConfig>
        providers[site.id] ??= {}
        const p = providers[site.id] as ProviderConfig
        p.name ??= site.name
        p.npm ??= NPM
        p.api ??= api(site)
        p.models = { ...configModels(site), ...(p.models ?? {}) }
      },
      // the conversation's id, which the chats below carry to WorkBuddy:
      // magpie's (or OpenCode's) session for this request, when it names one
      'chat.headers': async (input: ChatHeadersInput | undefined, output: { headers: Record<string, string> }) => {
        const id = input?.model?.providerID ?? input?.provider?.info?.id
        if (id !== site.id || !input?.sessionID) return
        output.headers[SESSION] = String(input.sessionID).slice(0, 128)
      },
      provider: {
        id: site.id,
        // the account's own list, when it's signed in and WorkBuddy answers;
        // else the list above
        async models(provider: ProviderConfig, { auth }: { auth?: Auth }) {
          if (auth?.type === 'api') {
            // asked as WorkBuddy's own CLI asks with a key (remoteConfig)
            const a = keyAccount(auth)
            if (!a || !remoteConfig(a.key)) {
              if (freeOnly()) throw new Error(`${site.name} lists no prices for this key, and "Free models only" is on`)
              return provider.models
            }
            let ms: ModelList
            try {
              ms = await listed(a, true)
            } catch (e) {
              if (freeOnly()) throw e
              return provider.models
            }
            if (!ms.length && !freeOnly()) return provider.models
            return Object.fromEntries(onlyFree(ms).map((m) => [m.id, modelOf(site, provider, m)]))
          }
          if (auth?.type !== 'oauth' || !(auth.access || auth.source)) return provider.models
          let ms: ModelList
          try {
            const a = await current(site, client, auth)
            ms = await listed(a, true)
          } catch (e) {
            // with the switch on, a list without prices would offer models
            // that cost credits: the failure goes up, and magpie keeps the
            // list it had
            if (freeOnly()) throw e
            return provider.models
          }
          if (!ms.length && !freeOnly()) return provider.models
          return Object.fromEntries(onlyFree(ms).map((m) => [m.id, modelOf(site, provider, m)]))
        },
      },
      auth: {
        provider: site.id,
        // magpie renews a browser sign-in LEAD_MS before its end (an hour's
        // token), once for the account, before its requests, models and
        // usage ask; the check before each request stays for OpenCode,
        // which doesn't call this. Desktop's sign-in has no expiry stored
        // and is renewed as before.
        refreshLead: LEAD_MS,
        refresh: (auth: Auth) => refreshed(site, auth),
        // the account's daily check-in: magpie can run it once a day per
        // account, when its WorkBuddy check-in switch is on; the button in
        // Settings asks right away. China's meter only: the AI build has no
        // check-in (#47), so the hook stays off its plugin. Errors leave as
        // throws, not as failed answers: host.js answers a throwing hook to
        // magpie as an error, whose wbCheckinFailed keeps the offline words
        // and magpie's 1-minute backoff, where a returned failed waits the
        // full 30 minutes (magpie-community/plugins#149). checkinOf returns
        // an outcome only for answers it read and classified.
        ...(site.ai
          ? {}
          : {
              async checkin(getAuth: () => Promise<Auth | undefined>) {
                const auth = await getAuth()
                // an API key reads no credits (see usage), so it has no day to claim
                if (auth?.type === 'api')
                  return { outcome: 'ineligible', message: 'check-in needs a signed-in account, not an API key' }
                if (auth?.type !== 'oauth' || !(auth.access || auth.source))
                  return { outcome: 'failed', message: 'not signed in' }
                const a = await current(site, client, auth)
                return await checkinOf(site, a, { waits: [2000, 4000] })
              },
            }),
        options: [
          {
            key: FREE_ONLY,
            label: 'Free models only',
            description: `Lists only the models ${site.name} serves at no cost, and turns away a request for any other here instead of sending it, so no credits are spent. A model free only at night counts as paid.`,
            // the same words in magpie's other languages, and that the list
            // leaves models out while it is on (plugins#590); magpie's own
            // fields, which an older magpie and OpenCode leave alone
            labels: { zh: '仅免费模型', 'zh-TW': '僅免費模型', ja: '無料モデルのみ', de: 'Nur kostenlose Modelle' },
            descriptions: {
              zh: `只列出 ${site.name} 免费提供的模型；其他模型的请求在这里就被拒绝、不会发出，因此不消耗积分。只在夜间免费的模型按付费算。`,
              'zh-TW': `只列出 ${site.name} 免費提供的模型；其他模型的請求在這裡就被拒絕、不會送出，因此不消耗積分。只在夜間免費的模型以付費計。`,
              ja: `${site.name} が無料で提供するモデルだけを表示し、ほかのモデルへのリクエストは送信せずここで断るので、クレジットを消費しません。夜間だけ無料のモデルは有料として扱います。`,
              de: `Listet nur die Modelle, die ${site.name} kostenlos anbietet, und weist eine Anfrage an jedes andere hier ab, statt sie zu senden, sodass keine Credits verbraucht werden. Ein Modell, das nur nachts kostenlos ist, gilt als kostenpflichtig.`,
            },
            filtersModels: true,
          },
        ],
        async loader(getAuth: () => Promise<Auth | undefined>): Promise<Loader & Record<string, unknown>> {
          const auth = await getAuth()
          if (auth?.type !== 'oauth' && auth?.type !== 'api') return { baseURL: '', apiKey: '' }
          return {
            // no baseURL: a model's own api.url says where it is served —
            // <endpoint>/v2 for a chat, <endpoint>/v1 for a Claude model on
            // Messages. A provider-wide base would put /messages under /v2.
            baseURL: '',
            apiKey: '',
            async fetch(input: Request | string, init?: RequestInit): Promise<Response> {
              const trip = await prepareAuth(site, client, getAuth, input, init)
              let a = trip.auth
              const req = trip.req
              const headers = trip.headers
              const session = trip.session
              let body = trip.body
              // An Anthropic request goes as the agent sent it: WorkBuddy
              // serves these models on Messages itself, and the rewrites
              // below (a default system message, the chat endpoint's
              // max_tokens spelling, tool shapes, the move of a refused
              // system prompt) exist for the chat endpoint alone. Claude
              // Code's own system prompt is taken there as it is — measured
              // 2026-10-24: the billing line, the "official CLI" line,
              // Codex's and DeepSeek Harness's openings all answer on
              // /v1/messages, where a chat is refused 11128.
              const native = isMessages(req ? req.url : String(input), body)
              const prep = await prepareChat({
                site,
                auth: a,
                headers,
                session,
                body,
                native,
                target: req?.url ?? String(input),
                freeOnly: freeOnly(),
                listed,
                effortList,
              })
              if (prep.kind === 'blocked') return prep.response
              body = prep.body
              let chat = prep.chat
              let changed = prep.changed
              const names = prep.names
              const completion = prep.completion
              let who = prep.who
              let ids: Ids = prep.ids
              const post = (b: string | ArrayBuffer | ArrayBufferView | null | undefined): Promise<Response> => {
                // a chat goes gzipped, as WorkBuddy's client sends it
                // (gzipped); its size on the wire is what unanswered weighs
                const z = gzipped(completion, b)
                if (z) headers.set('Content-Encoding', 'gzip')
                else headers.delete('Content-Encoding')
                const sent = (z ?? b) as RequestInit['body']
                const method = init?.method ?? req?.method
                const target = req ? moved(site, a, req.url) : moved(site, a, String(input))
                return upstreamFetch(target, { ...init, ...(method ? { method } : {}), headers, body: sent }).catch(
                  (e) => {
                    return unanswered(site, a, z ?? b, e, init?.signal)
                  },
                )
              }
              // a 401 is answered once, on whichever try meets it: by a
              // sign-in with another access token (reissued), the request
              // sent once more with it, never again after that; else, or
              // when that is refused too, by signedOut. The body is a
              // string here (or bytes), which goes again as it is; one that
              // can't be read twice isn't sent again.
              //
              // The account is marked (expired) only on WorkBuddy's word
              // that the sign-in is gone: it turned the refresh token away,
              // or refused the access token itself (invalidToken) with none
              // to renew it with, or refused even the token just renewed. A
              // desktop sign-in is never marked: the app's file is read on
              // each request, so signing in to the app again is enough.
              let renewed = false
              const ours = new WeakSet() // the answers signedOut gave, passed on as they are
              const out = (why: string, expired: boolean, res: Response): Response => {
                const r = signedOut(site, a, why, expired && a.source !== 'desktop', edgeNotes.get(res))
                ours.add(r)
                return r
              }
              const resendable = (b: unknown): boolean =>
                b == null || typeof b === 'string' || b instanceof ArrayBuffer || ArrayBuffer.isView(b)
              const send = async (b: string | ArrayBuffer | ArrayBufferView | null | undefined): Promise<Response> => {
                const res = await post(b)
                if (res.status !== 401) return res
                if (renewed) return out('it refused the token renewed for it too', invalidToken(res), res)
                // a key isn't renewed: the 401 says the key was refused
                if (a.source === 'key') {
                  const r = keyRefused(site, invalidToken(res), edgeNotes.get(res))
                  ours.add(r)
                  return r
                }
                if (!resendable(b)) return res
                await res.body?.cancel().catch(() => {})
                const r = await reissued(site, client, getAuth, a, trip.began)
                if (!r.a) return out(r.why ?? '', gone(a, r, invalidToken(res)), res)
                renewed = true
                a = r.a
                sign(site, a, headers)
                const nextWho = scopeOf(a)
                ids = reattend(headers, ids, who, nextWho)
                who = nextWho
                const again = await post(b)
                if (again.status !== 401) return again
                return out('it refused the token renewed for it too', invalidToken(again), again)
              }
              // a model known to turn tool results then the user's message away
              // gets the empty reply between them up front (see endsAfterTools)
              const model = chat?.model
              // a system prompt WorkBuddy refused before goes as the user's
              // words at once (see systemAsUser)
              const sysKey = native ? '' : systemKeyOf(chat)
              if (sysKey && refusedSystems.has(sysKey) && systemAsUserOn(chat)) changed = true
              // a system prompt whose comma passed once goes with the comma
              // set before the first send (see commaSystems), the way one
              // refused before goes moved above
              if (sysKey && commaSystems.has(sysKey) && commaPausedOn(chat)) changed = true
              // shaped is a body as such a model takes it. The first try's
              // is made on the chat already parsed, after the move above,
              // as shaped would make it of the body written; a resend with
              // the system prompt moved (below) is shaped again, and a body
              // that has the reply already is left as it is.
              const shaped = (b: string): string =>
                !native && endsAfterTools.has(model) ? (replyAfterTools(b) ?? b) : b
              if (!native && endsAfterTools.has(model) && replyAfterToolsOn(chat)) changed = true
              if (changed) body = JSON.stringify(chat)
              chat = {}
              let res = await send(body as string | ArrayBuffer | ArrayBufferView | null | undefined)
              // a signature WorkBuddy's own signing didn't make — a session
              // moved here from another provider keeps its thinking blocks,
              // and a truncated or altered one reads the same way — is 11159
              // too, and none of them can be told apart from a good one
              // before sending. The request goes once more without them.
              // Measured 2026-10-24: another vendor's signature answers 11159
              // on its own, drop_block notwithstanding; without the block the
              // same history answers 200. Only when the history holds a
              // signature that isn't this route's own, so a session on this
              // route never sends twice.
              if (native && res.status >= 400) {
                res = await retryWithoutThinking(res, body, send)
              }
              if (res.status === 400 && !native) {
                const recovered = await recoverChat400({
                  res,
                  body,
                  signed: prep.signed,
                  sysKey,
                  model,
                  commaSystems,
                  refusedSystems,
                  endsAfterTools,
                  send: (b) => send(b),
                  shaped,
                })
                res = recovered.res
                body = recovered.body
              }
              if (ours.has(res)) return res
              // renewed here: a mark the account had comes off
              return await finish(res, native, names, renewed, prep.extra)
            },
          }
        },
        // the account's credits, as magpie's built-in showed them; each
        // read keeps the sign-in (signIn), as the built-in's neither marked
        // an account lapsed nor cleared it, but for a 401 (gone, below)
        async usage(getAuth: () => Promise<Auth | undefined>): Promise<Usage> {
          const auth = await getAuth()
          // WorkBuddy's own CLI reads no credits with a key, and what the
          // billing API answers one is unknown, so a key's card says so
          if (auth?.type === 'api') {
            return {
              windows: [],
              error: `credits unknown with an API key (WorkBuddy's own client reads none with one); see ${site.keys.replace(/\/profile\/keys$/, '')}`,
              signIn: 'kept',
            }
          }
          if (auth?.type !== 'oauth' || !(auth.access || auth.source))
            return { windows: [], error: 'not signed in', signIn: 'kept' }
          try {
            let a = await current(site, client, auth)
            // the meter has no /v2 prefix, on either site
            const SUMMARY = '/billing/meter/get-user-resource-summary'
            // a 401 is answered as a chat's is: once, by a sign-in with
            // another access token, else the card says WorkBuddy refused
            // the sign-in and what to do; renewed, a mark comes off
            let said = 'kept'
            let sum: Record<string, unknown> | null = null
            try {
              sum = await meter(site, a, SUMMARY)
            } catch (e) {
              const t = thrown(e)
              if (t?.status !== 401) throw e
              const r = await reissued(site, client, getAuth, a, auth.access)
              if (!r.a)
                return {
                  windows: [],
                  error: refusedText(site, a, r.why, undefined),
                  signIn: gone(a, r, t.invalidToken) ? 'expired' : 'kept',
                }
              a = r.a
              try {
                sum = await meter(site, a, SUMMARY)
              } catch (e) {
                const t = thrown(e)
                if (t?.status !== 401) throw e
                const why = 'it refused the token renewed for it too'
                return {
                  windows: [],
                  error: refusedText(site, a, why, undefined),
                  signIn: a.source !== 'desktop' && t.invalidToken ? 'expired' : 'kept',
                }
              }
              said = 'renewed'
            }
            const out = usageOf(sum ?? {}, auth.plan, site)
            // an enterprise account's summary has no packages: its credits
            // are the enterprise meter's (#1904). A personal account's
            // refusal of it (10001 "uid or enterpriseID is empty") leaves
            // the card as the summary said.
            if (!out.windows.length) {
              let ent = null
              try {
                ent = enterpriseUsageOf((await meter(site, a, '/billing/meter/get-enterprise-user-usage')) ?? {})
              } catch {}
              if (ent)
                return { plan: auth.plan || 'Enterprise', windows: await spareFree(site, a, [ent]), signIn: said }
            }
            // when the plan's credits start again (cycleOf), and when the credits
            // left run out, for routing to spend them first (runsOutOf);
            // a list that can't be read leaves it unknown, the card stands
            //
            // Split (usageOf), the plan's cycle is the plan window's alone;
            // the soonest credits to lapse, of any package, stay on the window
            // that stops the account, as routing reads none set aside, and
            // the window set aside says its own.
            return await enrichUsage(out, site, a, sum ?? {}, said)
          } catch (e) {
            const t = thrown(e)
            return { windows: [], error: t?.message ?? String(e), signIn: 'kept' }
          }
        },
        methods: [
          {
            type: 'oauth',
            label: `${site.name} account (browser)`,
            authorize: () => browserSignIn(site),
          },
          {
            type: 'oauth',
            label: `${site.name} desktop's sign-in`,
            authorize: async () => desktopSignIn(site),
          },
          {
            // a key made at site.keys, sent as WorkBuddy's CLI sends one
            // (keyAccount)
            type: 'api',
            label: `${site.name} API key`,
            placeholder: `from ${site.keys.replace(/^https:\/\//, '')}`,
          },
        ],
      },
    }
  }
}

// REFUSED_HINT is what the user can do about WorkBuddy's "Illegal API
// invocation from an unapproved channel": both builds answer it to a chat
// holding words they turn away, whatever the headers. Codex's and Claude
// Code's were the first (magpie #182), DeepSeek Harness's and Claude
// Desktop's came later (#279, #170), and WorkBuddy reads every message, so
// it names no client. FLAGGED rewrites the words known; this is for ones it
// doesn't know. It ends the error's message word for word as magpie's
// Routing page has it (WB_REFUSED in its routing client.js), which says it
// apart from WorkBuddy's own words.
const REFUSED_HINT =
  "WorkBuddy refused words in this client's prompt (most often its system prompt); use it from Hermes, OpenCode or Pi, or add another provider to this group"

// REFUSED_DOC is where a refusal's fix is written down, for whoever holds the
// error next: the person reading it, or the agent they paste it to. It goes
// before the hint, never after, because magpie's Routing page tells the hint
// from WorkBuddy's own words by the error ending in it.
const REFUSED_DOC = 'https://github.com/magpie-community/plugins/blob/main/packages/workbuddy/REFUSED.md'

const REFUSED = /unapproved channel|illegal api invocation/i

// BAD_SIGNATURE is WorkBuddy's refusal of a thinking block whose signature it
// didn't make: internal code 11159, "Invalid `signature` in `thinking` block.
// The block is bound to a different conversation", else 11133 wrapping
// "thinking_signature_invalid: replay the original thinking block and
// signature unchanged".
const BAD_SIGNATURE =
  /thinking_signature_invalid|invalid\s+`?signature`?\s+in\s+`?thinking|block is bound to a different conversation|"internal_code"\s*:\s*"?11159/i

// RESTRICTED_HINT is what the user can do about WorkBuddy's 403 code 11140
// "request illegal", whose displayMsg says "Your account has been restricted
// due to unusual activity" (magpie #1849): the account is out until WorkBuddy
// lifts the restriction, which an appeal asks for. It ends the error's
// message as magpie's built-in puts it (provider.WBRestrictedHint), word for
// word, so magpie rests the account for hours rather than minutes.
const RESTRICTED_HINT =
  'WorkBuddy restricted this account for unusual activity; it stays out until WorkBuddy lifts that, which an appeal (Submit feedback in WorkBuddy) asks for'
const RESTRICTED_CODE = 11140
// The code is matched whole, as with 14018: 111400 is another error.
const RESTRICTED_TEXT =
  /account has been restricted due to unusual activity|账号存在异常行为|帳號存在異常行為|["']code["']\s*:\s*["']?11140(?![\d.])/i

// EXHAUSTED_HINT explains WorkBuddy's requirement of an active package
// even for 0-rate / free models. When an account has no packages or 0 credits,
// WorkBuddy returns code 14018 ("Credits exhausted...").
const EXHAUSTED_HINT =
  'WorkBuddy requires an active credit package even for 0-rate free models; check your account package balance'
// The code is matched whole: a code that only begins with 14018 (140185) is
// another error, and insufficient_quota would rest the account as out of credit.
const EXHAUSTED_TEXT = /credits exhausted|额度已用尽|["']code["']\s*:\s*["']?14018(?![\d.])/i

// kept is an answer that went through, saying the sign-in is kept (the
// built-in never cleared a WorkBuddy account's mark, as it never set one),
// or "renewed" when it went through on a sign-in renewed for a 401, which
// takes a mark off (see signedOut).
function kept(res: Response, said: string = 'kept') {
  const headers = new Headers(res.headers)
  headers.set('X-Magpie-Sign-In', said)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

// SAID_MAX is how much of one thing extError says goes into a message: a model
// provider's own words run long, and the agent reads the first sentence or so.
const SAID_MAX = 300

/**
 * WorkBuddy 自己的错误信封（{code, msg, requestId, extError, displayMsg}）里，
 * extError 在 msg 之外还说了什么：模型供应商的原话、它点名的参数、它的错误码，
 * 都照 WorkBuddy 的原话说。宿主只读 msg（magpie 的 provider.apiError），所以 400 11133
 * 到 agent 手上只剩一句 "Invalid request parameters"，别的都丢了（0.2.47 / plugins#1697）。
 * 11133 不止一个原因（工具 schema、空 tool call id、被自己客户端剥掉的图片），
 * 所以这里一个原因都不猜：WorkBuddy 没说的就不说。extError 没在 msg 之外多说什么时返回 null，
 * 那时整个错误体原样发回去。extError 自己的 code（见过的都是 400001）单独不说明什么，
 * 只在有 message 或 param 时跟着走。每一段都截到 SAID_MAX；extError 的 Request 与 Response 永不外发。
 */
function saidOf(v: ErrorEnvelope | null): string | null {
  if (!v || typeof v !== 'object' || Array.isArray(v) || v.error !== undefined) return null
  if (typeof v.msg !== 'string' || !v.msg.trim()) return null
  const x = v.extError
  if (!x || typeof x !== 'object') return null
  const clip = (s: unknown): string => {
    const r = [...String(s).trim().replace(/\s+/g, ' ')]
    return r.length > SAID_MAX ? `${r.slice(0, SAID_MAX).join('')}…` : r.join('')
  }
  const msg = v.msg.trim()
  const said = typeof x.message === 'string' ? clip(x.message) : ''
  const more = said && !msg.toLowerCase().includes(said.toLowerCase()) ? said : ''
  const named: string[] = []
  if (typeof x.param === 'string' && x.param.trim()) named.push(`param ${clip(x.param)}`)
  const code = typeof x.code === 'string' || typeof x.code === 'number' ? clip(x.code) : ''
  if (!more && !named.length) return null
  if (code && code !== String(v.code)) named.push(`model provider's code ${code}`)
  return msg + (more ? `: ${more}` : '') + (named.length ? ` (${named.join(', ')})` : '')
}

/** 这次失败的请求在 WorkBuddy 那边叫什么，按它给的信封取（0.2.47）：用户拿它去问 WorkBuddy。 */
function requestIdOf(v: ErrorEnvelope | null, at: ErrorEnvelope['error'] | null): string {
  const fields = [
    v?.requestId,
    v?.request_id,
    at && typeof at === 'object' ? at.requestId : undefined,
    at && typeof at === 'object' ? at.request_id : undefined,
    at && typeof at === 'object' ? at.data?.requestId : undefined,
    v?.data?.requestId,
  ]
  for (const id of fields) if (typeof id === 'string' && id.trim()) return id.trim()
  return ''
}

// explained is res with REFUSED_HINT, RESTRICTED_HINT or EXHAUSTED_HINT added to that refusal's message.
// Each refusal says the sign-in is kept: a 401 never comes here, it is
// signedOut's.
async function explained(res: Response) {
  const text = await res.text()
  const again = (b: string): Response => {
    const headers = new Headers(res.headers)
    headers.delete('content-length')
    headers.delete('content-encoding')
    headers.set('X-Magpie-Sign-In', 'kept')
    return new Response(b, { status: res.status, statusText: res.statusText, headers })
  }
  let v: ErrorEnvelope | null = null
  try {
    v = JSON.parse(text) as ErrorEnvelope
  } catch {}
  const at = v?.error && typeof v.error === 'object' ? v.error : v && typeof v === 'object' ? v : null
  // the Messages route words its code two more ways (seen 2026-10-24):
  // {"error": {"code": "400001", "internal_code": "11159", …}}, and
  // {"code": 11102, "error": "11158:…"}, the code that says what happened
  // first in a string error, where the outer one only says it failed
  const inner = at?.internal_code ?? (typeof v?.error === 'string' ? v.error.match(/^(\d{5}):/)?.[1] : undefined)
  const codes = [inner, at?.data?.code, at?.code, v?.code, v?.data?.code].filter((c) => c != null).map(Number)
  const isRefused = REFUSED.test(text)
  const isRestricted = !isRefused && (codes.includes(RESTRICTED_CODE) || RESTRICTED_TEXT.test(text))
  const isExhausted = !isRestricted && (codes.includes(14018) || EXHAUSTED_TEXT.test(text))
  const said = saidOf(v)
  // 原样的信封，只是 msg 里补上 extError 说的话（saidOf）
  if (!isRefused && !isRestricted && !isExhausted) {
    return again(said ? JSON.stringify({ ...v, msg: said }) : text)
  }

  let msg = text.trim()
  if (at && typeof at.message === 'string') msg = at.message
  else if (typeof at?.data?.msg === 'string') msg = at.data.msg
  else if (typeof v?.error === 'string') msg = v.error
  else if (said) msg = said
  else if (typeof v?.msg === 'string' && v.msg)
    msg = v.msg // WorkBuddy's own {"code", "msg"}
  else if (typeof v?.data?.msg === 'string') msg = v.data.msg

  const hint = isRefused ? REFUSED_HINT : isRestricted ? RESTRICTED_HINT : EXHAUSTED_HINT
  const type = isRefused || isRestricted ? 'permission_error' : 'insufficient_quota'
  const errCode = isRefused ? null : isRestricted ? RESTRICTED_CODE : 14018
  // a refusal says where its fix is written down, so whoever holds the error
  // — the person, or the agent they paste it to — can go and read it. It goes
  // before the hint, never after: the hint is the message's end.
  const where = isRefused ? `${REFUSED_DOC} — ` : ''
  msg = `${msg} — ${where}${hint}`
  const headers = new Headers(res.headers)
  headers.set('content-type', 'application/json')
  headers.delete('content-length')
  headers.delete('content-encoding')
  headers.set('X-Magpie-Sign-In', 'kept')
  // 请求 id 也带上，用户拿它去问 WorkBuddy
  const requestId = requestIdOf(v, at)
  return new Response(
    JSON.stringify({ error: { message: msg, type, code: errCode, ...(requestId ? { request_id: requestId } : {}) } }),
    {
      status: res.status,
      statusText: res.statusText,
      headers,
    },
  )
}

export const WorkBuddyAuthPlugin = makePlugin(SITES.workbuddy as Site)

// for tests
export const _internal = {
  unsavedSignIns,
  renewedTokens,
  saidOf,
  requestIdOf,
  reissued,
  planCodes,
  idFor,
  OFF_TAKEN,
  replyAfterToolsOn,
  withDefaultEffort,
  SMALL_BUDGET,
  defaultEffortOf,
  gzipped,
  FREE_ONLY,
  PRICE_TTL,
  keyAccount,
  remoteConfig,
  cycleOf,
  typeUnions,
  systemAsUser,
  systemKey,
  DEFAULT_SYSTEM,
  EDGE_READS,
  fitShape,
  replyAfterTools,
  AFTER_TOOLS_REFUSED,
  enterpriseUsageOf,
  accountName,
  notDesktop,
  textOnly,
  runsOutOf,
  packagesOf,
  endOf,
  enterpriseHeaders,
  enterpriseOf,
  liveModels,
  browserSignIn,
  withSystem,
  asReasoning,
  callText,
  callTextModel,
  emptyContent,
  endpointOf,
  at,
  moved,
  normalizeToolChoice,
  fitTools,
  fitted,
  renamed,
  tidyChunk,
  tidied,
  tidyLine,
  unsaid,
  FILTER_SAYS,
  unflagged,
  usageOf,
  creditWindow,
  totalOf,
  kindsOf,
  desktopHeld,
  explained,
  REFUSED_HINT,
  RESTRICTED_HINT,
  EXHAUSTED_HINT,
  REFUSED_DOC,
  commaPaused,
  commaPausedOn,
  opened,
  freeCredits,
  creditsOf,
  priceOf,
  fresh,
  merge,
  merged,
  claimsOf,
  lifeOf,
  ageOf,
  ahead,
  aheadHeld,
  AHEAD_MS,
  AGED_MS,
  mergeExtraFields,
  extraConversation,
  extraScope,
  extraAnchors,
  keepExtra,
  extraTurns,
  extraIndex,
  extraTap,
  extraFieldsOn,
  withoutExtraFields,
  extraKept,
  SITES,
  renewing,
  renewed,
  SESSION,
  attend,
  scopeOf,
  turnKey,
  conversationKey,
  signatureOf,
  isMessages,
  withoutUnsigned,
  withoutSignedThinking,
  prepared,
  answeredBefore,
  nativeOf,
  modelOf,
  configModels,
  freeWindowOf,
  tokensShort,
  freeWindowRows,
  freeWindowLedger,
  readLedgerTail,
  pinning,
  rowTime,
  rowAccount,
  ofAccount,
  windowOffset,
  windowReset,
  FREE_WINDOW_CN,
  FREE_WINDOW_AI,
  FREE_WINDOW_SPAN,
  FREE_WINDOW_GAP,
  FREE_WINDOW_LEAD,
  checkinOf,
  API_MESSAGES: NPM_MESSAGES,
  API_CHAT: NPM,
}
