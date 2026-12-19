/*
 * 认知复杂度阈值放宽到 60（见 biome.json 的 overrides）：协议判断本身是「一串并列的特例」，
 * 硬拆成十几个小函数会让「这里为什么要这样」散落到各处。函数间共享的那几段（鉴权准备、
 * 请求改写、400 三级恢复、401 重发、额度拼接）已经抽成模块级函数；剩下的是串在一起读才
 * 看得懂的协议流程。
 */

import { createHash, randomBytes } from 'node:crypto'
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { type OsFamily, osFamily, sdkOsLabel } from '@poietica/platform-kit'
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

const SIGN_IN = { poll: 1000, total: 5 * 60 * 1000, ask: 15000, unanswered: 3 }
const EARLY_MS = 60 * 1000
const LEAD_MS = 5 * 60 * 1000
const KEEP_RENEWED_MS = 60 * 1000
const SETTLE_MS = [250, 500, 750]
const AHEAD_MS = 10 * 86400 * 1000
const LONG_MS = 2 * AHEAD_MS
const AGED_MS = 86400 * 1000
const AHEAD_RETRY_MS = 60 * 1000
const AHEAD_RETRY_MOST = 30 * 60 * 1000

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
    app: '5.13.1',
    cli: '2.185.0',
    appName: 'WorkBuddy',
    runtime: 'local-agent',
    keys: 'https://www.workbuddy.cn/profile/keys',
    models: CN_MODELS,
    messages: true,
  },
  'workbuddy-ai': {
    id: 'workbuddy-ai',
    name: 'WorkBuddy AI',
    endpoint: 'https://www.workbuddy.ai',
    authID: 'workbuddy-desktop-ai',
    platform: 'workbuddy-ai',
    ai: true,
    app: '5.12.5',
    cli: '2.181.0',
    appName: 'workbuddy-ai',
    runtime: 'local-agent',
    keys: 'https://www.workbuddy.ai/profile/keys',
    models: AI_MODELS,
    noImages: new Set(['glm-5.3', 'glm-5.2']),
    electron: { name: 'WorkBuddyAI', chrome: '138.0.7204.251', version: '37.10.3' },
    billingLanguage: 'en',
  },
}

const OFF_TAKEN = new Set(['deepseek-v4.1-flash', 'deepseek-v4.1-flash-sg'])

function textOnly(site: Site, model: string) {
  return !!site.noImages?.has(model)
}

const VERSION_TEXT = /^\d+\.\d+\.\d+$/

function newerVersion(candidate: string, fallback: string): boolean {
  if (!VERSION_TEXT.test(candidate) || !VERSION_TEXT.test(fallback)) return false
  const a = candidate.split('.').map(Number)
  const b = fallback.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return false
}

function installedClient(
  root = '/Applications/WorkBuddy.app',
  family: OsFamily = osFamily,
): { app?: string; cli?: string } {
  if (family !== 'macos') return {}
  const out: { app?: string; cli?: string } = {}
  try {
    const plist = readFileSync(join(root, 'Contents', 'Info.plist'), 'utf8')
    const m = /<key>CFBundleShortVersionString<\/key>\s*<string>\s*([^<]+?)\s*<\/string>/.exec(plist)
    if (m?.[1] !== undefined && VERSION_TEXT.test(m[1])) out.app = m[1]
  } catch {}
  try {
    const raw = JSON.parse(
      readFileSync(join(root, 'Contents', 'Resources', 'app.asar.unpacked', 'cli', 'package.json'), 'utf8'),
    ) as { name?: unknown; version?: unknown }
    if (raw?.name === '@genie/agent-cli' && typeof raw.version === 'string' && VERSION_TEXT.test(raw.version)) {
      out.cli = raw.version
    }
  } catch {}
  return out
}

function clientVersionOf(
  site: Site,
  env: NodeJS.ProcessEnv = process.env,
  local: { app?: string; cli?: string } = installedClient(),
): { app: string; cli: string } {
  const ai = site.id === 'workbuddy-ai'
  const names = ai
    ? ['WORKBUDDY_AI_APP_VERSION', 'WORKBUDDY_AI_CLI_VERSION']
    : ['WORKBUDDY_APP_VERSION', 'WORKBUDDY_CLI_VERSION']
  const picked = (name: string, fallback: string, key: 'app' | 'cli'): string => {
    const forced = typeof env[name] === 'string' ? String(env[name]).trim() : ''
    if (VERSION_TEXT.test(forced)) return forced
    const installed = !ai ? local[key] : undefined
    return installed !== undefined && newerVersion(installed, fallback) ? installed : fallback
  }
  return {
    app: picked(names[0] ?? '', site.app, 'app'),
    cli: picked(names[1] ?? '', site.cli, 'cli'),
  }
}

const LOCAL_CLIENT = process.env.NODE_ENV === 'test' ? {} : installedClient()
const CLIENT_VERSIONS: Record<string, { app: string; cli: string }> = {
  workbuddy: clientVersionOf(SITES.workbuddy as Site, process.env, LOCAL_CLIENT),
  'workbuddy-ai': clientVersionOf(SITES['workbuddy-ai'] as Site, process.env, {}),
}
const appOf = (site: Site): string => CLIENT_VERSIONS[site.id]?.app ?? site.app
const cliOf = (site: Site): string => CLIENT_VERSIONS[site.id]?.cli ?? site.cli

const CHECKIN_PATHS = new Set(['/v2/billing/meter/checkin-activity-status', '/v2/billing/meter/daily-checkin'])

function checkinAgent(site: Site, family: OsFamily = osFamily): string {
  const e = site.electron
  const app = appOf(site)
  if (!e || newerVersion('5.12.0', app)) return ''
  const os = family === 'macos' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64'
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) ${e.name}/${app} ${site.appName}/${app} Chrome/${e.chrome} Electron/${e.version} Safari/537.36`
}

const RESOURCE_PATHS = new Set([
  '/billing/meter/get-user-resource-summary',
  '/billing/meter/get-user-resource-paid-packages',
  '/billing/meter/get-user-resource-free-packages',
])

const NPM = '@ai-sdk/openai-compatible'
const hex = (): string => randomBytes(16).toString('hex')
const api = (site: Site): string => `${site.endpoint}/v2`

const thrown = (e: unknown): Thrown => e as Thrown

const answered = (t: Thrown | undefined): boolean => typeof t?.status === 'number'

const offline = (t: Thrown | undefined): boolean => typeof t?.code === 'string'

const NPM_MESSAGES = '@ai-sdk/anthropic'
const apiMessages = (site: Site): string => `${site.endpoint}/v1`

function nativeOf(site: Site, model: string) {
  return site?.messages === true && /^claude-/i.test(String(model ?? ''))
}

class WBError extends Error {
  readonly code: number | string | undefined
  readonly status: number
  readonly said: string | undefined
  bare?: boolean
  signIn?: string
  known?: boolean
  heldAt?: number
  why?: string

  constructor(message: string, code: number | string | undefined, status: number, said: string | undefined) {
    super(message)
    this.code = code
    this.status = status
    this.said = said
  }
}

async function call(
  site: Site,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
  signal: AbortSignal = AbortSignal.timeout(30000),
): Promise<Record<string, unknown>> {
  const res = await upstreamFetch(site.endpoint + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': `WorkBuddy/${appOf(site)}`,
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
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

const CLOUD_HOSTED = [
  /^[a-z0-9-]+\.sso\.copilot\.tencent\.com$/,
  /^[a-z0-9-]+\.copilot\.qq\.com$/,
  /^[a-z0-9-]+\.sso\.codebuddy\.cn$/,
]
const IOA = new Set(['tencent.sso.copilot.tencent.com', 'tencent.sso.codebuddy.cn'])

function endpointOf(site: Site, a: Auth | undefined): string {
  const d = typeof a?.domain === 'string' ? a.domain.trim().toLowerCase() : ''
  if (!d || IOA.has(d) || a?.source === 'key') return site.endpoint
  return CLOUD_HOSTED.some((r) => r.test(d)) ? `https://${d}` : site.endpoint
}

const atHosts = new Map<string, Site>()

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

function moved(site: Site, a: Auth | undefined, url: string): string {
  const end = endpointOf(site, a)
  if (end === site.endpoint || !url.startsWith(`${site.endpoint}/`)) return url
  return end + url.slice(site.endpoint.length)
}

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
    const exp = Number(claimsOf(got.refreshToken)?.exp)
    if (exp > 0) out.refreshExpiresAt = exp * 1000
    else delete out.refreshExpiresAt
  }
  return out
}

function stale(a: Auth) {
  return !!a.expires && Date.now() >= a.expires - EARLY_MS
}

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

function lifeOf(a: Auth): number {
  const c = claimsOf(a?.access)
  const iat = Number(c?.iat)
  const exp = Number(c?.exp)
  return iat > 0 && exp > iat ? (exp - iat) * 1000 : 0
}

function ageOf(a: Auth): number {
  const iat = Number(claimsOf(a?.access)?.iat)
  return iat > 0 ? Math.max(0, Date.now() - iat * 1000) : 0
}

function ahead(a: Auth): boolean {
  if (!refreshable(a) || a.source === 'desktop') return false
  const left = (a.expires ?? 0) - Date.now()
  return left > 0 && lifeOf(a) >= LONG_MS && (left <= AHEAD_MS || ageOf(a) >= AGED_MS)
}

const renewing = new Map<string, Promise<Auth>>()
const renewed = new Map<string, { next: Auth; at: number }>()

const refusedRefresh = new Map<string, { e: WBError; at: number; access?: string; why?: string }>()
const refusedKey = (site: Site, refresh: string | undefined): string => `${site.id}\n${refresh ?? ''}`
const refusedSaid = (
  e: { readonly said?: string | undefined; readonly message?: string | undefined } | undefined,
): string => String(e?.said ?? e?.message ?? '').slice(0, 300)
const refusedWhy = (e: { readonly said?: string | undefined; readonly message?: string | undefined }): string =>
  `it refused the refresh token too (${refusedSaid(e)})`

function signInGone(e: unknown): boolean {
  if (!(e instanceof WBError)) return false
  if (e.signIn === 'expired' || Number(e.code) === 12153) return true
  const said = `${e.said ?? ''} ${e.message ?? ''}`
  return /invalid_grant/i.test(said) || (e.status === 401 && /refresh token revoked/i.test(said))
}

function refreshRefused(e: unknown): boolean {
  return e instanceof WBError && (e.status === 401 || /invalid_grant/i.test(e.message ?? '') || signInGone(e))
}

