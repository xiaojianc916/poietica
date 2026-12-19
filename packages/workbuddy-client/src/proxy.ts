import { randomBytes } from 'node:crypto'
import type { WorkBuddyModel, WorkBuddySession } from './types'

export interface WorkBuddyProxyAccount {
  readonly id: string
  readonly session: WorkBuddySession
}

export type WorkBuddyFailureKind =
  'sign_in' | 'restricted' | 'exhausted' | 'rate_limit' | 'unknown' | 'model_state' | 'model_offline'

export interface WorkBuddyAccountFailure {
  readonly kind: WorkBuddyFailureKind
  readonly status: number
  readonly signIn: 'expired' | 'kept' | 'renewed' | null
  readonly resetAt?: number
  readonly model?: string
}

export interface WorkBuddyProxyAccounts {
  readonly accounts: readonly WorkBuddyProxyAccount[]
  readonly restingUntil?: number
}

export interface WorkBuddyProxyOptions {
  readonly secret: string
  readonly accounts: (session?: string) => Promise<WorkBuddyProxyAccounts>
  readonly models: () => readonly WorkBuddyModel[]
  readonly onAccountFailure?: (accountId: string, failure: WorkBuddyAccountFailure) => void
  readonly onAccountRenewed?: (accountId: string) => void
  readonly onAccountAnswered?: (accountId: string, session?: string) => void
  readonly onModelOffline?: (model: string, accountId: string) => void
  readonly upstream?: string
  readonly log?: (message: string, data?: Record<string, unknown>) => void
}

export interface WorkBuddyProxy {
  readonly port: number
  readonly baseUrl: string
  stop(): void
}

const MAX_BODY_BYTES = 64 * 1024 * 1024
const MAX_ERROR_BYTES = 64 * 1024
const DEFAULT_UPSTREAM = 'https://copilot.tencent.com/v2/chat/completions'
const SIGN_IN_HEADER = 'x-magpie-sign-in'
const SESSION_HEADER = 'x-magpie-workbuddy-session'
const CONVERSATION_HEADER = 'x-conversation-id'

const RESTRICTED = /account has been restricted due to unusual activity|账号存在异常行为|帳號存在異常行為/i
const RESTRICTED_CODE = 11140
const EXHAUSTED = /credits exhausted|额度已用尽/i
const EXHAUSTED_CODE = 14018
const MODEL_STATE_CODE = 11133
const MODEL_OFFLINE_CODE = 11166
const MODEL_OFFLINE =
  /model \[[^\]\s]+\] is offline since|["']?code["']?\s*:\s*["']?model_not_found|the model is retired there/i
const RESET_AT = /(?:reset at|将在|将于)\s*(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2}):(\d{2})/i
const RESET_OFFSET = /\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b/i
const MAX_RESET_AHEAD_MS = 7 * 24 * 60 * 60 * 1000
const PRIVATE_HEADERS = [
  'set-cookie',
  'www-authenticate',
  'proxy-authenticate',
  'cache-control',
  'expires',
  'pragma',
  'location',
  'content-encoding',
  'content-length',
  'transfer-encoding',
]

function failure(status: number, message: string, code: string, retryAfterSeconds?: number): Response {
  const headers: Record<string, string> = { 'cache-control': 'no-store' }
  if (retryAfterSeconds !== undefined) {
    headers['retry-after'] = String(Math.max(1, Math.ceil(retryAfterSeconds)))
  }
  return Response.json({ error: { message, type: 'invalid_request_error', code } }, { status, headers })
}

export function randomProxySecret(): string {
  return randomBytes(24).toString('hex')
}

function withoutPrivate(headers: Headers): Headers {
  const out = new Headers(headers)
  for (const name of PRIVATE_HEADERS) out.delete(name)
  out.delete(SIGN_IN_HEADER)
  return out
}

function passThrough(response: Response): Response {
  const dirty = PRIVATE_HEADERS.some((name) => response.headers.has(name)) || response.headers.has(SIGN_IN_HEADER)
  if (!dirty) return response
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: withoutPrivate(response.headers),
  })
}

function signInOf(response: Response): WorkBuddyAccountFailure['signIn'] {
  const said = response.headers.get(SIGN_IN_HEADER)?.trim().toLowerCase()
  return said === 'expired' || said === 'kept' || said === 'renewed' ? said : null
}

function codesOf(text: string): number[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }
  if (parsed === null || typeof parsed !== 'object') return []
  const record = parsed as Record<string, unknown>
  const error = (record.error ?? {}) as Record<string, unknown>
  const data = (record.data ?? {}) as Record<string, unknown>
  const inner = (error.data ?? {}) as Record<string, unknown>
  return [error.code, record.code, data.code, error.internal_code, inner.code]
    .map((code) => (typeof code === 'number' ? code : typeof code === 'string' ? Number(code) : Number.NaN))
    .filter((code) => Number.isFinite(code))
}