function stampOf(ms: number): string {
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const sign = off < 0 ? '-' : '+'
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`
}

function unsentWhy(why: string, at: number | undefined): string {
  return `${why}${at ? `, first at ${stampOf(at)}` : ''}; not sent to WorkBuddy: this account is held signed out until it is signed in again`
}

function refusedOnce(site: Site, a: Auth, e: WBError): void {
  if (!a.refresh) return
  const k = refusedKey(site, a.refresh)
  const was = refusedRefresh.get(k)
  const held: { e: WBError; at: number; access?: string; why?: string } = {
    ...was,
    e,
    at: was?.at || e.heldAt || Date.now(),
  }
  if (signInGone(e)) {
    if (a.access) held.access = a.access
    held.why = refusedWhy(e)
    keepInvalid(site.id, a, refusedSaid(e), held.at)
  }
  refusedRefresh.set(k, held)
  if (refusedRefresh.size > 64) {
    const first = refusedRefresh.keys().next().value
    if (first !== undefined) refusedRefresh.delete(first)
  }
}

function refusedSignIn(site: Site, a: Auth | undefined): string | undefined {
  if (!a?.refresh || !a.access || a.source === 'desktop' || a.source === 'key') return undefined
  const r = refusedRefresh.get(refusedKey(site, a.refresh))
  if (r?.access === a.access) return unsentWhy(r.why ?? refusedWhy(r.e), r.at)
  const kept = invalidAt(site.id, a)
  if (kept) return unsentWhy(`it refused the refresh token too (${kept.reason || 'WorkBuddy refused it'})`, kept.at)
  return undefined
}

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

function renew(site: Site, a: Auth, save?: (next: Auth) => Promise<unknown>) {
  const key = `${site.id}\n${a.refresh}`
  const refused = refusedRefresh.get(key)
  if (refused) {
    return Promise.reject(
      Object.assign(new WBError(refused.e.message, refused.e.code, refused.e.status, refused.e.said), {
        known: true,
        heldAt: refused.at,
        ...(signInGone(refused.e) ? { signIn: 'expired' } : {}),
      }),
    )
  }
  const kept = invalidAt(site.id, a)
  if (kept) {
    const why = kept.reason || 'WorkBuddy refused this sign-in'
    return Promise.reject(
      Object.assign(new WBError(`WorkBuddy: ${why}`, 12153, 401, why), {
        known: true,
        heldAt: kept.at,
        signIn: 'expired',
      }),
    )
  }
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
      if (renewedTokens(a, next)) await save?.(next)
      return next
    })().finally(() => renewing.delete(key))
    renewing.set(key, r)
  }
  return r.then((next) => merged(a, next))
}

function renewedTokens(a: Auth, next: Auth): boolean {
  return (['access', 'refresh', 'domain', 'tokenType'] as const).some((k) => (a[k] ?? '') !== (next[k] ?? ''))
}

const unsavedSignIns = new Map<string, Auth>()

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

function withUnsaved(site: Site, client: AuthStore | null | undefined, a: Auth): Auth {
  if (!client || a?.source === 'desktop') return a
  const unsaved = unsavedFor(site, a)
  return unsaved ? merged(a, unsaved.next) : a
}

async function savedElsewhere(
  getAuth: (() => Promise<Auth | undefined>) | undefined,
  not: readonly string[],
  survey = false,
): Promise<Auth | null> {
  if (typeof getAuth !== 'function') return null
  for (const ms of survey ? [0, ...SETTLE_MS] : [0]) {
    if (ms) await sleep(ms)
    const now = await getAuth().catch(() => null)
    if (now?.type === 'oauth' && now.source !== 'desktop' && now.access && !not.includes(now.access)) {
      return now
    }
  }
  return null
}

function merged(a: Auth, next: Auth): Auth {
  const out: Auth = { ...a }
  for (const k of TOKEN_FIELDS) if (k in next) out[k] = next[k]
  return out
}
const TOKEN_FIELDS = ['access', 'refresh', 'expires', 'refreshExpiresAt', 'domain', 'tokenType']

async function keptSaid(site: Site, client: AuthStore | null | undefined, e: unknown, early: boolean): Promise<void> {
  const t = thrown(e)
  const net =
    e instanceof Error
      ? ((e.cause as { code?: unknown } | undefined)?.code ?? (e as { code?: unknown }).code)
      : undefined
  const why = `${t?.message ?? String(e)}${!(e instanceof WBError) && typeof net === 'string' && !String(t?.message ?? '').includes(net) ? ` (${net})` : ''}`
  const when = early ? 'ahead of its end' : 'near its end'
  const next = early ? 'tried again after a wait' : 'tried again at the next request'
  try {
    await client?.app?.log?.({
      body: {
        service: site.id,
        level: 'warn',
        message: `renewing the ${site.name} sign-in ${when} failed: ${why}; its current access token is kept, and renewal is ${next}`,
      },
    })
  } catch {}
}

async function goneSaid(site: Site, client: AuthStore | null | undefined, e: unknown, early: boolean): Promise<void> {
  const t = thrown(e)
  const net =
    e instanceof Error
      ? ((e.cause as { code?: unknown } | undefined)?.code ?? (e as { code?: unknown }).code)
      : undefined
  const why = `${t?.message ?? String(e)}${!(e instanceof WBError) && typeof net === 'string' && !String(t?.message ?? '').includes(net) ? ` (${net})` : ''}`
  const when = early ? 'ahead of its end' : 'near its end'
  try {
    await client?.app?.log?.({
      body: {
        service: site.id,
        level: 'warn',
        message: `renewing the ${site.name} sign-in ${when} failed: ${why}; WorkBuddy said the sign-in is gone, so it is marked and its requests are answered signed out until it is signed in again`,
      },
    })
  } catch {}
}

async function fresh(site: Site, client: AuthStore | null, a: Auth, getAuth?: () => Promise<Auth | undefined>) {
  const unsaved = client && a.source !== 'desktop' ? unsavedFor(site, a) : undefined
  if (unsaved) {
    a = merged(a, unsaved.next)
    if (await saveRenewed(site, client, a)) for (const k of unsaved.keys) unsavedSignIns.delete(k)
  }
  const early = !stale(a)
  const key = aheadKey(site, a)
  const known = refusedSignIn(site, a)
  if (known) {
    const saved = await savedElsewhere(getAuth, [a.access ?? ''], true)
    if (saved) return await fresh(site, client, saved, getAuth)
    throw Object.assign(new Error(`WorkBuddy token refresh: ${known}`), {
      signIn: 'expired',
      known: true,
      why: known,
    })
  }
  if (early && !ahead(a)) return a
  if (early && aheadWaiting(key)) return a
  if (!refreshable(a)) {
    if (a.access) return a
    throw new Error('this WorkBuddy account is signed out; sign in again')
  }
  try {
    const next = await renew(site, a, (n) => saveRenewed(site, client, n, a.refresh))
    if (early && next.access === a.access) aheadFailed(key)
    else aheadHeld.delete(key)
    return next
  } catch (e) {
    const t = thrown(e)
    if (e instanceof WBError && signInGone(e) && a.source !== 'desktop') {
      const saved = await savedElsewhere(getAuth, [a.access ?? ''], true)
      if (saved) return await fresh(site, client, saved, getAuth)
      refusedOnce(site, a, e)
      if (t?.known) {
        throw Object.assign(new Error(`WorkBuddy token refresh: ${t.said ?? t.message ?? e}`), {
          signIn: 'expired',
          known: true,
          why: unsentWhy(refusedWhy(t), refusedRefresh.get(refusedKey(site, a.refresh))?.at),
        })
      }
      await goneSaid(site, client, e, early)
      throw Object.assign(new Error(`WorkBuddy token refresh: ${t?.said ?? t?.message ?? e}`), {
        signIn: 'expired',
        known: true,
        why: refusedWhy(t),
      })
    }
    if (early) aheadFailed(key)
    if (a.access) {
      await keptSaid(site, client, e, early)
      return a
    }
    if (t?.bare) throw e
    throw new Error(`WorkBuddy token refresh: ${t?.said ?? t?.message ?? e}`)
  }
}

async function refreshed(site: Site, auth: Auth) {
  if (auth?.type !== 'oauth' || auth.source === 'desktop' || !auth.access || !auth.refresh) return undefined
  const unsaved = unsavedFor(site, auth)
  let next: Auth | undefined = unsaved && merged(auth, unsaved.next)
  if (unsaved) for (const k of unsaved.keys) unsavedSignIns.delete(k)
  const known = refusedSignIn(site, next ?? auth)
  if (known) throw Object.assign(new Error(`WorkBuddy token refresh: ${known}`), { signIn: 'expired' })
  if (!next || (next.expires && next.expires - Date.now() <= LEAD_MS)) {
    const a = next ?? auth
    if (!refreshable(a)) throw new Error('this WorkBuddy account is signed out; sign in again')
    try {
      next = await renew(site, a)
    } catch (e) {
      const t = thrown(e)
      if (e instanceof WBError && refreshRefused(e)) refusedOnce(site, a, e)
      if (e instanceof WBError && signInGone(e)) {
        if (t?.known) {
          throw Object.assign(
            new Error(
              `WorkBuddy token refresh: ${unsentWhy(
                refusedWhy(t),
                refusedRefresh.get(refusedKey(site, a.refresh))?.at ?? t.heldAt,
              )}`,
            ),
            { signIn: 'expired' },
          )
        }
        throw Object.assign(new Error(`WorkBuddy token refresh: ${t.said ?? t.message ?? e}`), {
          signIn: 'expired',
        })
      }
      if (t?.bare) throw e
      throw new Error(`WorkBuddy token refresh: ${t?.said ?? t?.message ?? e}`)
    }
  }
  const out: Auth = {}
  for (const k of TOKEN_FIELDS) if (k in next && next[k] !== auth[k]) out[k] = next[k]
  return Object.keys(out).length ? out : undefined
}

function sign(site: Site, a: Auth, headers: Headers) {
  headers.set('Authorization', `Bearer ${a.access}`)
  headers.set('X-User-Id', a.uid ?? '')
  if (a.source === 'key') {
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
  headers.set('X-IDE-Version', appOf(site))
  for (const [k, v] of Object.entries(enterpriseHeaders(a))) headers.set(k, v)
}

function cliAgent(site: Site) {
  const app = appOf(site)
  return `WorkBuddy/${app} ${site.appName}/${app} CLI/${cliOf(site)}`
}

const OPENAI_SDK = '7.39.0'
const NODE = 'v22.21.1'
const SDK_ARCH: Record<string, string> = { x64: 'x64', arm64: 'arm64', arm: 'arm', ia32: 'x32', x32: 'x32' }
const customModel = (model: string | undefined): boolean => typeof model === 'string' && /^custom(-local)?:/.test(model)

function chatHeaders(site: Site, headers: Headers, model?: string) {
  if (customModel(model)) {
    headers.delete('X-Private-Data')
    headers.delete('X-Agent-Intent')
  } else {
    headers.set('X-Private-Data', 'true')
  }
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

function keyAccount(auth: Auth) {
  const key = typeof auth?.key === 'string' ? auth.key.trim() : ''
  if (!key) return null
  return { key, access: key, uid: `anonymous_${key.slice(-8)}`, source: 'key' }
}

const remoteConfig = (key: string): boolean => /^(ck_|pt_)/.test(key)

function enterpriseHeaders(a: Auth): Record<string, string> {
  const id = typeof a?.enterpriseId === 'string' ? a.enterpriseId.trim() : ''
  return id ? { 'X-Enterprise-Id': id, 'X-Tenant-Id': id } : {}
}

interface AccountRow {
  readonly uid?: string
  readonly enterpriseId?: string
  readonly enterpriseName?: string
  readonly type?: string
  readonly lastLogin?: boolean
}

async function enterpriseOf(site: Site, a: Auth, who: Record<string, unknown>) {
  const name = (x: AccountRow | Record<string, unknown> | null | undefined) =>
    typeof x?.enterpriseName === 'string' ? x.enterpriseName.trim() : ''
  const own = typeof who?.enterpriseId === 'string' ? who.enterpriseId.trim() : ''
  const type = String(who?.type ?? '')
    .trim()
    .toLowerCase()
  if (!own && (!type || type === 'personal')) return { id: '', name: '' }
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

function accountName(who: Record<string, unknown>, ent: { id: string; name: string } | null): string {
  const person = String(who?.nickname || who?.phoneNumber || who?.uid || '')
  if (!ent?.id) return person
  const team = ent.name || `enterprise ${ent.id.slice(-6)}`
  return person ? `${person} · ${team}` : team
}

const SESSION = 'x-magpie-workbuddy-session'

const STATE_KEEP = 256
const OFFLINE_FOR = 7 * 24 * 3600 * 1000
const INVALID_KEEP = 64

interface InvalidMark {
  readonly at: number
  readonly reason: string
  readonly tokens: string
}

interface SiteState {
  moved?: string[]
  comma?: string[]
  afterTools?: string[]
  offline?: Record<string, number>
  invalid?: Record<string, InvalidMark>
}

interface PluginState {
  salt: string
  sites: Record<string, SiteState>
}

export interface WorkBuddyClientState {
  load(): string | null
  save(json: string): void
}

let stateBackend: WorkBuddyClientState | null = null
let STATE: PluginState = { salt: '', sites: {} }

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function readState(raw: string | null): PluginState {
  let v: unknown = null
  try {
    v = raw === null ? null : JSON.parse(raw)
  } catch {}
  const state: PluginState = { salt: '', sites: {} }
  if (!isRecord(v)) return state
  if (typeof v.salt === 'string' && /^[0-9a-f]{32}$/.test(v.salt)) state.salt = v.salt
  if (!isRecord(v.sites)) return state
  for (const [id, site] of Object.entries(v.sites)) {
    if (!isRecord(site)) continue
    const out: SiteState = {}
    for (const kind of ['moved', 'comma', 'afterTools'] as const) {
      const list = site[kind]
      if (Array.isArray(list)) {
        out[kind] = list.filter((x): x is string => typeof x === 'string').slice(-STATE_KEEP)
      }
    }
    if (isRecord(site.offline)) {
      const offline: Record<string, number> = {}
      for (const [k, t] of Object.entries(site.offline)) if (typeof t === 'number') offline[k] = t
      out.offline = offline
    }
    if (isRecord(site.invalid)) {
      const invalid: Record<string, InvalidMark> = {}
      for (const [k, m] of Object.entries(site.invalid)) {
        if (!isRecord(m)) continue
        if (typeof m.at !== 'number' || typeof m.reason !== 'string' || typeof m.tokens !== 'string') continue
        invalid[k] = { at: m.at, reason: m.reason, tokens: m.tokens }
      }
      out.invalid = invalid
    }
    state.sites[id] = out
  }
  return state
}

function saveState(): void {
  if (stateBackend === null) return
  try {
    stateBackend.save(JSON.stringify(STATE))
  } catch {}
}

export function configureWorkBuddyState(backend: WorkBuddyClientState | null): void {
  stateBackend = backend
  STATE = readState(backend?.load() ?? null)
  refusedRefresh.clear()
  renewing.clear()
  renewed.clear()
  aheadHeld.clear()
  unsavedSignIns.clear()
  desktopHeld.clear()
}

function salt(): string {
  if (!STATE.salt) {
    STATE.salt = hex()
    saveState()
  }
  return STATE.salt
}

type LearnedKind = 'moved' | 'comma' | 'afterTools'

function learnedHas(siteId: string, kind: LearnedKind, value: string | undefined): boolean {
  if (value === undefined) return false
  const list = STATE.sites[siteId]?.[kind]
  return Array.isArray(list) && list.includes(value)
}

function siteState(siteId: string): SiteState {
  const existing = STATE.sites[siteId]
  if (existing !== undefined) return existing
  const created: SiteState = {}
  STATE.sites[siteId] = created
  return created
}

function learnedAdd(siteId: string, kind: LearnedKind, value: string | undefined): void {
  if (value === undefined) return
  const site = siteState(siteId)
  const list = (Array.isArray(site[kind]) ? site[kind] : []).filter((x) => x !== value)
  list.push(value)
  site[kind] = list.slice(-STATE_KEEP)
  saveState()
}

function digestOf(text: string): string {
  return text ? createHash('sha256').update(text).digest('hex') : ''
}

function offlineHas(siteId: string, id: string, now: number = Date.now()): boolean {
  const at = STATE.sites[siteId]?.offline?.[id]
  return typeof at === 'number' && now - at < OFFLINE_FOR
}

function keepOffline(siteId: string, id: string, at: number = Date.now()): void {
  const site = siteState(siteId)
  const out: [string, number][] = Object.entries(site.offline ?? {}).filter(
    ([k, t]) => k !== id && at - t < OFFLINE_FOR,
  )
  out.push([id, at])
  site.offline = Object.fromEntries(out.slice(-STATE_KEEP))
  saveState()
}

function dropOffline(siteId: string, id: string): void {
  const offline = STATE.sites[siteId]?.offline
  if (offline === undefined || !(id in offline)) return
  delete offline[id]
  saveState()
}

function shownOffline(siteId: string, ms: Record<string, unknown>): Record<string, unknown> {
  const now = Date.now()
  const keys = Object.keys(ms)
  if (!keys.some((id) => offlineHas(siteId, id, now))) return ms
  return Object.fromEntries(Object.entries(ms).filter(([id]) => !offlineHas(siteId, id, now)))
}

function invalidKey(a: Auth | undefined): string {
  if (!a || typeof a !== 'object' || a.source === 'desktop' || a.source === 'key') return ''
  if (typeof a.uid !== 'string' || !a.uid || a.uid.startsWith('anonymous_')) return ''
  const ent = typeof a.enterpriseId === 'string' ? a.enterpriseId.trim() : ''
  return createHash('sha256').update(`sign-in\n${a.uid}\n${ent}`).digest('hex')
}

function tokenDigest(a: Auth | undefined): string {
  return createHash('sha256')
    .update(`${a?.access ?? ''}\n${a?.refresh ?? ''}`)
    .digest('hex')
}

function invalidAt(siteId: string, a: Auth | undefined): { at: number; reason: string } | undefined {
  const key = invalidKey(a)
  if (!key) return undefined
  const held = STATE.sites[siteId]?.invalid?.[key]
  if (!held) return undefined
  if (held.tokens !== tokenDigest(a)) {
    if (typeof held.tokens === 'string') dropInvalid(siteId, key)
    return undefined
  }
  return { at: held.at, reason: held.reason }
}

function keepInvalid(siteId: string, a: Auth, reason: string, at: number = Date.now()): void {
  const key = invalidKey(a)
  if (!key) return
  const site = siteState(siteId)
  const out = Object.entries(site.invalid ?? {}).filter(([k]) => k !== key)
  out.push([key, { at, reason: reason.slice(0, 300), tokens: tokenDigest(a) }])
  site.invalid = Object.fromEntries(out.slice(-INVALID_KEEP))
  saveState()
}

function dropInvalid(siteId: string, key: string): void {
  const invalid = STATE.sites[siteId]?.invalid
  if (invalid === undefined || !(key in invalid)) return
  delete invalid[key]
  saveState()
}

interface Ids {
  readonly set: string[]
  readonly turn: string
  readonly conv: string
}

function idFor(kind: string, key: string | readonly string[]) {
  const h = createHash('sha256').update(`${salt()}|${kind}|`)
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

function signatureOf(content: unknown) {
  return signatureParts(content).join('')
}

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

function hasBlock(m: Record<string, unknown> | ChatMessage | null | undefined, type: string) {
  const content = m?.content
  if (!Array.isArray(content)) return false
  return (content as readonly unknown[]).some((p) => (p as { type?: unknown } | null)?.type === type)
}

function turnKey(chat: Chat) {
  return turnParts(chat).join('')
}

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

function conversationKey(chat: Chat, session: string) {
  return conversationParts(chat, session).join('')
}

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

function withoutUnsigned(body: unknown) {
  const b = chatOf(body)
  return unsignedOn(b) ? JSON.stringify(b) : body
}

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

function bytesOf(body: unknown): Uint8Array | null {
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  return null
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function asSchema(v: unknown): JsonSchema | JsonSchema[] | null {
  if (v === null || typeof v !== 'object') return null
  return Array.isArray(v) ? (v as JsonSchema[]) : (v as JsonSchema)
}

function asOne(v: unknown): JsonSchema | null {
  const s = asSchema(v)
  return s !== null && !Array.isArray(s) ? s : null
}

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

function sessionOf(headers: Headers) {
  const s = String(headers.get(SESSION) ?? '').trim()
  headers.delete(SESSION)
  return s.slice(0, 128)
}

function attend(
  headers: Headers,
  body: string | ArrayBuffer | Uint8Array | null | undefined,
  session: string,
  who = '',
) {
  return attendChat(headers, chatOf(body), session, who)
}

function attendChat(headers: Headers, chat: Chat | null, session: string, who = '') {
  const read = chat ?? {}
  const conv = conversationParts(read, session)
  const turn = turnParts(read)
  const ids: Ids = {
    set: [],
    turn: turn.length ? idFor('turn', [...conv, '|', ...turn]) : '',
    conv: conv.length ? idFor('conversation', conv) : '',
  }
  return setIds(headers, ids, who)
}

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

function scopeOf(a: Auth) {
  return `${a?.uid ?? ''}|${a?.enterpriseId ?? ''}|${a?.source === 'key' ? (a.key ?? '') : ''}`
}

function reattend(headers: Headers, ids: Ids, was: string, now: string) {
  if (was === now) return ids
  for (const h of ids.set) headers.delete(h)
  return setIds(headers, ids, now)
}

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

function extraConversation(chat: Chat, session: string): string {
  const parts = conversationParts(chat, session)
  return parts.length ? idFor('extra-conversation', parts) : ''
}

function extraScope(site: Site, a: Auth, model: unknown, conversation: string): string {
  if (!conversation || typeof model !== 'string' || !model) return ''
  return idFor('extra', [site.id, '|', scopeOf(a), '|', model, '|', conversation])
}

function textOfContent(c: ChatMessage['content']): string {
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  return c.map((p) => (typeof p === 'string' ? p : typeof p?.text === 'string' ? p.text : '')).join('')
}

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
    extraTurns.delete(turn)
    extraTurns.set(turn, t)
    n++
  }
  return n
}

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

function tapLine(tap: { chunk(v: unknown): void }, l: string): void {
  const m = /^data:\s?(.*)$/.exec(l)
  const data = m?.[1]
  if (data === undefined || data === '[DONE]') return
  try {
    tap.chunk(JSON.parse(data))
  } catch {}
}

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

const FLAGGED: readonly (readonly [RegExp, string])[] = [
  [/x-anthropic-billing-header:[^\n]*\n?/gi, ''],
  [/You are Claude Code, Anthropic['’]s official CLI for Claude/gi, "You are Claude Code, Anthropic's CLI for Claude"],
  [/Main branch \(you will usually use this for PRs\)/gi, 'Main branch (usually the base for PRs)'],
  [
    /(?<!the )Codex CLI is an open source project led by OpenAI\./gi,
    'The Codex CLI is an open source project led by OpenAI.',
  ],
  [/You are an AI agent powered by DeepSeek Harness\.?/gi, 'You are an AI agent, powered by DeepSeek Harness.'],
  [
    /Web GUI whose URL the runtime context names\.\s+When the user refers/gi,
    'Web GUI whose URL the runtime context names. The interface, when the user refers',
  ],
]

function unflagged(text: string) {
  for (const [re, to] of FLAGGED) text = text.replace(re, to)
  return text
}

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

const FILE_TEXT_MAX = 64 * 1024
const TEXT_MIMES = new Set([
  'application/json',
  'application/ld+json',
  'application/xml',
  'application/xhtml+xml',
  'application/yaml',
  'application/x-yaml',
  'application/toml',
  'application/javascript',
  'application/x-javascript',
  'application/typescript',
  'application/x-sh',
  'application/x-shellscript',
  'application/sql',
  'application/graphql',
  'application/csv',
  'application/x-ndjson',
  'application/jsonl',
])
const TEXT_EXTS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.jsonl',
  '.ndjson',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.less',
  '.csv',
  '.tsv',
  '.ini',
  '.cfg',
  '.conf',
  '.env',
  '.log',
  '.sql',
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.ps1',
  '.bat',
  '.cmd',
  '.py',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.jsx',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.kts',
  '.c',
  '.h',
  '.cc',
  '.cpp',
  '.cxx',
  '.hpp',
  '.cs',
  '.rb',
  '.php',
  '.swift',
  '.scala',
  '.lua',
  '.r',
  '.pl',
  '.ex',
  '.exs',
  '.erl',
  '.hs',
  '.ml',
  '.clj',
  '.dart',
  '.zig',
  '.nim',
  '.vue',
  '.svelte',
  '.proto',
  '.graphql',
  '.gql',
  '.tf',
  '.hcl',
  '.diff',
  '.patch',
  '.gitignore',
  '.dockerfile',
  '.makefile',
])
const TEXT_BASENAMES = new Set(['makefile', 'dockerfile', 'readme', 'license'])

function isTextFile(mime: unknown, name: string): boolean {
  const m =
    String(mime ?? '')
      .toLowerCase()
      .split(';')[0]
      ?.trim() ?? ''
  if (m) {
    if (m.startsWith('text/') || TEXT_MIMES.has(m) || m.endsWith('+json') || m.endsWith('+xml')) return true
    if (m !== 'application/octet-stream') return false
  }
  const base = name.replace(/^.*[/\\]/, '').toLowerCase()
  if (!base) return false
  if (TEXT_BASENAMES.has(base)) return true
  const dot = base.lastIndexOf('.')
  return dot >= 0 && TEXT_EXTS.has(base.slice(dot))
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

interface DataUrlInfo {
  readonly mime: string
  readonly isBase64: boolean
  readonly payload: string
}

function parseDataUrl(raw: string): DataUrlInfo | null {
  if (!raw.startsWith('data:')) return null
  const comma = raw.indexOf(',')
  if (comma < 0) return null
  const meta = raw.slice(5, comma)
  const parts = meta.split(';')
  const isBase64 = parts.some((x) => x.trim().toLowerCase() === 'base64')
  const mime = (parts[0] ?? '').trim().toLowerCase()
  return { mime, isBase64, payload: raw.slice(comma + 1) }
}

function base64ByteLength(b64: string): number {
  let len = 0
  let pad = 0
  for (let i = 0; i < b64.length; i++) {
    const c = b64.charCodeAt(i)
    if (c === 32 || c === 10 || c === 13 || c === 9) continue
    len++
    if (c === 61) pad++
  }
  if (!len) return 0
  return Math.max(0, Math.floor((len * 3) / 4) - Math.min(pad, 2))
}

function decodeBase64Prefix(b64: string, maxBytes: number): { buf: Buffer; truncated: boolean } | null {
  const maxChars = Math.ceil((maxBytes + 4) / 3) * 4
  const clean = /\s/.test(b64) ? b64.replace(/\s+/g, '') : b64
  if (!clean || !/^[A-Za-z0-9+/=_-]+$/.test(clean)) return null
  const slice = clean.length > maxChars ? clean.slice(0, maxChars) : clean
  const buf = Buffer.from(slice, 'base64')
  const truncated = clean.length > maxChars || buf.length > maxBytes
  return { buf: buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf, truncated }
}

function decodeUtf8Strict(buf: Buffer, truncated: boolean): string | null {
  if (buf.includes(0)) return null
  const dec = new TextDecoder('utf-8', { fatal: true })
  const maxTrim = truncated ? Math.min(3, buf.length) : 0
  for (let trim = 0; trim <= maxTrim; trim++) {
    try {
      return dec.decode(trim ? buf.subarray(0, buf.length - trim) : buf)
    } catch {
      if (trim === maxTrim) return null
    }
  }
  return null
}

function formatTextFile(name: string, text: string, truncated: boolean, totalBytes: number): ContentPart {
  const head = name ? `[file: ${name}]\n` : '[file]\n'
  const tail = truncated ? `\n...[truncated${totalBytes ? `, ${formatByteSize(totalBytes)} total` : ''}]` : ''
  return { type: 'text', text: head + text + tail }
}

interface FileFields {
  readonly name: string
  readonly mime: string
  readonly rawData: string
  readonly fileId: string
  readonly fileUrl: string
  readonly srcText: string | null
}

function fileFieldsOf(p: ContentPart): FileFields {
  const r = p as Record<string, unknown>
  const f = p.type === 'file' && isRecord(r.file) ? r.file : r
  const src = p.type === 'document' && isRecord(r.source) ? r.source : null
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
  const name = str(f.filename) || str(f.name) || str(r.filename) || str(r.title)
  const rawData =
    typeof f.file_data === 'string'
      ? f.file_data
      : typeof r.file_data === 'string'
        ? r.file_data
        : typeof src?.data === 'string'
          ? src.data
          : ''
  return {
    name,
    mime: str(f.mime_type) || str(f.media_type) || str(r.mime_type) || str(r.media_type) || str(src?.media_type),
    rawData,
    fileId: str(f.file_id) || str(r.file_id) || str(src?.file_id),
    fileUrl: str(f.file_url) || str(f.url) || str(r.file_url) || str(r.url) || str(src?.url),
    srcText: src?.type === 'text' && rawData ? rawData : null,
  }
}

function textFilePart(name: string, text: string): ContentPart {
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes <= FILE_TEXT_MAX) return formatTextFile(name, text, false, bytes)
  const cut =
    decodeUtf8Strict(Buffer.from(text, 'utf8').subarray(0, FILE_TEXT_MAX), true) ?? text.slice(0, FILE_TEXT_MAX)
  return formatTextFile(name, cut, true, bytes)
}

function decodedBase64Text(name: string, payload: string): ContentPart | null {
  const d = decodeBase64Prefix(payload, FILE_TEXT_MAX)
  if (d === null) return null
  const text = decodeUtf8Strict(d.buf, d.truncated)
  if (text === null) return null
  return formatTextFile(name, text, d.truncated, base64ByteLength(payload))
}

function dataUrlText(name: string, mime: string, rawData: string): ContentPart | null {
  const parsed = parseDataUrl(rawData)
  if (parsed === null || parsed.isBase64) return decodedBase64Text(name, parsed?.payload ?? rawData)
  let decoded = parsed.payload
  try {
    decoded = decodeURIComponent(parsed.payload)
  } catch {}
  return isTextFile(mime, name) && !decoded.includes('\0') ? textFilePart(name, decoded) : null
}

function dataByteSize(rawData: string): number {
  const parsed = parseDataUrl(rawData)
  if (parsed === null) return base64ByteLength(rawData)
  if (parsed.isBase64) return base64ByteLength(parsed.payload)
  try {
    return Buffer.byteLength(decodeURIComponent(parsed.payload), 'utf8')
  } catch {
    return Buffer.byteLength(parsed.payload, 'utf8')
  }
}

function attachmentPart(p: ContentPart, fields: FileFields, byteSize: number): ContentPart {
  const meta: string[] = []
  if (fields.name) meta.push(fields.name)
  if (fields.mime) meta.push(fields.mime)
  if (byteSize >= 0) meta.push(formatByteSize(byteSize))
  if (!fields.rawData && fields.fileId) meta.push(`file_id=${fields.fileId}`)
  if (!fields.rawData && fields.fileUrl) meta.push(fields.fileUrl)
  if (!meta.length) meta.push(p.type ?? 'file')
  return { type: 'text', text: `[attachment: ${meta.join(', ')}]` }
}

function normalizeFilePart(p: ContentPart): ContentPart {
  const fields = fileFieldsOf(p)
  if (fields.srcText !== null) return textFilePart(fields.name, fields.srcText)
  let mime = fields.mime
  if (fields.rawData) {
    const parsed = parseDataUrl(fields.rawData)
    if (parsed?.mime && !mime) mime = parsed.mime
    if (isTextFile(mime, fields.name)) {
      const textPart = dataUrlText(fields.name, mime, fields.rawData)
      if (textPart !== null) return textPart
    }
  }
  return attachmentPart(p, { ...fields, mime }, fields.rawData ? dataByteSize(fields.rawData) : -1)
}

function normalizePart(p: unknown): ContentPart | null {
  if (typeof p === 'string') return { type: 'text', text: p }
  if (!isRecord(p)) return null
  const part = p as ContentPart
  if (part.type === 'text' || part.type === 'image_url') return part
  if (part.type === 'input_text' || part.type === 'output_text') {
    return { type: 'text', text: typeof part.text === 'string' ? part.text : '' }
  }
  if (part.type === 'input_image') {
    const r = p
    if (typeof r.image_url === 'string' && r.image_url) {
      return {
        type: 'image_url',
        image_url: { url: r.image_url, ...(r.detail ? { detail: r.detail } : {}) },
      }
    }
    if (isRecord(r.image_url) && typeof r.image_url.url === 'string' && r.image_url.url) {
      return { type: 'image_url', image_url: r.image_url }
    }
    if (typeof r.url === 'string' && r.url) {
      return { type: 'image_url', image_url: { url: r.url, ...(r.detail ? { detail: r.detail } : {}) } }
    }
    return { type: 'text', text: `[attachment: image${r.file_id ? `, file_id=${String(r.file_id)}` : ''}]` }
  }
  if (part.type === 'file' || part.type === 'input_file' || part.type === 'document') {
    return normalizeFilePart(part)
  }
  if (part.type === 'input_audio' || part.type === 'audio') {
    const r = p
    const a = isRecord(r.input_audio) ? r.input_audio : isRecord(r.audio) ? r.audio : r
    const meta = ['audio']
    if (typeof a.format === 'string' && a.format.trim()) meta.push(a.format.trim())
    if (typeof a.data === 'string' && a.data) meta.push(formatByteSize(base64ByteLength(a.data)))
    return { type: 'text', text: `[attachment: ${meta.join(', ')}]` }
  }
  return {
    type: 'text',
    text: `[unsupported content: ${typeof part.type === 'string' && part.type ? part.type : 'unknown'}]`,
  }
}

function normalizeParts(messages: ChatMessage[]): boolean {
  let changed = false
  for (const m of messages) {
    if (!Array.isArray(m?.content)) continue
    let here = false
    for (const p of m.content) {
      if (!isRecord(p) || (p.type !== 'text' && p.type !== 'image_url')) {
        here = true
        break
      }
    }
    if (!here) continue
    const out: ContentPart[] = []
    for (const p of m.content) {
      const n = normalizePart(p)
      if (n) out.push(n)
    }
    m.content = out.length ? out : [{ type: 'text', text: '' }]
    changed = true
  }
  return changed
}

function systemOn(b: Chat | null) {
  if (!Array.isArray(b?.messages) || !b.messages.length) return false
  let changed = normalizeParts(b.messages)
  if (unflag(b.messages)) changed = true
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
  if (commaPausedOn(b)) changed = true
  if (asReasoning(b.messages)) changed = true
  if (callText(b)) changed = true
  if (b.messages[0]?.role !== 'system') {
    b.messages.unshift({ role: 'system', content: 'You are a helpful assistant.' })
    changed = true
  }
  return changed
}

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

const PAUSED_ROLES = new Set(['system', 'assistant'])

function commaPaused(body: unknown, roles: Set<string>) {
  const b = chatOf(body)
  return commaPausedOn(b, roles) ? JSON.stringify(b) : null
}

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
    if (!mine) continue
    changed = true
    roles?.add(m.role ?? '')
  }
  return changed
}

function normalizeToolChoice(body: unknown) {
  if (typeof body !== 'string') return body
  try {
    const b = JSON.parse(body)
    return toolChoiceOn(b) ? JSON.stringify(b) : body
  } catch {
    return body
  }
}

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

const NAME_OK = /^[A-Za-z0-9_-]+$/

function safeName(name: string, taken: Set<string>) {
  const base = String(name).replace(/[^A-Za-z0-9_-]/g, '_') || 'tool'
  let n = base
  for (let i = 2; taken.has(n); i++) n = `${base}_${i}`
  taken.add(n)
  return n
}

const NUL_ESCAPE = /\\\\|\\0(?![0-9])/g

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

const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'])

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

function valueType(v: unknown) {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number'
  return typeof v
}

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

function subSchema(v: unknown, key: string) {
  if (typeof v !== 'boolean' || BOOL_OK.has(key)) return v
  return v ? {} : { not: {} }
}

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

const UNION_KEYS = ['allOf', 'anyOf', 'oneOf']

function localRef(root: JsonSchema, s: unknown): JsonSchema | null {
  const ref = asRecord(s)?.$ref
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return asSchema(s) as JsonSchema | null
  let at: unknown = root
  for (const k of ref.slice(2).split('/')) at = asRecord(at)?.[k.replaceAll('~1', '/').replaceAll('~0', '~')]
  const found = asRecord(at)
  return found === null ? null : (found as JsonSchema)
}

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

function objectBranch(root: JsonSchema, b: unknown, seen: string[] = []): boolean {
  const at = asRecord(b)
  if (!at || Array.isArray(at)) return false
  if ('type' in at) return at.type === 'object'
  if (typeof at.$ref !== 'string' || seen.includes(at.$ref) || seen.length > 16) return false
  const t = localRef(root ?? at, at)
  return t !== at && objectBranch(root, t, [...seen, at.$ref])
}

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

function gzipped(completion: boolean, b: unknown) {
  if (!completion) return null
  if (typeof b === 'string') return gzipSync(Buffer.from(b))
  const bytes = bytesOf(b)
  return bytes ? gzipSync(bytes) : null
}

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
    const fit = fitted(withSystem(body))
    const out = normalizeToolChoice(fit.body)
    return { body: out, chat: chatOf(out), names: fit.names, changed: false }
  }
}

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

const FILTER_SAYS = ["Sorry, I can't respond to this question."]

const filterSaid = (text: string): boolean => {
  const t = text.replace(/’/g, "'").trim()
  return FILTER_SAYS.some((s) => s.startsWith(t))
}

function unsaid(res: Response) {
  if (!res.body || !/event-stream/i.test(res.headers.get('content-type') ?? '')) return res
  const headers = new Headers(res.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  let rest = ''
  let open = true
  let said = ''
  let held: string[] = []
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
    if (!said) return [ev]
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

const DSML_CLOSE = String.raw`<\s*\/\s*[|｜][\s|｜]*DSML[\s|｜]*[A-Za-z_]+\s*>`
const DSML_RESIDUE_LINE = new RegExp(String.raw`^\s*(?:${DSML_CLOSE}\s*)+$`)
const DSML_CLOSE_START = String.raw`<(?:\s*(?:\/(?:\s*(?:[|｜](?:[\s|｜]*(?:D(?:S(?:M(?:L(?:[\s|｜]*(?:[A-Za-z_]+(?:\s*>?)?)?)?)?)?)?)?)?)?)?)?)?`
const DSML_RESIDUE_SO_FAR = new RegExp(
  String.raw`^\s*(?:` + DSML_CLOSE + String.raw`\s*)*(?:` + DSML_CLOSE_START + ')?$',
)
const CUT_SHORT = "the model's tool call, written as text, was cut short; it is not sent on as the answer"
const DSML_CUT = `${CUT_SHORT} (all that was left of it was DeepSeek's closing tool-call tags, plugins#2381)`
const filled = (v: unknown): boolean =>
  v !== undefined &&
  v !== null &&
  v !== '' &&
  !(Array.isArray(v) && v.length === 0) &&
  !(isRecord(v) && Object.keys(v).length === 0)

interface DsmlText {
  readonly st: { visible: boolean; dropped: number }
  push(text: string): string
  end(): string
  rest(): string
}

function dsmlText(): DsmlText {
  let cur = ''
  let passing = false
  let pre = ''
  const st = { visible: false, dropped: 0 }
  const take = (text: string, end: boolean): string => {
    let out = ''
    for (const piece of text.split(/(\n)/)) {
      if (!piece) continue
      if (piece === '\n') {
        if (passing) out += '\n'
        else if (DSML_RESIDUE_LINE.test(cur)) st.dropped++
        else out += cur + '\n'
        cur = ''
        passing = false
        continue
      }
      if (passing) {
        out += piece
        continue
      }
      cur += piece
      if (!DSML_RESIDUE_SO_FAR.test(cur)) {
        out += cur
        cur = ''
        passing = true
      }
    }
    if (end && !passing && cur) {
      if (DSML_RESIDUE_LINE.test(cur)) st.dropped++
      else out += cur
      cur = ''
    }
    if (st.visible) return out
    pre += out
    if (!/\S/.test(pre)) return ''
    st.visible = true
    out = pre
    pre = ''
    return out
  }
  return {
    st,
    push: (text: string) => take(text, false),
    end: () => take('', true),
    rest() {
      const r = pre
      pre = ''
      return r
    },
  }
}

function offersTools(chat: Chat | null | undefined): boolean {
  const r = chat as Record<string, unknown> | null | undefined
  if (!isRecord(r)) return false
  return (Array.isArray(r.tools) && r.tools.length > 0) || (Array.isArray(r.functions) && r.functions.length > 0)
}

const hasCall = (o: unknown): boolean => {
  if (!isRecord(o)) return false
  const calls = o.tool_calls
  if (Array.isArray(calls) ? calls.length > 0 : !!calls) return true
  const fn = o.function_call
  return fn != null && fn !== '' && !(isRecord(fn) && Object.keys(fn).length === 0)
}

function dsmlCutError(site: Site): Record<string, unknown> {
  return { message: `${site.name}: ${DSML_CUT}`, type: 'api_error', code: null, status: 502 }
}

async function undsml(res: Response, site: Site): Promise<Response> {
  const type = res.headers.get('content-type') ?? ''
  if (!res.body || res.status >= 400) return res
  const headers = new Headers(res.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  if (!/event-stream/i.test(type)) {
    if (!/json/i.test(type)) return res
    const text = await res.text()
    const again = (t: string, status: number = res.status): Response =>
      new Response(t, {
        status,
        statusText: status === res.status ? res.statusText : 'Bad Gateway',
        headers,
      })
    let v: unknown
    try {
      v = JSON.parse(text)
    } catch {
      return again(text)
    }
    const root = isRecord(v) ? v : null
    const choices = root !== null && Array.isArray(root.choices) ? root.choices : []
    const first = choices.length === 1 && isRecord(choices[0]) ? choices[0] : null
    const msg = first !== null && isRecord(first.message) ? first.message : null
    if (msg === null || typeof msg.content !== 'string' || !/DSML/.test(msg.content)) return again(text)
    const t = dsmlText()
    const said = t.push(msg.content) + t.end()
    if (!t.st.dropped) return again(text)
    if (!t.st.visible && !hasCall(msg) && first?.finish_reason !== 'content_filter') {
      headers.set('content-type', 'application/json')
      return again(JSON.stringify({ error: dsmlCutError(site) }), 502)
    }
    msg.content = t.st.visible ? said : t.rest()
    return again(JSON.stringify(v))
  }
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  const t = dsmlText()
  let rest = ''
  let called = false
  let ended = false
  let cut = false
  const chunkOf = (ev: string): Record<string, unknown> | null => {
    const m = /^data:\s?(.*)$/m.exec(ev)
    if (!m || m[1] === '[DONE]') return null
    try {
      const v: unknown = JSON.parse(m[1] ?? '')
      return isRecord(v) ? v : null
    } catch {
      return null
    }
  }
  const cutFrame = (): string => `data: ${JSON.stringify({ error: dsmlCutError(site) })}`
  const judge = (finish: unknown): boolean => {
    ended = true
    return !t.st.visible && t.st.dropped > 0 && !called && finish !== 'content_filter'
  }
  const event = (ev: string): string[] => {
    if (cut) return /^data:\s?\[DONE\]/m.test(ev) ? [ev] : []
    if (/^data:\s?\[DONE\]/m.test(ev)) {
      if (ended) return [ev]
      if (judge(null)) {
        cut = true
        return [cutFrame(), ev]
      }
      const left = t.end() + t.rest()
      if (!left) return [ev]
      return [
        `data: ${JSON.stringify({ object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: left }, finish_reason: null }] })}`,
        ev,
      ]
    }
    const v = chunkOf(ev)
    const choices = v !== null && Array.isArray(v.choices) ? v.choices : null
    if (v === null || choices === null || choices.length !== 1 || ended) return [ev]
    const c = isRecord(choices[0]) ? choices[0] : null
    if (c === null) return [ev]
    const d = isRecord(c.delta) ? c.delta : null
    if (hasCall(d)) called = true
    const finish = c.finish_reason
    const named = finish != null && finish !== ''
    const had = d !== null && typeof d.content === 'string' && d.content !== ''
    let said = had && d !== null ? t.push(String(d.content)) : ''
    if (named) {
      said += t.end()
      if (judge(finish)) {
        cut = true
        return [cutFrame()]
      }
      said += t.rest()
    }
    if (!had && !said) return [ev]
    if (d === null) return [ev]
    d.content = said
    if (!said) {
      const others = Object.keys(d).filter((k) => k !== 'role' && k !== 'content' && filled(d[k]))
      if (!others.length && !named && !filled(v.usage) && !filled(c.logprobs)) return []
    }
    return [`data: ${JSON.stringify(v)}`]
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
        const out = rest.trim() ? event(rest) : []
        if (!ended && !cut) {
          if (judge(null)) out.push(cutFrame())
          else {
            const left = t.end() + t.rest()
            if (left) {
              out.push(
                `data: ${JSON.stringify({ object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: left }, finish_reason: null }] })}`,
              )
            }
          }
        }
        if (out.length) ctl.enqueue(enc.encode(out.map((e) => `${e}\n\n`).join('')))
      },
    }),
  )
  return new Response(body, { status: res.status, statusText: res.statusText, headers })
}

function unreached(site: Site, err: unknown, times = 1): Error {
  const host = new URL(site.endpoint).host
  const why = String((err as { message?: string } | undefined)?.message ?? err)
    .trim()
    .replace(/\.$/, '')
  const asked = times > 1 ? `${times} times in a row` : 'in time'
  return new Error(
    `${site.name} (${host}) didn't answer ${asked}: ${why}. ` +
      `A proxy, VPN or firewall between this app and ${host} is holding the request: check the proxy/VPN settings for this subscription and sign in again.`,
  )
}

async function asked(
  site: Site,
  path: string,
  headers: Record<string, string>,
  signal: AbortSignal | undefined,
  ms: number,
): Promise<Record<string, unknown>> {
  const timeout = AbortSignal.timeout(ms)
  const either = signal ? AbortSignal.any([signal, timeout]) : timeout
  let timer: ReturnType<typeof setTimeout> | undefined
  const held = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DOMException('The operation timed out.', 'TimeoutError')), ms + 1000)
  })
  try {
    return await Promise.race([call(site, 'GET', path, headers, undefined, either), held])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function poll(
  site: Site,
  path: string,
  headers: Record<string, string>,
  retry: readonly (string | number)[],
  deadline: number,
  signal?: AbortSignal,
  page = '',
): Promise<Record<string, unknown>> {
  const retries = new Set<string | number>(retry)
  let missed = 0
  let notYet = 0
  let last: unknown
  for (;;) {
    if (signal?.aborted) throw signal.reason ?? new DOMException('the sign-in was cancelled', 'AbortError')
    const left = deadline - Date.now()
    if (left <= 0) {
      if (missed) throw unreached(site, last, missed)
      const mins = Math.round(SIGN_IN.total / 60000)
      if (notYet && page) {
        throw new Error(
          `${site.name} answered "not finished yet" for ${mins} minutes (${notYet} checks): its page never finished this sign-in. ` +
            `If the page said you were signed in without asking you to, sign out on ${page} or use a private window, then sign in again.`,
        )
      }
      throw new Error(`${site.name} didn't confirm the sign-in within ${mins} minutes; sign in again`)
    }
    try {
      const data = await asked(site, path, headers, signal, Math.min(SIGN_IN.ask, left))
      missed = 0
      if (data && Object.keys(data).length) return data
    } catch (e) {
      if (signal?.aborted) throw e
      const t = thrown(e)
      if (!(e instanceof WBError)) {
        last = e
        missed++
        if (missed >= SIGN_IN.unanswered) throw unreached(site, e, missed)
      } else if (t.code != null && retries.has(t.code)) {
        missed = 0
        notYet++
      } else if (t.status === 408 || t.status === 429) {
        missed = 0
        notYet++
      } else throw e
    }
    await sleep(SIGN_IN.poll)
  }
}

async function browserSignIn(site: Site): Promise<SignIn> {
  let state: Record<string, unknown>
  try {
    state = await call(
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
  } catch (e) {
    if (e instanceof WBError || (e as { name?: string }).name === 'AbortError') throw e
    throw unreached(site, e)
  }
  if (!state?.state || !state?.authUrl) throw new Error(`${site.name} gave no sign-in page`)
  const url = new URL(String(state.authUrl))
  if (url.protocol !== 'https:') throw new Error(`${site.name}'s sign-in page isn't https`)
  url.searchParams.set('version', appOf(site))
  url.searchParams.set('loginSessionId', hex())
  return {
    url: url.toString(),
    instructions: `Sign in to ${site.name} in the browser; this finishes by itself.`,
    method: 'auto',
    async callback(_code, options = {}) {
      try {
        const { signal } = options
        const deadline = Date.now() + SIGN_IN.total
        const q = encodeURIComponent(String(state.state))
        const token = await poll(site, `/v2/plugin/auth/token?state=${q}`, {}, [11217], deadline, signal, url.host)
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
          signal,
          url.host,
        )
        a.uid = String(who.uid ?? '')
        const ent = await enterpriseOf(site, a, who)
        a.enterpriseId = ent.id
        return success(site, a, String(accountName(who, ent)))
      } catch (e) {
        const t = thrown(e)
        return { type: 'failed', error: t.message ?? String(e) }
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
      source: 'desktop',
    }
  } catch {
    return null
  }
}

function notDesktop(site: Site): string {
  try {
    const t = JSON.parse(readFileSync(desktopFile(site), 'utf8'))?.auth ?? {}
    if (t.accessToken?.$wbEncrypted || t.refreshToken?.$wbEncrypted)
      return `${site.name} desktop keeps its sign-in encrypted (WorkBuddy 5.6 and later), which this app can't read; sign in with "${site.name} account (browser)" instead`
  } catch {}
  return `${site.name} desktop isn't signed in`
}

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

const desktopHeld = new Map<string, Auth>()

async function current(
  site: Site,
  client: AuthStore | null | undefined,
  auth: Auth,
  getAuth?: () => Promise<Auth | undefined>,
): Promise<Auth> {
  if (auth?.source !== 'desktop') return fresh(site, client ?? null, auth, getAuth)
  const d = readDesktop(site)
  if (!d) throw new Error(notDesktop(site))
  const k = `${site.id}|${d.uid}`
  const h = desktopHeld.get(k)
  const a = await fresh(site, null, h && (h.expires ?? 0) >= (d.expires ?? 0) ? h : d, getAuth)
  desktopHeld.set(k, a)
  return a
}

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

function meterAsked(
  site: Site,
  a: Auth,
  path: string,
  body: Record<string, unknown> = {},
  signal: AbortSignal = AbortSignal.timeout(20000),
) {
  const agent = (CHECKIN_PATHS.has(path) && checkinAgent(site)) || `WorkBuddy/${appOf(site)}`
  const lang: Record<string, string> =
    RESOURCE_PATHS.has(path) && site.billingLanguage ? { 'Accept-Language': site.billingLanguage } : {}
  return upstreamFetch(endpointOf(site, a) + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': agent,
      Authorization: `Bearer ${a.access}`,
      'X-User-Id': a.uid ?? '',
      'X-Domain': domainOf(site, a),
      'X-Product': 'SaaS',
      'X-IDE-Type': 'WorkBuddy',
      ...lang,
      ...enterpriseHeaders(a),
    },
    body: JSON.stringify(body),
    signal,
  })
}

const EDGE_READS = 2 * 1024 * 1024

const byteLength = (b: unknown): number =>
  typeof b === 'string' ? Buffer.byteLength(b) : b instanceof ArrayBuffer || ArrayBuffer.isView(b) ? b.byteLength : 0

async function meterRefusal(site: Site, a: Auth): Promise<{ challenge: string } | null> {
  if (a.source === 'key') return null
  try {
    const res = await meterAsked(site, a, '/billing/meter/get-user-resource-summary', {}, AbortSignal.timeout(20000))
    await res.body?.cancel().catch(() => undefined)
    return res.status === 401 ? { challenge: res.headers.get('www-authenticate') ?? '' } : null
  } catch {
    return null
  }
}

function edgeRefused(site: Site, a: Auth, note: string, challenge: string): Response {
  const message =
    `${site.name} refused this account's sign-in (401). ${note} ` +
    (a.source === 'desktop' ? `Sign in to ${site.name} desktop again.` : `Sign in to ${site.name} again.`)
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(challenge ? { 'www-authenticate': challenge } : {}),
  }
  const res = new Response(JSON.stringify({ error: { message, type: 'authentication_error', code: 401 } }), {
    status: 401,
    statusText: 'Unauthorized',
    headers,
  })
  edgeNotes.set(res, note)
  return res
}