function resetAtOf(text: string, now: number): number | undefined {
  const at = RESET_AT.exec(text)
  if (at === null) return undefined
  const offset = RESET_OFFSET.exec(text)
  if (offset === null) return undefined
  const minutes = Number(offset[2]) * 60 + Number(offset[3] ?? 0)
  if (minutes > 14 * 60) return undefined
  const [, year, month, day, hour, minute, second] = at
  const signed = offset[1] === '-' ? -minutes : minutes
  const when = Date.UTC(+year!, +month! - 1, +day!, +hour!, +minute!, +second!) - signed * 60_000
  if (!Number.isFinite(when) || when <= now || when - now > MAX_RESET_AHEAD_MS) return undefined
  return when
}

function modelOf(body: string): string | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object') return undefined
  const model = (parsed as { model?: unknown }).model
  return typeof model === 'string' && model !== '' ? model : undefined
}

function kindOf(status: number, text: string): WorkBuddyFailureKind | null {
  const codes = codesOf(text)
  if (status === 401) return 'sign_in'
  if (status === 403) {
    return codes.includes(RESTRICTED_CODE) || RESTRICTED.test(text) ? 'restricted' : null
  }
  if (status === 429) {
    return codes.includes(EXHAUSTED_CODE) || EXHAUSTED.test(text) ? 'exhausted' : 'rate_limit'
  }
  if (status === 400 || status === 404 || status === 422) return badRequestKind(codes, text)
  if (status >= 500 || status === 408) return 'unknown'
  return null
}

function badRequestKind(codes: readonly number[], text: string): WorkBuddyFailureKind | null {
  if (codes.includes(EXHAUSTED_CODE) || EXHAUSTED.test(text)) return 'exhausted'
  if (codes.includes(MODEL_OFFLINE_CODE) || MODEL_OFFLINE.test(text)) return 'model_offline'
  if (codes.includes(MODEL_STATE_CODE)) return 'model_state'
  return null
}

interface Judgement {
  readonly response: Response
  readonly failure: WorkBuddyAccountFailure | null
}

async function judgeFailure(response: Response, now: number, model: string | undefined): Promise<Judgement> {
  const declared = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > MAX_ERROR_BYTES) {
    return { response: passThrough(response), failure: null }
  }
  let text: string
  try {
    text = await response.text()
  } catch {
    return { response: failure(502, 'WorkBuddy 上游的应答读不下来', 'upstream_unavailable'), failure: null }
  }
  const rebuilt = new Response(text, {
    status: response.status,
    statusText: response.statusText,
    headers: withoutPrivate(response.headers),
  })
  const kind = kindOf(response.status, text)
  if (kind === null) return { response: rebuilt, failure: null }
  const resetAt = resetAtOf(text, now)
  return {
    response: rebuilt,
    failure: {
      kind,
      status: response.status,
      signIn: signInOf(response),
      ...(resetAt === undefined ? {} : { resetAt }),
      ...(model === undefined ? {} : { model }),
    },
  }
}

type ChatBody = { readonly ok: true; readonly body: string } | { readonly ok: false; readonly response: Response }

async function readChatBody(request: Request): Promise<ChatBody> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return { ok: false, response: failure(413, '请求体过大', 'body_too_large') }
  }
  try {
    const body = await request.text()
    if (body.length === 0) return { ok: false, response: failure(400, '请求体为空', 'invalid_body') }
    if (body.length > MAX_BODY_BYTES) return { ok: false, response: failure(413, '请求体过大', 'body_too_large') }
    return { ok: true, body }
  } catch {
    return { ok: false, response: failure(400, '读不到请求体', 'invalid_body') }
  }
}

function sessionKeyOf(request: Request): string | undefined {
  const session = request.headers.get(CONVERSATION_HEADER)?.trim()
  return session === undefined || session === '' ? undefined : session
}

function upstreamHeaders(session: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'text/event-stream' }
  if (session !== undefined) headers[SESSION_HEADER] = session
  return headers
}

type Attempt =
  | { readonly done: Response }
  | {
      readonly done: null
      readonly response: Response
      readonly reason: string
      readonly kind: WorkBuddyFailureKind
    }

async function askAccount(
  options: WorkBuddyProxyOptions,
  account: WorkBuddyProxyAccount,
  upstream: string,
  headers: Record<string, string>,
  body: string,
  model: string | undefined,
  signal: AbortSignal,
  at: number,
  session: string | undefined,
): Promise<Attempt> {
  let response: Response
  try {
    response = await account.session.fetch(new Request(upstream, { method: 'POST', headers, body, signal }))
  } catch (cause) {
    if (signal.aborted) return { done: failure(499, '客户端已取消这次请求', 'request_cancelled') }
    options.log?.('WorkBuddy 上游请求失败', { account: account.id, error: String(cause) })
    return {
      done: null,
      response: failure(502, 'WorkBuddy 上游没有应答', 'upstream_unavailable'),
      reason: 'WorkBuddy 上游没有应答',
      kind: 'unknown',
    }
  }
  if (response.status < 400) {
    options.onAccountAnswered?.(account.id, session)
    if (signInOf(response) === 'renewed') options.onAccountRenewed?.(account.id)
    return { done: passThrough(response) }
  }
  const judged = await judgeFailure(response, at, model)
  if (judged.failure === null) return { done: judged.response }
  if (judged.failure.kind === 'model_offline' && model !== undefined) {
    options.onModelOffline?.(model, account.id)
  }
  if (judged.failure.kind !== 'model_state' && judged.failure.kind !== 'model_offline') {
    options.onAccountFailure?.(account.id, judged.failure)
  }
  return { done: null, response: judged.response, reason: 'WorkBuddy 没有可用账号', kind: judged.failure.kind }
}