async function unanswered(site: Site, a: Auth, body: unknown, err: unknown, signal: AbortSignal | null | undefined) {
  const failed = thrown(err)
  if (signal?.aborted || failed?.name === 'AbortError' || failed?.name === 'TimeoutError') throw err
  const size = byteLength(body)
  if (size <= EDGE_READS) throw err
  const asked = await meterRefusal(site, a)
  if (asked === null) throw err
  const mb = (size / (1024 * 1024)).toFixed(1)
  return edgeRefused(
    site,
    a,
    `It closes the connection on a refused request over 2 MiB (this one was ${mb} MiB) instead of answering, which is why it read as ECONNRESET.`,
    asked.challenge,
  )
}

async function emptyRefusal(
  site: Site,
  a: Auth,
  res: Response,
  signal: AbortSignal | null | undefined,
): Promise<Response> {
  if (res.status !== 550 || signal?.aborted) return res
  const asked = await meterRefusal(site, a)
  if (asked === null) return res
  await res.body?.cancel().catch(() => undefined)
  return edgeRefused(site, a, 'It answered 550 with an empty reply instead of 401.', asked.challenge)
}

const edgeNotes = new WeakMap<Response, string>()

const invalidToken = (res: Response): boolean =>
  res?.status === 401 && /invalid_token/i.test(res.headers.get('www-authenticate') ?? '')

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
    if (e instanceof WBError && refreshRefused(e)) {
      const saved = await newer(!t.known)
      if (saved) return { a: saved }
      refusedOnce(site, a, e)
      const k = refusedKey(site, a.refresh)
      const held = refusedRefresh.get(k)
      if (held !== undefined && a.access !== undefined) held.access = a.access
      const why = refusedWhy(t)
      if (held !== undefined) held.why = why
      const at = held?.at
      if (t?.known) {
        return {
          why: `${why}${at ? `, first at ${stampOf(at)}` : ''}; the refresh token was not spent again`,
          kind: 'refresh refused',
        }
      }
      return { why, kind: 'refresh refused' }
    }
    return { why: `renewing it failed: ${t?.said ?? t?.message ?? e}`, kind: 'unknown' }
  }
}

const gone = (a: Auth, r: { kind?: string }, tokenRefused: boolean | undefined): boolean =>
  a.source !== 'desktop' && (r.kind === 'refresh refused' || (r.kind === 'nothing to renew with' && !!tokenRefused))

function refusedText(site: Site, a: Auth, why: string | undefined, note: string | undefined) {
  return (
    `${site.name} refused this account's sign-in (401)${why ? `; ${why}` : ''}. ${note ? `${note} ` : ''}` +
    (a.source === 'desktop'
      ? `Sign in to ${site.name} desktop again; this app reads its sign-in on the next request.`
      : `Sign in with the ${site.name} account (browser) entry again.`)
  )
}

function keyRefused(site: Site, expired: boolean, note: string | undefined) {
  const message = `${site.name} refused this API key (401). ${note ? `${note} ` : ''}Check the key at ${site.keys}, then add it again.`
  return new Response(JSON.stringify({ error: { message, type: 'authentication_error', code: 401 } }), {
    status: 401,
    statusText: 'Unauthorized',
    headers: { 'content-type': 'application/json', 'X-Magpie-Sign-In': expired ? 'expired' : 'kept' },
  })
}

function signedOut(site: Site, a: Auth, why: string | undefined, expired: boolean, note: string | undefined) {
  const message = refusedText(site, a, why, note)
  return new Response(JSON.stringify({ error: { message, type: 'authentication_error', code: 401 } }), {
    status: 401,
    statusText: 'Unauthorized',
    headers: { 'content-type': 'application/json', 'X-Magpie-Sign-In': expired ? 'expired' : 'kept' },
  })
}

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
  let parsedValue: unknown = null
  try {
    parsedValue = JSON.parse(raw)
    env = (parsedValue ?? {}) as Envelope
  } catch {
    parsed = false
  }
  if (res.ok && !parsed) {
    const unreadable = raw.trim().slice(0, 120) || '(empty)'
    throw Object.assign(new Error(`unreadable reply ${unreadable}`), { status: res.status, code: 0, unreadable: true })
  }
  const code = Number.parseInt(String(env.code ?? ''), 10) || 0
  const said: { status: number; code: number; invalidToken?: boolean } = { status: res.status, code }
  if (!res.ok) said.invalidToken = invalidToken(res)
  const err = (message: string) => Object.assign(new Error(message), said)
  const field = (v: unknown): string => (typeof v === 'string' && v.trim() ? v : '')
  const record = isRecord(parsedValue) ? parsedValue : {}
  const errorObj = isRecord(record.error) ? record.error : {}
  let more = field(env.message) || field(errorObj.message) || (parsed ? '' : raw.trim().slice(0, 16384))
  more = (
    /^\s*</.test(more) ? more.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ') : more
  )
    .replace(/\s+/g, ' ')
    .trim()
  if (more) {
    const access = a?.access ?? ''
    if (access.length >= 8) more = more.split(access).join('…')
    more = more.replace(/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]*/g, '…').replace(/\b(bearer)\s+[^\s"',;]+/gi, '$1 …')
    if (more.length > 200) more = `${more.slice(0, 200).trimEnd()}…`
  }
  if (!res.ok) {
    if (code) throw err(env.msg || (more ? `error ${code}: ${more}` : `error ${code}`))
    if (env.msg) throw err(env.msg)
    throw err(more || statusText(res.status))
  }
  if (code) throw err(env.msg || `error ${code}`)
  return (env.data as Record<string, unknown> | null | undefined) ?? null
}