async function sendToAccounts(
  options: WorkBuddyProxyOptions,
  accounts: readonly WorkBuddyProxyAccount[],
  upstream: string,
  headers: Record<string, string>,
  body: string,
  model: string | undefined,
  signal: AbortSignal,
  now: () => number,
  session: string | undefined,
): Promise<Response> {
  const last = accounts.length - 1
  let reason = 'WorkBuddy 没有可用账号'
  for (const [index, account] of accounts.entries()) {
    if (signal.aborted) return failure(499, '客户端已取消这次请求', 'request_cancelled')
    const attempt = await askAccount(options, account, upstream, headers, body, model, signal, now(), session)
    if (attempt.done !== null) return attempt.done
    reason = attempt.reason
    if (attempt.kind === 'restricted') return attempt.response
    if (index === last) return attempt.response
    await attempt.response.body?.cancel().catch(() => undefined)
  }
  return failure(502, reason, 'upstream_unavailable')
}

function allResting(restingUntil: number, now: number): Response {
  const seconds = Math.max(1, Math.ceil((restingUntil - now) / 1000))
  const minutes = Math.ceil(seconds / 60)
  return failure(
    429,
    `所有 WorkBuddy 账号都在冷却，最早 ${String(minutes)} 分钟后恢复`,
    'all_accounts_resting',
    seconds,
  )
}

async function handleChat(
  request: Request,
  options: WorkBuddyProxyOptions,
  upstream: string,
  now: () => number,
): Promise<Response> {
  if (request.method !== 'POST') return failure(405, 'method not allowed', 'method_not_allowed')
  const parsed = await readChatBody(request)
  if (!parsed.ok) return parsed.response
  const session = sessionKeyOf(request)
  let handed: WorkBuddyProxyAccounts
  try {
    handed = await options.accounts(session)
  } catch (cause) {
    options.log?.('读取 WorkBuddy 账号失败', { error: String(cause) })
    return failure(500, 'WorkBuddy 账号状态不可用', 'accounts_unavailable')
  }
  if (handed.accounts.length === 0) {
    if (handed.restingUntil !== undefined) return allResting(handed.restingUntil, now())
    return failure(401, '还没有登录 WorkBuddy 账号', 'not_signed_in')
  }
  return await sendToAccounts(
    options,
    handed.accounts,
    upstream,
    upstreamHeaders(session),
    parsed.body,
    modelOf(parsed.body),
    request.signal,
    now,
    session,
  )
}

export function createWorkBuddyProxyHandler(
  options: WorkBuddyProxyOptions,
  now: () => number = Date.now,
): (request: Request) => Promise<Response> {
  const prefix = `/p/${options.secret}/v1`
  const upstream = options.upstream ?? DEFAULT_UPSTREAM
  return async (request) => {
    const url = new URL(request.url)
    try {
      if (url.pathname === `${prefix}/health`) {
        return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } })
      }
      if (url.pathname === `${prefix}/models`) {
        return Response.json(
          {
            object: 'list',
            data: options.models().map((model) => ({ id: model.id, object: 'model', owned_by: 'workbuddy' })),
          },
          { headers: { 'cache-control': 'no-store' } },
        )
      }
      if (url.pathname !== `${prefix}/chat/completions`) {
        if (url.pathname.startsWith(`${prefix}/images/`)) {
          return failure(400, 'WorkBuddy 反代只提供对话，不提供绘图', 'images_not_supported')
        }
        return failure(404, 'not found', 'not_found')
      }
      return await handleChat(request, options, upstream, now)
    } catch (cause) {
      options.log?.('WorkBuddy 反代处理请求失败', { error: String(cause) })
      return failure(500, 'WorkBuddy 反代内部错误', 'proxy_failed')
    }
  }
}

export function startWorkBuddyProxy(options: WorkBuddyProxyOptions): WorkBuddyProxy {
  const prefix = `/p/${options.secret}/v1`
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    maxRequestBodySize: MAX_BODY_BYTES,
    error: (cause) => {
      options.log?.('WorkBuddy 反代未捕获的异常', { error: String(cause) })
      return failure(500, 'WorkBuddy 反代内部错误', 'proxy_failed')
    },
    fetch: createWorkBuddyProxyHandler(options),
  })
  server.unref()
  const port = server.port ?? 0
  return {
    port,
    baseUrl: `http://127.0.0.1:${String(port)}${prefix}`,
    stop() {
      void server.stop(false).catch((cause: unknown) => {
        options.log?.('WorkBuddy 反代关停失败', { error: String(cause) })
      })
    },
  }
}