async function checkinOf(site: Site, a: Auth, { waits = [0, 0] } = {}) {
  let status: Record<string, unknown> | null
  try {
    status = await activityOf(site, a, waits)
  } catch (e) {
    const t = thrown(e)
    if (t?.code === 1001) return { outcome: 'done' }
    if (answered(t)) return { outcome: 'failed', message: t.message }
    throw e
  }
  if (!status?.active) return { outcome: 'inactive' }
  if (status.today_checked_in ?? status.todayCheckedIn) {
    const credit = Number(status.today_credit ?? status.daily_credit)
    return { outcome: 'done', ...(Number.isFinite(credit) && credit > 0 ? { credit } : {}) }
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const got = await meter(site, a, '/v2/billing/meter/daily-checkin')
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
    return { outcome: { outcome: 'ineligible', message: `${site.name}'s check-in takes ${site.name}'s own app` } }
  }
  if (t?.unreadable) return { outcome: { outcome: 'failed', message: `check-in: ${t.message}` } }
  if (answered(t)) return { outcome: { outcome: 'failed', message: t.message } }
  return { outcome: null }
}
function capacity(v: unknown) {
  if (v == null || v === '') return 0
  if (typeof v === 'number') return v
  const s = String(v)
  const n = Number(s)
  if (s.trim() !== s || Number.isNaN(n))
    throw new Error(`strconv.ParseFloat: parsing ${JSON.stringify(s)}: invalid syntax`)
  return n
}

const compact = (n: number): string =>
  Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')

const FREE_WINDOW_MODEL = 'deepseek-v4.1-flash'

interface FreeWindow {
  readonly provider: string
  readonly model: string
  readonly aliases: readonly string[]
  readonly cap: number
  readonly name: string
  readonly refusedName: string
  readonly short: string
  readonly unit: string
  readonly refusedOnly?: boolean
}

const FREE_WINDOW_CN = {
  provider: 'workbuddy',
  model: FREE_WINDOW_MODEL,
  aliases: ['deepseek-v4.1-flash-sg'],
  cap: 2e8,
  name: 'deepseek-v4.1-flash tokens (est.)',
  refusedName: 'deepseek-v4.1-flash tokens',
  short: '~200M',
  unit: '',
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
const FREE_WINDOW_LEAD = 86400 * 1000
const FREE_WINDOW_GAP = FREE_WINDOW_SPAN

function windowOffset(text: string) {
  const m = /\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b/i.exec(String(text ?? ''))
  if (!m) return null
  const min = Number(m[2]) * 60 + Number(m[3] ?? 0)
  if (min > 14 * 60) return null
  return m[1] === '-' ? -min : min
}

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
  const apart = (a: number, b: number): boolean => a - b >= FREE_WINDOW_SPAN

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
    let edge = 0
    for (let i = from; i < answered.length; i++) {
      const r = answered[i]
      if (r === undefined) continue
      const t = at(r)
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

  let w = null
  for (let i = 0; i < answered.length; i++) {
    const here = answered[i]
    const before = answered[i - 1]
    if (here === undefined) continue
    if (i && before !== undefined && !apart(at(here), at(before))) continue
    const h = head(i)
    if (h === null) continue
    if (h.start + FREE_WINDOW_SPAN <= now) continue
    w = h
    break
  }
  const start = w?.start
  const used = w?.used
  if (start === undefined || !(start > 0)) return null

  const end = start + FREE_WINDOW_SPAN
  if (now >= end) return null

  const card = (amount: number, resetsAt: number, refused: boolean): UsageWindow =>
    windowCard(win, amount, resetsAt, refused)

  let live = null
  for (const r of mine) {
    if (Number(r.status) !== 429) continue
    const t = windowReset(String(r.err ?? ''))
    if (!Number.isFinite(t) || t <= now || t <= start) continue
    if (live === null || t > live) live = t
  }
  if (live !== null) return card(0, live, true)

  if (win.refusedOnly) return null
  return card(used ?? 0, end, false)
}

function windowCard(win: FreeWindow, amount: number, resetsAt: number, refused: boolean): UsageWindow {
  return {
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
    models: [win.model, ...win.aliases],
    ...(refused ? { refused: true } : { aside: true }),
  }
}

function tokensShort(n: number) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`
  return String(Math.round(n))
}

let ledgerParsed: { key: string; rows: LedgerRow[] } | null = null

let ledgerBad = { key: '', count: 0 }

function freeWindowLedger(cwd = process.cwd(), env = process.env, home = homedir()) {
  const dirs = [cwd]
  if (env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME)) dirs.push(join(env.XDG_CONFIG_HOME, 'magpie'))
  if (home) dirs.push(join(home, '.config', 'magpie'))
  return dirs.map((d) => join(d, 'usage.jsonl'))
}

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
  const file = `${path}|${st.mtimeMs}:${st.size}`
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

const LEDGER_T = /"t"\s*:\s*"([^"]{10,64})"/

const LEDGER_ACCOUNT = /"providerAccount"\s*:\s*"([^"]{0,256})"/

function rowTime(line: string) {
  const m = LEDGER_T.exec(line)
  return m ? Date.parse(m[1] ?? '') : NaN
}

const LEDGER_REPORTED = /"source"\s*:\s*"reported"/

function rowReported(line: string) {
  return LEDGER_REPORTED.test(line)
}

function rowAccount(line: string) {
  const m = LEDGER_ACCOUNT.exec(line)
  if (!m) return null
  try {
    return JSON.parse(`"${m[1]}"`)
  } catch {
    return null
  }
}

function ofAccount(row: LedgerRow, account: string, win: FreeWindow = FREE_WINDOW_AI) {
  return (
    row?.provider === win.provider &&
    row.providerAccount === account &&
    typeof row.model === 'string' &&
    row.model.startsWith(FREE_WINDOW_MODEL)
  )
}

function readLedgerTail(
  path: string,
  st: NonNullable<ReturnType<typeof statSync>>,
  now: number,
  chunks: ((n: number) => void) | null,
  account: string,
  win: FreeWindow = FREE_WINDOW_AI,
): { rows: LedgerRow[]; bad: number } {
  const CHUNK = 1 << 16
  const lapsed = now - FREE_WINDOW_SPAN
  const fd = openSync(path, 'r')
  try {
    let tornEnd = false
    const size = Number(st.size)
    if (size > 0) {
      const one = Buffer.allocUnsafe(1)
      readSync(fd, one, 0, 1, size - 1)
      tornEnd = one[0] !== 0x0a
    }
    const rev: LedgerRow[] = []
    let bad = 0
    let pos = size
    let carry = ''
    let firstPass = true
    let stop = false
    const edge = pinning()
    let reach = 0
    let answered = false

    while (pos > 0 && !stop) {
      const len = Math.min(CHUNK, pos)
      pos -= len
      const buf = Buffer.allocUnsafe(len)
      readSync(fd, buf, 0, len, pos)
      if (chunks) chunks(1)
      const lines = (buf.toString('utf8') + carry).split('\n')
      carry = lines.shift() ?? ''
      for (let i = lines.length - 1; i >= 0 && !stop; i--) {
        const line = lines[i]
        if (line === undefined || !line.trim()) continue
        const t = rowTime(line)
        const dated = Number.isFinite(t) && !rowReported(line)
        if (dated && reach && t < reach) {
          stop = true
          break
        }
        if (dated && !reach && !answered && t < lapsed) {
          stop = true
          break
        }
        if (!line.includes(account) || rowAccount(line) !== account) continue
        let row: LedgerRow
        try {
          row = JSON.parse(line)
        } catch {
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

function pinning(): (row: LedgerRow) => number {
  let denied: number | null = null
  let oldest: number | null = null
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

const totalCreditsName = 'Total credits'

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

async function spareFree(site: Site, a: Auth, windows: UsageWindow[]) {
  if (!windows.length) return windows
  let free: string[] = []
  try {
    free = (await liveModels(site, a)).filter((m: ModelItem) => m.free).map((m: ModelItem) => m.id)
  } catch {}
  if (free.length) for (const w of windows) w.notModels = free
  return windows
}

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
const SLICE = '4'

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

function planCodes(sum: Record<string, unknown>, site: Site): (code: string | undefined) => boolean {
  const sub = sum?.SubscriptionPackageCode
  return (code: string | undefined): boolean =>
    !!code && (code === sub || PLAN_CODES.includes(code) || (!site?.ai && code === FREE_MON))
}

const beijing = (ms: number): string => new Date(ms + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ')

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
  if (code) {
    for (const p of packages ?? []) if (p?.PackageCode === code) return of(p)
    return null
  }
  for (const p of packages ?? []) if (String(p?.CapacityType) === SLICE) return of(p)
  return null
}

function variants(efforts: readonly string[] | undefined): Record<string, { reasoningEffort: string }> {
  return Object.fromEntries((efforts ?? []).map((e) => [e, { reasoningEffort: e }]))
}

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
        ...(nativeOf(site, id) ? { provider: { npm: NPM_MESSAGES, api: apiMessages(site) } } : {}),
        ...(efforts ? { reasoning: true, variants: variants(efforts) } : {}),
      },
    ]),
  )
}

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
    free: !!m.free,
    rate: m.rate ?? 0,
    rateWas: m.rateWas ?? 0,
  }
}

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

function freeCredits(c: unknown): boolean {
  return creditsOf(c) === 0
}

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

function running(p: Promotion, now: number): boolean {
  if (!p || p.enabled === false) return false
  const from = Date.parse(p.schedule?.validFrom ?? '')
  const until = Date.parse(p.schedule?.validUntil ?? '')
  return !(from > now) && !(until <= now)
}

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

const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max']
function effortsOf(d: ModelDetail, site: Site, id: string): readonly string[] {
  const said = d.reasoning?.supportedEfforts
  if (Array.isArray(said) && said.length) {
    if (nativeOf(site, id) && !said.includes('max')) return [...said, 'max']
    return said
  }
  if (d.supportsReasoning !== true) return []
  const own = d.reasoning?.effort
  const set = new Set(['low', 'high', 'max', ...(typeof own === 'string' && EFFORT_ORDER.includes(own) ? [own] : [])])
  return EFFORT_ORDER.filter((e) => set.has(e))
}

function isCompletion(url: string, chat: Chat) {
  let path = ''
  try {
    path = new URL(String(url ?? '')).pathname
  } catch {}
  if (path) return /\/chat\/completions$/.test(path)
  return Array.isArray(chat?.messages)
}

function defaultEffortOf(d: ModelDetail, efforts: readonly string[] | undefined): string | undefined {
  const own = d.reasoning?.defaultEffort ?? d.reasoning?.effort
  return typeof own === 'string' && (efforts ?? []).includes(own) ? own : undefined
}

const SMALL_BUDGET = 1024

function withDefaultEffort(chat: Chat, list: readonly { id: string; free?: boolean; effort?: string }[] | null) {
  if (!chat || typeof chat !== 'object' || namesEffort(chat)) return false
  const limit = chat.max_tokens ?? chat.max_completion_tokens
  if (typeof limit === 'number' && limit > 0 && limit <= SMALL_BUDGET) return false
  const m = list?.find((x) => x.id === chat.model)
  if (!m?.effort) return false
  chat.reasoning_effort = m.effort
  return true
}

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
  const models = Array.isArray(cfg.models) ? cfg.models : []
  const out: ModelItem[] = []
  const seen = new Set<string>()
  const add = (id: string, d: ModelDetail | undefined): void => {
    seen.add(id)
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
  let cli = false
  for (const agent of cfg.agents ?? []) {
    if (agent.name !== 'cli') continue
    cli = true
    for (const id of agent.models ?? [])
      add(
        id,
        models.find((x) => x.id === id),
      )
  }
  if (cli) {
    for (const d of models) {
      if (typeof d?.id === 'string' && d.id.startsWith('custom:') && !seen.has(d.id)) add(d.id, d)
    }
  }
  if (cli && typeof a?.enterpriseId === 'string' && a.enterpriseId.trim()) {
    try {
      const entHeaders = new Headers()
      sign(site, a, entHeaders)
      entHeaders.set('Accept', 'application/json')
      const url = `${endpointOf(site, a)}/console/enterprises/${encodeURIComponent(a.enterpriseId.trim())}/config/models`
      const entRes = await upstreamFetch(url, { headers: entHeaders, signal: AbortSignal.timeout(5000) })
      const entEnv = (await entRes.json().catch(() => ({}))) as Envelope
      const list = entRes.ok && !entEnv?.code && Array.isArray(entEnv?.data) ? (entEnv.data as ModelDetail[]) : []
      for (const d of list) {
        if (typeof d?.id === 'string' && d.id.startsWith('custom:') && !seen.has(d.id)) add(d.id, d)
      }
    } catch {}
  }
  tellApartAlike(out)
  return out
}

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

const AFTER_TOOLS_REFUSED = /must end with a user message|["']code["']\s*:\s*["']?11153(?![\d.])/i

function replyAfterTools(body: unknown) {
  const b = chatOf(body)
  return replyAfterToolsOn(b) ? JSON.stringify(b) : null
}

function replyAfterToolsOn(b: Chat | null) {
  const msgs = b?.messages
  if (!Array.isArray(msgs)) return false
  let i = msgs.length - 1
  while (i >= 0 && msgs[i]?.role === 'user') i--
  if (i === msgs.length - 1 || i < 0 || msgs[i]?.role !== 'tool') return false
  msgs.splice(i + 1, 0, { role: 'assistant', content: '' })
  return true
}

const FREE_ONLY = 'free_only'
const PRICE_TTL = 60_000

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

interface MagpieHost {
  readonly option?: (siteId: string, key: string) => unknown
}

async function recoverFrom400(input: {
  readonly siteId: string
  readonly res: Response
  readonly body: string
  readonly sysKey: string
  readonly model: string | undefined
  readonly send: (b: string) => Promise<Response>
  readonly shaped: (b: string) => string
}): Promise<{ res: Response; body: string }> {
  let { res, body } = input
  const { siteId, sysKey, model, send, shaped } = input
  let text = await res.text()
  const roles = new Set<string>()
  const paused = REFUSED.test(text) ? commaPaused(body, roles) : null
  if (paused) {
    body = paused
    res = await send(shaped(body))
    if (res.status === 400) text = await res.text()
    else if (sysKey && roles.has('system')) {
      learnedAdd(siteId, 'comma', sysKey)
    }
  }
  const moved =
    res.status === 400 && REFUSED.test(text) && sysKey && !learnedHas(siteId, 'moved', sysKey)
      ? systemAsUser(body)
      : null
  if (moved) {
    learnedAdd(siteId, 'moved', sysKey)
    body = moved
    res = await send(shaped(body))
    if (res.status === 400) text = await res.text()
  }
  const again =
    res.status === 400 && !learnedHas(siteId, 'afterTools', model) && AFTER_TOOLS_REFUSED.test(text)
      ? replyAfterTools(body)
      : null
  if (again) {
    learnedAdd(siteId, 'afterTools', model)
    res = await send(again)
  } else if (res.status === 400) {
    res = new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers })
  }
  return { res, body }
}

async function recoverChat400(input: {
  readonly siteId: string
  readonly res: Response
  readonly body: RequestInit['body']
  readonly signed: number
  readonly sysKey: string
  readonly model: string | undefined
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
    siteId: input.siteId,
    res,
    body: body as string,
    sysKey: input.sysKey,
    model: input.model,
    send: input.send,
    shaped: input.shaped,
  })
  res = recovered.res
  return { res, body: recovered.body as RequestInit['body'] }
}

async function finish(
  res: Response,
  native: boolean,
  names: Map<string, string>,
  renewed: boolean,
  keptFor: string,
  offeredSite: Site | null,
): Promise<Response> {
  if (res.status >= 400) return await explained(res)
  const raw = native ? res : await renamed(res, names)
  const stripped = native ? raw : offeredSite === null ? raw : await undsml(raw, offeredSite)
  const filtered = native ? res : unsaid(stripped)
  const shaped = native ? filtered : await extraKept(await tidied(filtered), keptFor)
  return kept(shaped, renewed ? 'renewed' : 'kept')
}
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
        Object.assign(credits, runsOutOf(sum ?? {}, packages, Date.now(), ofPlan) ?? {})
        Object.assign(extra, runsOutOf(sum ?? {}, packages, Date.now(), (code) => !ofPlan(code)) ?? {})
        out.windows.splice(out.windows.indexOf(total), 1, totalOf(credits, extra))
      } else {
        Object.assign(credits, runsOutOf(sum ?? {}, packages) ?? {})
      }
    } catch {}
  }
  await spareFree(site, a, out.windows)
  {
    const account = a.accountId || a.user || a.uid || ''
    const win = site.ai ? FREE_WINDOW_AI : FREE_WINDOW_CN
    const rows = freeWindowRows(account, Date.now(), process.cwd(), process.env, homedir(), win)
    const w = rows && freeWindowOf(rows, account, Date.now(), win)
    if (w) out.windows.push(w)
  }
  return { ...out, signIn: said }
}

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
async function prepareAuth(
  site: Site,
  a: Auth,
  stored: Auth,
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
      readonly extra: string
      readonly signed: number
    }
> {
  const { site, auth, headers, session, native, target, listed, effortList } = input
  const read = prepared(input.body, native)
  const body = read.body as RequestInit['body']
  const chat: Chat = read.chat ?? {}
  let changed = read.changed
  const names = native ? new Map<string, string>() : read.names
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
  const completion = !native && isCompletion(target, chat)
  if (completion && !namesEffort(chat) && withDefaultEffort(chat, await effortList(auth))) changed = true
  const extra = completion ? extraConversation(chat, session) : ''
  const signed = extra ? extraFieldsOn(chat, extraScope(site, auth, chat.model, extra)) : 0
  if (signed) changed = true
  chatHeaders(site, headers, chat.model)
  const who = scopeOf(auth)
  const ids = attendChat(headers, chat, session, who)
  return { kind: 'ready', body, chat, changed, names, completion, who, ids, extra, signed }
}

async function resolveLoaderAuth(
  site: Site,
  client: AuthStore,
  getAuth: () => Promise<Auth | undefined>,
): Promise<{ kind: 'ready'; auth: Auth; stored: Auth } | { kind: 'failed'; response: Response }> {
  const stored = await getAuth()
  if (!stored || (stored.type !== 'oauth' && stored.type !== 'api')) {
    throw new Error(`${site.name} isn't signed in`)
  }
  const keyed = stored.type === 'api' ? keyAccount(stored) : null
  const seen = keyed ?? withUnsaved(site, client, stored)
  const known = keyed === null ? refusedSignIn(site, seen) : undefined
  if (known !== undefined) {
    return { kind: 'failed', response: signedOut(site, seen, known, true, undefined) }
  }
  try {
    const auth = keyed ?? (await current(site, client, stored, getAuth))
    return { kind: 'ready', auth, stored }
  } catch (e) {
    const t = thrown(e)
    if (t?.signIn !== 'expired') throw e
    const why = t.why ?? (t.said ? `it refused the refresh token too (${t.said})` : (t.message ?? String(e)))
    return {
      kind: 'failed',
      response: signedOut(site, stored, why, stored.source !== 'desktop', undefined),
    }
  }
}

async function finalizeReply(input: {
  readonly site: Site
  readonly res: Response
  readonly model: string | undefined
  readonly auth: Auth
  readonly native: boolean
  readonly names: Map<string, string>
  readonly renewed: boolean
  readonly keptFor: string
  readonly offered: boolean
  readonly effortList: (a: Auth) => Promise<ModelList | null>
}): Promise<Response> {
  let { res } = input
  if (res.status >= 400) {
    const text = await res.text()
    const off = offlineSaid(text, input.model)
    if (off) {
      keepOffline(input.site.id, off.id)
      return offlineAnswer(input.site, res, text, off, off.replacement ? await input.effortList(input.auth) : null)
    }
    res = new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers })
  } else if (input.model && offlineHas(input.site.id, input.model)) {
    dropOffline(input.site.id, input.model)
  }
  return await finish(res, input.native, input.names, input.renewed, input.keptFor, input.offered ? input.site : null)
}

async function usageSummary(
  site: Site,
  client: AuthStore,
  getAuth: () => Promise<Auth | undefined>,
  auth: Auth,
  initial: Auth,
): Promise<
  | { readonly kind: 'ready'; readonly a: Auth; readonly sum: Record<string, unknown> | null; readonly said: string }
  | { readonly kind: 'blocked'; readonly usage: Usage }
> {
  let a = initial
  const SUMMARY = '/billing/meter/get-user-resource-summary'
  let said = 'kept'
  let sum: Record<string, unknown> | null = null
  try {
    sum = await meter(site, a, SUMMARY)
  } catch (e) {
    const t = thrown(e)
    if (t?.status !== 401) throw e
    const r = await reissued(site, client, getAuth, a, auth.access)
    if (!r.a) {
      return {
        kind: 'blocked',
        usage: {
          windows: [],
          error: refusedText(site, a, r.why, undefined),
          signIn: gone(a, r, t.invalidToken) ? 'expired' : 'kept',
        },
      }
    }
    a = r.a
    try {
      sum = await meter(site, a, SUMMARY)
    } catch (e) {
      const t = thrown(e)
      if (t?.status !== 401) throw e
      return {
        kind: 'blocked',
        usage: {
          windows: [],
          error: refusedText(site, a, 'it refused the token renewed for it too', undefined),
          signIn: a.source !== 'desktop' && t.invalidToken ? 'expired' : 'kept',
        },
      }
    }
    said = 'renewed'
  }
  return { kind: 'ready', a, sum, said }
}

function makePlugin(site: Site) {
  return async ({ client, magpie }: { client: AuthStore; magpie?: MagpieHost }) => {
    const lists = new Map<string, { at: number; list: ModelList }>()
    const listKey = (a: Auth): string => `${a.uid ?? ''}|${a.enterpriseId ?? ''}|${a.source === 'key' ? a.key : ''}`
    const listed = async (a: Auth, fresh = false): Promise<ModelList> => {
      const k = listKey(a)
      const was = lists.get(k)
      if (!fresh && was && Date.now() - was.at < PRICE_TTL) return was.list
      const now = Date.now()
      const list = (await liveModels(site, a)).filter((m) => !offlineHas(site.id, m.id, now))
      lists.set(k, { at: now, list })
      if (lists.size > 64) lists.delete(lists.keys().next().value ?? k)
      return list
    }
    const shown = (models: Record<string, unknown> | undefined): Record<string, unknown> =>
      shownOffline(site.id, models ?? {})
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
        p.models = shown({ ...configModels(site), ...(p.models ?? {}) })
      },
      'chat.headers': async (input: ChatHeadersInput | undefined, output: { headers: Record<string, string> }) => {
        const id = input?.model?.providerID ?? input?.provider?.info?.id
        if (id !== site.id || !input?.sessionID) return
        output.headers[SESSION] = String(input.sessionID).slice(0, 128)
      },
      provider: {
        id: site.id,
        async models(provider: ProviderConfig, { auth }: { auth?: Auth }) {
          if (auth?.type === 'api') {
            const a = keyAccount(auth)
            if (!a || !remoteConfig(a.key)) {
              if (freeOnly()) throw new Error(`${site.name} lists no prices for this key, and "Free models only" is on`)
              return shown(provider.models)
            }
            let ms: ModelList
            try {
              ms = await listed(a, true)
            } catch (e) {
              if (freeOnly()) throw e
              return shown(provider.models)
            }
            if (!ms.length && !freeOnly()) return shown(provider.models)
            return shown(Object.fromEntries(onlyFree(ms).map((m) => [m.id, modelOf(site, provider, m)])))
          }
          if (auth?.type !== 'oauth' || !(auth.access || auth.source)) return shown(provider.models)
          let ms: ModelList
          try {
            const a = await current(site, client, auth)
            ms = await listed(a, true)
          } catch (e) {
            if (freeOnly()) throw e
            return shown(provider.models)
          }
          if (!ms.length && !freeOnly()) return shown(provider.models)
          return shown(Object.fromEntries(onlyFree(ms).map((m) => [m.id, modelOf(site, provider, m)])))
        },
      },
      auth: {
        provider: site.id,
        refreshLead: LEAD_MS,
        refresh: (auth: Auth) => refreshed(site, auth),
        async checkin(getAuth: () => Promise<Auth | undefined>) {
          const auth = await getAuth()
          if (auth?.type === 'api')
            return { outcome: 'ineligible', message: 'check-in needs a signed-in account, not an API key' }
          if (auth?.type !== 'oauth' || !(auth.access || auth.source))
            return { outcome: 'failed', message: 'not signed in' }
          const seen = withUnsaved(site, client, auth)
          const known = refusedSignIn(site, seen)
          if (known !== undefined) return { outcome: 'ineligible', message: refusedText(site, seen, known, undefined) }
          let a: Auth
          try {
            a = await current(site, client, seen, getAuth)
          } catch (e) {
            const t = thrown(e)
            if (t?.signIn === 'expired') {
              return {
                outcome: 'ineligible',
                message: refusedText(site, auth, t.why ?? t.message ?? String(e), undefined),
              }
            }
            throw e
          }
          return await checkinOf(site, a, { waits: [2000, 4000] })
        },
        options: [
          {
            key: FREE_ONLY,
            label: 'Free models only',
            description: `Lists only the models ${site.name} serves at no cost, and turns away a request for any other here instead of sending it, so no credits are spent. A model free only at night counts as paid.`,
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
            baseURL: '',
            apiKey: '',
            async fetch(input: Request | string, init?: RequestInit): Promise<Response> {
              const found = await resolveLoaderAuth(site, client, getAuth)
              if (found.kind === 'failed') return found.response
              let a = found.auth
              const trip = await prepareAuth(site, a, found.stored, input, init)
              a = trip.auth
              const req = trip.req
              const headers = trip.headers
              const session = trip.session
              let body = trip.body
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
              const model = chat?.model
              const offered = completion && offersTools(chat)
              const post = (b: string | ArrayBuffer | ArrayBufferView | null | undefined): Promise<Response> => {
                const z = gzipped(completion, b)
                if (z) headers.set('Content-Encoding', 'gzip')
                else headers.delete('Content-Encoding')
                const sent = (z ?? b) as RequestInit['body']
                const method = init?.method ?? req?.method
                const target = req ? moved(site, a, req.url) : moved(site, a, String(input))
                return upstreamFetch(target, {
                  ...init,
                  ...(method ? { method } : {}),
                  headers,
                  body: sent,
                }).then(
                  (res) => emptyRefusal(site, a, res, init?.signal),
                  (e) => unanswered(site, a, z ?? b, e, init?.signal),
                )
              }
              let renewed = false
              const ours = new WeakSet()
              const out = (why: string, expired: boolean, res?: Response): Response => {
                const note = res === undefined ? undefined : edgeNotes.get(res)
                const r = signedOut(site, a, why, expired && a.source !== 'desktop', note)
                ours.add(r)
                return r
              }
              const resendable = (b: unknown): boolean =>
                b == null || typeof b === 'string' || b instanceof ArrayBuffer || ArrayBuffer.isView(b)
              const send = async (b: string | ArrayBuffer | ArrayBufferView | null | undefined): Promise<Response> => {
                if (!renewed) {
                  const knownSent = refusedSignIn(site, a)
                  if (knownSent !== undefined) return out(knownSent, true)
                }
                const res = await post(b)
                if (res.status !== 401) return res
                if (renewed) return out('it refused the token renewed for it too', invalidToken(res), res)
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
                chatHeaders(site, headers, model)
                const nextWho = scopeOf(a)
                ids = reattend(headers, ids, who, nextWho)
                who = nextWho
                const again = await post(b)
                if (again.status !== 401) return again
                return out('it refused the token renewed for it too', invalidToken(again), again)
              }
              const sysKey = native ? '' : digestOf(systemKeyOf(chat))
              if (sysKey && learnedHas(site.id, 'moved', sysKey) && systemAsUserOn(chat)) changed = true
              if (sysKey && learnedHas(site.id, 'comma', sysKey) && commaPausedOn(chat)) changed = true
              const shaped = (b: string): string =>
                !native && learnedHas(site.id, 'afterTools', model) ? (replyAfterTools(b) ?? b) : b
              if (!native && learnedHas(site.id, 'afterTools', model) && replyAfterToolsOn(chat)) changed = true
              if (changed) body = JSON.stringify(chat)
              chat = {}
              let res = await send(body as string | ArrayBuffer | ArrayBufferView | null | undefined)
              if (native && res.status >= 400) {
                res = await retryWithoutThinking(res, body, send)
              }
              if (res.status === 400 && !native) {
                const recovered = await recoverChat400({
                  siteId: site.id,
                  res,
                  body,
                  signed: prep.signed,
                  sysKey,
                  model,
                  send: (b) => send(b),
                  shaped,
                })
                res = recovered.res
                body = recovered.body
              }
              if (ours.has(res)) return res
              return await finalizeReply({
                site,
                res,
                model,
                auth: a,
                native,
                names,
                renewed,
                keptFor: prep.extra,
                offered,
                effortList,
              })
            },
          }
        },
        async usage(getAuth: () => Promise<Auth | undefined>): Promise<Usage> {
          const auth = await getAuth()
          if (auth?.type === 'api') {
            return {
              windows: [],
              error: `credits unknown with an API key (WorkBuddy's own client reads none with one); see ${site.keys.replace(/\/profile\/keys$/, '')}`,
              signIn: 'kept',
            }
          }
          if (auth?.type !== 'oauth' || !(auth.access || auth.source))
            return { windows: [], error: 'not signed in', signIn: 'kept' }
          const seen = withUnsaved(site, client, auth)
          const known = refusedSignIn(site, seen)
          if (known !== undefined) {
            return { windows: [], error: refusedText(site, seen, known, undefined), signIn: 'expired' }
          }
          try {
            const initial = await current(site, client, auth, getAuth)
            const got = await usageSummary(site, client, getAuth, auth, initial)
            if (got.kind === 'blocked') return got.usage
            const out = usageOf(got.sum ?? {}, auth.plan, site)
            if (!out.windows.length) {
              let ent = null
              try {
                ent = enterpriseUsageOf((await meter(site, got.a, '/billing/meter/get-enterprise-user-usage')) ?? {})
              } catch {}
              if (ent) {
                return {
                  plan: auth.plan || 'Enterprise',
                  windows: await spareFree(site, got.a, [ent]),
                  signIn: got.said,
                }
              }
            }
            return await enrichUsage(out, site, got.a, got.sum ?? {}, got.said)
          } catch (e) {
            const t = thrown(e)
            if (t?.signIn === 'expired' && auth.source !== 'desktop') {
              return {
                windows: [],
                error: refusedText(site, auth, t.why ?? t.message ?? String(e), undefined),
                signIn: 'expired',
              }
            }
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
            type: 'api',
            label: `${site.name} API key`,
            placeholder: `from ${site.keys.replace(/^https:\/\//, '')}`,
          },
        ],
      },
    }
  }
}

const REFUSED_HINT =
  "WorkBuddy refused words in this client's prompt (most often its system prompt); use it from Hermes, OpenCode or Pi, or add another provider to this group"

const REFUSED_DOC = 'https://github.com/magpie-community/plugins/blob/main/packages/workbuddy/REFUSED.md'

const REFUSED = /unapproved channel|illegal api invocation/i

const BAD_SIGNATURE =
  /thinking_signature_invalid|invalid\s+`?signature`?\s+in\s+`?thinking|block is bound to a different conversation|"internal_code"\s*:\s*"?11159/i

const RESTRICTED_HINT =
  'WorkBuddy restricted this account for unusual activity; it stays out until WorkBuddy lifts that, which an appeal (Submit feedback in WorkBuddy) asks for'
const RESTRICTED_CODE = 11140
const RESTRICTED_TEXT =
  /account has been restricted due to unusual activity|账号存在异常行为|帳號存在異常行為|["']code["']\s*:\s*["']?11140(?![\d.])/i

const EXHAUSTED_HINT =
  'WorkBuddy requires an active credit package even for 0-rate free models; check your account package balance'
const EXHAUSTED_TEXT = /credits exhausted|额度已用尽|["']code["']\s*:\s*["']?14018(?![\d.])/i

const OFFLINE_CODE = 11166
const OFFLINE_TEXT =
  /model \[([^\]\s]{1,200})\] is offline since ([^\s()]{1,40})(?:\s*\(replacement:\s*([^\s()]{1,200})\))?/i

interface OfflineSaid {
  readonly id: string
  readonly since: string
  readonly replacement: string
  readonly msg: string
}

function offlineSaid(text: string, model: string | undefined): OfflineSaid | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {}
  const root = isRecord(v) ? v : null
  const at = root !== null && isRecord(root.error) ? root.error : root
  const data = at !== null && isRecord(at.data) ? at.data : null
  const rootData = root !== null && isRecord(root.data) ? root.data : null
  const codes = [at?.internal_code, data?.code, at?.code, root?.code, rootData?.code]
    .filter((c) => c != null)
    .map(Number)
  const candidates: unknown[] = [
    at?.message,
    at?.msg,
    data?.msg,
    root?.msg,
    rootData?.msg,
    typeof root?.error === 'string' ? root.error : undefined,
  ]
  const said = candidates.find((s): s is string => typeof s === 'string' && OFFLINE_TEXT.test(s))
  const m = (said ?? text).match(OFFLINE_TEXT)
  if (!m && !codes.includes(OFFLINE_CODE)) return null
  const id = m?.[1] || model
  if (!id) return null
  return { id, since: m?.[2] ?? '', replacement: m?.[3] ?? '', msg: (said ?? m?.[0] ?? '').trim() }
}

function offlineAnswer(
  site: Site,
  res: Response,
  text: string,
  off: OfflineSaid,
  list: readonly { readonly id?: string }[] | null,
): Response {
  const has = off.replacement && Array.isArray(list) ? list.some((m) => m?.id === off.replacement) : null
  const instead = !off.replacement
    ? ''
    : has === true
      ? ` ${site.name} names ${off.replacement} as its replacement, which this account has: pick it instead.`
      : has === false
        ? ` ${site.name} names ${off.replacement} as its replacement, which this account's models don't include.`
        : ` ${site.name} names ${off.replacement} as its replacement.`
  const message =
    `${off.msg || `model [${off.id}] is offline`} — ${site.name} serves ${off.id} no more: the model is retired there and not available, though ${site.name}'s model list still names it, ` +
    `so it is left out of ${site.name}'s models.${instead}`
  const headers = new Headers(res.headers)
  headers.set('content-type', 'application/json')
  headers.delete('content-length')
  headers.delete('content-encoding')
  headers.set('X-Magpie-Sign-In', 'kept')
  const status = [400, 404, 410, 422].includes(res.status) ? res.status : 400
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {}
  const root = isRecord(v) ? v : null
  const at =
    root !== null && isRecord(root.error)
      ? (root.error as unknown as ErrorEnvelope['error'] & { requestId?: string; request_id?: string })
      : null
  const envelope = root as ErrorEnvelope | null
  const requestId = requestIdOf(envelope, at ?? null)
  const error = {
    message,
    type: 'invalid_request_error',
    code: 'model_not_found',
    ...(requestId ? { request_id: requestId } : {}),
  }
  return new Response(JSON.stringify({ error, code: OFFLINE_CODE }), {
    status,
    statusText: status === res.status ? res.statusText : 'Bad Request',
    headers,
  })
}

function kept(res: Response, said: string = 'kept') {
  const headers = new Headers(res.headers)
  headers.set('X-Magpie-Sign-In', said)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

const SAID_MAX = 300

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
  const inner = at?.internal_code ?? (typeof v?.error === 'string' ? v.error.match(/^(\d{5}):/)?.[1] : undefined)
  const codes = [inner, at?.data?.code, at?.code, v?.code, v?.data?.code].filter((c) => c != null).map(Number)
  const isRefused = REFUSED.test(text)
  const isRestricted = !isRefused && (codes.includes(RESTRICTED_CODE) || RESTRICTED_TEXT.test(text))
  const isExhausted = !isRestricted && (codes.includes(14018) || EXHAUSTED_TEXT.test(text))
  const said = saidOf(v)
  if (!isRefused && !isRestricted && !isExhausted) {
    return again(said ? JSON.stringify({ ...v, msg: said }) : text)
  }

  let msg = text.trim()
  if (at && typeof at.message === 'string') msg = at.message
  else if (typeof at?.data?.msg === 'string') msg = at.data.msg
  else if (typeof v?.error === 'string') msg = v.error
  else if (said) msg = said
  else if (typeof v?.msg === 'string' && v.msg) msg = v.msg
  else if (typeof v?.data?.msg === 'string') msg = v.data.msg

  const hint = isRefused ? REFUSED_HINT : isRestricted ? RESTRICTED_HINT : EXHAUSTED_HINT
  const type = isRefused || isRestricted ? 'permission_error' : 'insufficient_quota'
  const errCode = isRefused ? null : isRestricted ? RESTRICTED_CODE : 14018
  const where = isRefused ? `${REFUSED_DOC} — ` : ''
  msg = `${msg} — ${where}${hint}`
  const headers = new Headers(res.headers)
  headers.set('content-type', 'application/json')
  headers.delete('content-length')
  headers.delete('content-encoding')
  headers.set('X-Magpie-Sign-In', 'kept')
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

export const _internal = {
  WBError,
  configureState: configureWorkBuddyState,
  resetState: () => configureWorkBuddyState(null),
  learnedHas,
  learnedAdd,
  offlineHas,
  keepOffline,
  dropOffline,
  offlineSaid,
  offlineAnswer,
  invalidAt,
  keepInvalid,
  dropInvalid,
  refusedRefresh,
  refusedSignIn,
  refusedOnce,
  signInGone,
  refreshRefused,
  unsentWhy,
  stampOf,
  digestOf,
  normalizeParts,
  normalizePart,
  chatHeaders,
  appOf,
  cliOf,
  undsml,
  dsmlText,
  offersTools,
  checkinAgent,
  checkinPaths: CHECKIN_PATHS,
  resourcePaths: RESOURCE_PATHS,
  SIGN_IN,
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
