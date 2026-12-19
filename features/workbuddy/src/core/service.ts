import { randomUUID } from 'node:crypto'
import { AppError, errorMessageOf, type Logger } from '@poietica/foundation'
import type { CustomProviderDef, ModelsPort } from '@poietica/runtime-protocol'
import {
  type WorkBuddyCheckin as ClientCheckin,
  type WorkBuddyUsage as ClientUsage,
  configureWorkBuddyState,
  createSession,
  listModelCatalogue,
  randomProxySecret,
  startBrowserSignIn,
  startWorkBuddyProxy,
  WorkBuddyClientError,
  type WorkBuddyCredentials,
  type WorkBuddyModel,
  type WorkBuddyProxy,
  type WorkBuddyProxyAccounts,
  type WorkBuddyProxyOptions,
  type WorkBuddySession,
} from '@poietica/workbuddy-client'
import {
  type WorkBuddyAccount,
  type WorkBuddyCheckin,
  type WorkBuddyLoginEvent,
  type WorkBuddyProxy as WorkBuddyProxyView,
  type WorkBuddySnapshot,
  type WorkBuddyUsage,
  WorkBuddyUsage as WorkBuddyUsageSchema,
  type WorkBuddyUsageWindow,
} from '../contract'
import { workbuddyErrors } from '../contract/errors'
import type { AccountAuthPatch, AccountCheckinRecord, AccountRecord, WorkBuddyRepository } from './repository'

type AccountFailure = Parameters<NonNullable<WorkBuddyProxyOptions['onAccountFailure']>>[1]

export const PROVIDER_ID = 'workbuddy'
const PROVIDER_NAME = 'WorkBuddy'
const SETTING_ENABLED = 'proxy_enabled'
const SETTING_AUTO_CHECKIN = 'auto_checkin'
const SETTING_PREFERRED = 'preferred_account_id'
const SETTING_PROVIDER = 'provider_registered'
const CHECKIN_INTERVAL_MS = 5 * 60 * 1000
const CHECKIN_RETRY_MS = 30 * 60 * 1000
const CHECKIN_SURE_HOUR = 12
const MINUTE_MS = 60 * 1000
const REST_RESTRICTED_MS = 2 * 60 * MINUTE_MS
const REST_EXHAUSTED_MS = 30 * MINUTE_MS
const REST_RATE_LIMIT_MS = MINUTE_MS
const REST_RATE_LIMIT_MAX_MS = 30 * MINUTE_MS
const REST_UNKNOWN_MS = MINUTE_MS
const REST_UNKNOWN_MAX_MS = 10 * MINUTE_MS
const REST_FORGET_MS = 30 * MINUTE_MS
const REST_PROBE_MS = MINUTE_MS
const USED_LOW_PERCENT = 90
const USED_SPENT_PERCENT = 98
const STICK_TTL_MS = 5 * MINUTE_MS
const STICK_MAX = 512

export interface WorkBuddyServiceDeps {
  readonly repository: WorkBuddyRepository
  readonly models: ModelsPort
  readonly logger: Logger
  readonly now: () => number
  readonly emitChanged: () => void
  readonly emitLogin: (event: WorkBuddyLoginEvent) => void
  readonly startProxy?: typeof startWorkBuddyProxy
  readonly openSession?: typeof createSession
}

export interface WorkBuddyService {
  start(): Promise<void>
  dispose(): void
  snapshot(): WorkBuddySnapshot
  startBrowserLogin(accountId: string | null): Promise<{ loginId: string; url: string; instructions: string }>
  cancelLogin(loginId: string): void
  removeAccount(accountId: string): Promise<void>
  setPreferred(accountId: string): void
  refreshUsage(accountId: string | null): Promise<WorkBuddySnapshot>
  checkin(accountId: string): Promise<WorkBuddyCheckin>
  setEnabled(enabled: boolean): Promise<WorkBuddySnapshot>
  setAutoCheckin(enabled: boolean): Promise<WorkBuddySnapshot>
  repairProvider(): Promise<WorkBuddySnapshot>
}

interface LoginAttempt {
  readonly accountId: string | null
  readonly controller: AbortController
  cancelled: boolean
}

const BEIJING_OFFSET_MS = 8 * 60 * MINUTE_MS

function localDay(at: number): string {
  const date = new Date(at + BEIJING_OFFSET_MS)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(date.getUTCFullYear())}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

function beijingHour(at: number): number {
  return new Date(at + BEIJING_OFFSET_MS).getUTCHours()
}

function appErrorOf(cause: unknown, fallback: { code: string; message: string }): AppError {
  if (!(cause instanceof WorkBuddyClientError)) {
    return new AppError(fallback.code, fallback.message)
  }
  const codes: Record<string, string> = {
    not_signed_in: workbuddyErrors.not_signed_in,
    login_failed: workbuddyErrors.login_failed,
    usage_failed: workbuddyErrors.usage_failed,
    checkin_failed: workbuddyErrors.checkin_failed,
  }
  return new AppError(codes[cause.code] ?? fallback.code, cause.message)
}

function authPatchOf(credentials: WorkBuddyCredentials): AccountAuthPatch {
  return {
    authType: credentials.type,
    access: credentials.access,
    refresh: credentials.refresh,
    expires: credentials.expires,
    refreshExpiresAt: credentials.refreshExpiresAt,
    uid: credentials.uid,
    domain: credentials.domain,
    tokenType: credentials.tokenType,
    enterpriseId: credentials.enterpriseId,
    apiKey: credentials.type === 'api' ? credentials.key : '',
  }
}

function credentialsOf(record: AccountRecord): WorkBuddyCredentials {
  return {
    type: record.authType,
    access: record.access,
    refresh: record.refresh,
    expires: record.expires,
    refreshExpiresAt: record.refreshExpiresAt,
    uid: record.uid,
    accountId: record.label,
    domain: record.domain,
    tokenType: record.tokenType,
    enterpriseId: record.enterpriseId,
    key: record.apiKey,
  }
}

function withWindowDefaults(usage: unknown): unknown {
  if (typeof usage !== 'object' || usage === null) return usage
  const windows = (usage as { windows?: unknown }).windows
  if (!Array.isArray(windows)) return usage
  return {
    ...usage,
    windows: windows.map((window) => {
      if (typeof window !== 'object' || window === null) return window
      return { aside: false, runsOut: null, notModels: null, ...window }
    }),
  }
}

function parseUsage(record: AccountRecord): WorkBuddyUsage | null {
  if (record.usageJson === null) return null
  try {
    const parsed = WorkBuddyUsageSchema.safeParse(withWindowDefaults(JSON.parse(record.usageJson)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function usageIsExpired(usage: ClientUsage): boolean {
  if (usage.signIn === 'expired') return true
  return usage.error !== null && /401|unauthor|sign.?in|重新登录|登录/i.test(usage.error)
}

function checkinViewOf(record: AccountCheckinRecord): WorkBuddyCheckin {
  return {
    at: record.at,
    day: record.day,
    outcome: record.outcome as WorkBuddyCheckin['outcome'],
    credit: record.credit,
    streak: record.streak,
    message: record.message,
  }
}

function checkinNextTryAt(outcome: string, at: number): number {
  if (outcome === 'failed') return at + CHECKIN_RETRY_MS
  if (outcome === 'ineligible' || outcome === 'inactive') {
    return beijingHour(at) < CHECKIN_SURE_HOUR ? at + CHECKIN_RETRY_MS : 0
  }
  return 0
}

function checkinDue(record: AccountRecord, day: string, at: number): boolean {
  const checkin = record.checkin
  if (checkin === null || checkin.day !== day) return true
  if (checkin.outcome === 'done' || checkin.outcome === 'claimed') return false
  return at >= checkin.nextTryAt
}

function checkinIneligibleRecord(at: number): AccountCheckinRecord {
  return {
    day: localDay(at),
    at,
    outcome: 'ineligible',
    message: 'API Key 账号不参与签到',
    credit: null,
    streak: null,
    nextTryAt: 0,
  }
}

export function createWorkBuddyService(deps: WorkBuddyServiceDeps): WorkBuddyService {
  const { repository, models, logger, now, emitChanged, emitLogin } = deps
  const startProxy = deps.startProxy ?? startWorkBuddyProxy
  const openSession = deps.openSession ?? createSession
  const saved = repository.settings()
  configureWorkBuddyState({
    load: () => repository.settings().client_state ?? null,
    save: (json) => repository.setSetting('client_state', json),
  })
  let enabled = saved[SETTING_ENABLED] !== '0'
  let autoCheckin = saved[SETTING_AUTO_CHECKIN] !== '0'
  let preferredId =
    saved[SETTING_PREFERRED] === undefined || saved[SETTING_PREFERRED] === '' ? null : saved[SETTING_PREFERRED]
  let providerRegistered = saved[SETTING_PROVIDER] === '1'
  let proxy: WorkBuddyProxy | null = null
  let providerState: WorkBuddyProxyView['providerState'] = enabled
    ? providerRegistered
      ? 'registered'
      : 'missing'
    : 'disabled'
  let providerMessage: string | null = null
  let modelsCache: readonly WorkBuddyModel[] | null = null
  let syncPromise: Promise<void> | null = null
  let started = false
  let timer: ReturnType<typeof setInterval> | null = null
  const sessions = new Map<string, Promise<WorkBuddySession>>()
  const logins = new Map<string, LoginAttempt>()

  const changed = (): void => {
    emitChanged()
  }

  interface Strikes {
    n: number
    until: number
  }
  const rateLimitStrikes = new Map<string, Strikes>()
  const unknownStrikes = new Map<string, Strikes>()
  const probeAt = new Map<string, number>()
  const sticks = new Map<string, { accountId: string; at: number }>()

  const strikeRestMs = (
    strikes: Map<string, Strikes>,
    accountId: string,
    at: number,
    base: number,
    max: number,
  ): number => {
    const prev = strikes.get(accountId)
    const fresh = prev === undefined || at - prev.until > REST_FORGET_MS
    const n = fresh ? 0 : prev.n
    const ms = Math.min(max, base * 2 ** n)
    strikes.set(accountId, { n: n + 1, until: at + ms })
    return ms
  }

  const rateLimitRestMs = (accountId: string, at: number): number =>
    strikeRestMs(rateLimitStrikes, accountId, at, REST_RATE_LIMIT_MS, REST_RATE_LIMIT_MAX_MS)

  const unknownRestMs = (accountId: string, at: number): number =>
    strikeRestMs(unknownStrikes, accountId, at, REST_UNKNOWN_MS, REST_UNKNOWN_MAX_MS)

  const noteAnswered = (accountId: string): void => {
    rateLimitStrikes.delete(accountId)
    unknownStrikes.delete(accountId)
  }

  const tierOf = (used: number): number => {
    if (used >= USED_SPENT_PERCENT) return 2
    return used >= USED_LOW_PERCENT ? 1 : 0
  }

  const shareOf = (window: WorkBuddyUsageWindow): { used: number; lapse: number } => {
    const amount = window.used
    const limit = window.limit
    const sized = amount !== null && limit !== null && limit > 0
    const at = window.runsOutAt === null ? Number.NaN : Date.parse(window.runsOutAt)
    return { used: sized ? amount : 0, lapse: Number.isFinite(at) ? at : Number.POSITIVE_INFINITY }
  }

  const rankOf = (record: AccountRecord): { tier: number; lapse: number; used: number } => {
    const windows = parseUsage(record)?.windows ?? []
    const ranks = windows.map(shareOf)
    const used = Math.max(0, ...ranks.map((rank) => rank.used))
    const lapse = Math.min(Number.POSITIVE_INFINITY, ...ranks.map((rank) => rank.lapse))
    const planned = windows.filter((window) => !window.aside).map(shareOf)
    const plannedUsed = Math.max(0, ...planned.map((rank) => rank.used))
    return { tier: tierOf(plannedUsed), lapse, used }
  }

  const compareRecords = (a: AccountRecord, b: AccountRecord): number => {
    const ra = rankOf(a)
    const rb = rankOf(b)
    if (ra.tier !== rb.tier) return ra.tier - rb.tier
    if (ra.lapse !== rb.lapse) return ra.lapse - rb.lapse
    if (ra.used !== rb.used) return ra.used - rb.used
    const pa = a.id === preferredId ? 0 : 1
    const pb = b.id === preferredId ? 0 : 1
    if (pa !== pb) return pa - pb
    return a.createdAt - b.createdAt
  }

  const orderedRecords = (at: number): readonly AccountRecord[] => {
    const records = repository.list()
    const usable = records.filter((record) => record.restUntil <= at)
    const inactive = records.filter((record) => record.restUntil > at).sort((a, b) => a.restUntil - b.restUntil)
    const active = usable.filter((record) => record.status !== 'expired')
    const expired = usable.filter((record) => record.status === 'expired')
    const ranked = [...active].sort((a, b) => compareRecords(a, b))
    return [...ranked, ...expired, ...inactive]
  }

  async function sessionFor(record: AccountRecord): Promise<WorkBuddySession> {
    const cached = sessions.get(record.id)
    if (cached !== undefined) return await cached
    const created = openSession(credentialsOf(record), {
      async onUpdate(credentials) {
        repository.updateAuth(record.id, authPatchOf(credentials), now())
        repository.setStatus(record.id, 'ok', null, now())
        noteAnswered(record.id)
      },
      onLog(entry) {
        logger.warn(entry.message, { account: record.id, level: entry.level })
      },
    })
    sessions.set(record.id, created)
    created.catch(() => {
      sessions.delete(record.id)
    })
    return await created
  }

  async function deliverable(record: AccountRecord, at: number): Promise<WorkBuddySession | null> {
    if (record.restUntil > at || record.status === 'expired') return null
    try {
      return await sessionFor(record)
    } catch (cause) {
      logger.warn('WorkBuddy 账号通道建立失败', { account: record.id, error: errorMessageOf(cause) })
      return null
    }
  }

  function noteStick(session: string | undefined, accountId: string, at: number): void {
    if (session === undefined) return
    sticks.set(session, { accountId, at })
    if (sticks.size <= STICK_MAX) return
    let oldestKey: string | null = null
    let oldestAt = Number.POSITIVE_INFINITY
    for (const [key, stick] of sticks) {
      if (stick.at >= oldestAt) continue
      oldestKey = key
      oldestAt = stick.at
    }
    if (oldestKey !== null) sticks.delete(oldestKey)
  }

  function stuckRecord(session: string | undefined, at: number): AccountRecord | null {
    if (session === undefined) return null
    const stick = sticks.get(session)
    if (stick === undefined) return null
    if (at - stick.at > STICK_TTL_MS) {
      sticks.delete(session)
      return null
    }
    return repository.get(stick.accountId)
  }

  async function handedAccounts(
    usable: readonly AccountRecord[],
    stuck: AccountRecord | null,
    at: number,
  ): Promise<{ id: string; session: WorkBuddySession }[]> {
    const stuckSession = stuck === null ? null : await deliverable(stuck, at)
    const promoted = stuck !== null && stuckSession !== null
    const rest = promoted ? usable.filter((record) => record.id !== stuck.id) : usable
    const handed: { id: string; session: WorkBuddySession }[] = []
    if (promoted) handed.push({ id: stuck.id, session: stuckSession })
    for (const record of rest) {
      try {
        handed.push({ id: record.id, session: await sessionFor(record) })
      } catch (cause) {
        logger.warn('WorkBuddy 账号通道建立失败', { account: record.id, error: errorMessageOf(cause) })
      }
    }
    return handed
  }

  async function proxyAccounts(session: string | undefined): Promise<WorkBuddyProxyAccounts> {
    const at = now()
    const records = orderedRecords(at).filter((record) => record.status !== 'expired')
    const usable = records.filter((record) => record.restUntil <= at)
    const resting = records.filter((record) => record.restUntil > at)
    const handed = await handedAccounts(usable, stuckRecord(session, at), at)
    if (handed.length > 0) return { accounts: handed }
    if (resting.length === 0) return { accounts: [] }
    const soonest = resting[0] as AccountRecord
    const lastProbe = probeAt.get(soonest.id) ?? 0
    if (at - lastProbe < REST_PROBE_MS) return { accounts: [], restingUntil: soonest.restUntil }
    try {
      const probe = await sessionFor(soonest)
      probeAt.set(soonest.id, at)
      return { accounts: [{ id: soonest.id, session: probe }] }
    } catch (cause) {
      logger.warn('WorkBuddy 账号通道建立失败', { account: soonest.id, error: errorMessageOf(cause) })
      return { accounts: [], restingUntil: soonest.restUntil }
    }
  }

  const chatModels = (): readonly WorkBuddyModel[] => {
    const all = modelsCache ?? []
    const chat = all.filter((model) => model.api === 'chat')
    if (chat.length !== all.length) {
      logger.info('WorkBuddy 有模型只走 Messages，反代挂不上', {
        models: all.filter((model) => model.api !== 'chat').map((model) => model.id),
      })
    }
    return chat
  }

  function catalogueAccount(): WorkBuddyCredentials | null {
    const at = now()
    const ordered = orderedRecords(at)
    const pick = [preferredId, ...ordered.map((record) => record.id)]
    for (const id of pick) {
      const record = id === null ? null : repository.get(id)
      if (record === null || record.status === 'expired') continue
      return credentialsOf(record)
    }
    return null
  }

  async function providerModelsFromRegistry(): Promise<readonly WorkBuddyModel[]> {
    try {
      const rows = await models.models()
      return rows
        .filter((row) => row.provider === PROVIDER_ID)
        .map((row) => ({
          id: row.id,
          name: row.name,
          contextWindow: row.contextWindow,
          reasoning: row.reasoning,
          vision: row.vision,
          api: 'chat',
        }))
    } catch {
      return []
    }
  }

  async function seedCatalogue(): Promise<void> {
    if (modelsCache !== null) return
    const persisted = await providerModelsFromRegistry()
    modelsCache = persisted.length > 0 ? persisted : (await listModelCatalogue()).models
  }

  async function loadCatalogue(): Promise<void> {
    const account = catalogueAccount()
    try {
      const catalogue = await listModelCatalogue(account ?? undefined)
      if (catalogue.live || modelsCache === null) modelsCache = catalogue.models
    } catch (cause) {
      logger.warn('读取 WorkBuddy 模型目录失败', { error: errorMessageOf(cause) })
      if (modelsCache === null) modelsCache = (await listModelCatalogue()).models
    }
  }

  function providerDef(): CustomProviderDef {
    return {
      id: PROVIDER_ID,
      name: PROVIDER_NAME,
      api: 'openai-completions',
      baseUrl: proxy?.baseUrl ?? '',
      sessionHeader: 'x-conversation-id',
      models: chatModels().map((model) => ({
        id: model.id,
        name: model.name,
        contextWindow: model.contextWindow,
        reasoning: model.reasoning,
        vision: model.vision,
      })),
    }
  }

  async function writeProvider(claim: boolean): Promise<void> {
    await models.upsertCustomProvider(providerDef())
    if (claim && !providerRegistered) {
      providerRegistered = true
      repository.setSetting(SETTING_PROVIDER, '1')
    }
  }

  function markRegistered(): void {
    providerState = 'registered'
    providerMessage = null
  }

  function isOwnProvider(provider: { custom: boolean; name: string }): boolean {
    return provider.custom && (providerRegistered || provider.name === PROVIDER_NAME)
  }

  async function ensureProvider(): Promise<void> {
    if (modelsCache === null) await loadCatalogue()
    if (chatModels().length === 0) throw new AppError(workbuddyErrors.proxy_failed, 'WorkBuddy 没有可用模型')
    const existing = (await models.providers()).find((provider) => provider.id === PROVIDER_ID)
    if (existing === undefined || isOwnProvider(existing)) {
      await writeProvider(true)
      markRegistered()
      return
    }
    providerState = 'conflict'
    providerMessage = existing.custom
      ? '模型服务商 workbuddy 已存在；请先在「模型」里移除它，再点重新注册'
      : 'workbuddy 是内置服务商，不能覆盖'
    if (!providerRegistered || !existing.custom) return
    await writeProvider(false).catch((cause: unknown) => {
      logger.warn('WorkBuddy 反代地址没能写回模型目录', { error: errorMessageOf(cause) })
    })
  }

  function noteSignInFailure(accountId: string, failure: AccountFailure): void {
    const at = now()
    if (failure.signIn === 'kept') {
      logger.warn('WorkBuddy 拒绝了这次请求，但账号仍有效', { account: accountId, status: failure.status })
      return
    }
    if (failure.signIn === 'renewed') {
      repository.setStatus(accountId, 'ok', null, at)
      repository.clearRest(accountId, at)
      noteAnswered(accountId)
      return
    }
    repository.setStatus(accountId, 'expired', 'WorkBuddy 拒绝了这次登录，请重新登录', at)
    repository.clearRest(accountId, at)
    sessions.delete(accountId)
    logger.error('WorkBuddy account sign-in expired', {
      event: 'workbuddy.auth.lost',
      account: accountId,
      status: failure.status,
    })
  }

  function restMsOf(accountId: string, failure: AccountFailure): number | null {
    const at = now()
    const named = failure.resetAt === undefined ? null : Math.max(MINUTE_MS, failure.resetAt - at)
    const atLeast = (base: number): number => (named === null ? base : Math.max(base, named))
    if (failure.kind === 'sign_in') return null
    if (failure.kind === 'restricted') return atLeast(REST_RESTRICTED_MS)
    if (failure.kind === 'exhausted') return atLeast(REST_EXHAUSTED_MS)
    if (failure.kind === 'unknown') return unknownRestMs(accountId, at)
    if (failure.kind === 'model_state' || failure.kind === 'model_offline') return null
    if (named !== null) return named
    return rateLimitRestMs(accountId, at)
  }

  const restReasonOf: Record<AccountFailure['kind'], string> = {
    sign_in: '需要重新登录',
    restricted: 'WorkBuddy 说这个账号存在异常行为，先歇一会儿',
    exhausted: '这个账号的积分用完了，等回血',
    rate_limit: '请求太密，先缓一缓',
    unknown: '上游这次没答上来，先跳过它',
    model_state: '这个模型此刻在模型侧不可用，换一个账号试',
    model_offline: '这个模型已经下线，换一个账号试',
  }

  function noteAccountFailure(accountId: string, failure: AccountFailure): void {
    const record = repository.get(accountId)
    if (record === null) return
    if (failure.kind === 'sign_in') {
      noteSignInFailure(accountId, failure)
    } else {
      const restMs = restMsOf(accountId, failure)
      const at = now()
      if (restMs !== null) {
        const until = Math.max(at + restMs, record.restUntil)
        repository.setRest(accountId, until, restReasonOf[failure.kind] ?? '暂时不要用这个账号', at)
        probeAt.set(accountId, at)
        logger.warn('WorkBuddy 账号进入休息', {
          account: accountId,
          kind: failure.kind,
          status: failure.status,
          restMs: until - at,
        })
      }
    }
    changed()
  }

  async function startServer(): Promise<void> {
    if (proxy !== null) return
    const server = startProxy({
      secret: randomProxySecret(),
      accounts: proxyAccounts,
      models: chatModels,
      onAccountFailure: noteAccountFailure,
      onAccountAnswered: (accountId, session) => {
        const at = now()
        noteAnswered(accountId)
        probeAt.delete(accountId)
        noteStick(session, accountId, at)
        const record = repository.get(accountId)
        if (record !== null && record.restUntil > at) {
          repository.clearRest(accountId, at)
          changed()
        }
      },
      onAccountRenewed: (accountId) => {
        const at = now()
        noteAnswered(accountId)
        repository.clearRest(accountId, at)
        repository.setStatus(accountId, 'ok', null, at)
        changed()
      },
      onModelOffline: (model) => {
        logger.warn('WorkBuddy 模型已下线', { model })
        void loadCatalogue()
          .then(async () => {
            if (proxy !== null) await writeProvider(false)
          })
          .catch((cause) => logger.warn('WorkBuddy 模型目录刷新失败', { error: errorMessageOf(cause) }))
      },
      log: (message, data) => logger.warn(message, data),
    })
    proxy = server
  }

  async function stopServer(removeProvider = true): Promise<void> {
    proxy?.stop()
    proxy = null
    if (!removeProvider || !providerRegistered) return
    try {
      await models.removeCustomProvider(PROVIDER_ID)
      providerRegistered = false
      repository.setSetting(SETTING_PROVIDER, '0')
    } catch (cause) {
      logger.warn('移除 WorkBuddy 模型服务商失败', { error: errorMessageOf(cause) })
    }
  }

  async function syncProxyOnce(): Promise<void> {
    if (!enabled) {
      await stopServer()
      providerState = 'disabled'
      providerMessage = null
      return
    }
    if (repository.list().length === 0) {
      await stopServer()
      providerState = 'missing'
      providerMessage = '先登录一个 WorkBuddy 账号'
      return
    }
    try {
      if (modelsCache === null) await loadCatalogue()
      await startServer()
      await ensureProvider()
    } catch (cause) {
      providerState = 'error'
      providerMessage = errorMessageOf(cause)
      logger.warn('WorkBuddy 反代注册失败', { error: providerMessage })
    }
  }

  function syncProxy(): Promise<void> {
    if (syncPromise !== null) return syncPromise
    const running = syncProxyOnce().finally(() => {
      if (syncPromise === running) syncPromise = null
    })
    syncPromise = running
    return running
  }

  function proxyView(): WorkBuddyProxyView {
    return {
      enabled,
      running: proxy !== null,
      port: proxy?.port ?? null,
      endpoint: proxy === null ? null : `http://127.0.0.1:${String(proxy.port)}/p/••••/v1`,
      providerId: PROVIDER_ID,
      providerState,
      providerMessage,
    }
  }

  function accountView(record: AccountRecord, preferred: string | null): WorkBuddyAccount {
    const usage = parseUsage(record)
    const checkin = record.checkin === null ? null : checkinViewOf(record.checkin)
    const checkedInToday =
      checkin !== null &&
      checkin.day === localDay(now()) &&
      (checkin.outcome === 'claimed' || checkin.outcome === 'done')
    return {
      id: record.id,
      label: record.label,
      uid: record.uid,
      kind: record.authType === 'api' ? 'api_key' : 'browser',
      plan: record.plan === '' ? null : record.plan,
      preferred: preferred === record.id,
      status: record.status,
      statusMessage: record.statusMessage,
      usage,
      usageAt: record.usageAt,
      checkedInToday,
      checkin,
      createdAt: record.createdAt,
      restUntil: record.restUntil,
      restReason: record.restUntil > now() ? record.restReason : null,
    }
  }

  function snapshot(): WorkBuddySnapshot {
    const records = orderedRecords(now())
    const preferred =
      preferredId !== null && records.some((record) => record.id === preferredId && record.status !== 'expired')
        ? preferredId
        : null
    return {
      accounts: records.map((record) => accountView(record, preferred)),
      proxy: proxyView(),
      autoCheckin,
    }
  }

  function rememberPreferred(accountId: string): void {
    if (preferredId !== null && repository.get(preferredId) !== null) return
    preferredId = accountId
    repository.setSetting(SETTING_PREFERRED, accountId)
  }

  function findSameAccount(credentials: WorkBuddyCredentials, label: string): AccountRecord | null {
    if (credentials.uid === '') return null
    const own = credentials.type === 'oauth' && !credentials.uid.startsWith('anonymous_')
    if (own) {
      const mine = credentials.enterpriseId.trim()
      const matches = repository
        .list()
        .filter((record) => record.authType === 'oauth' && record.uid === credentials.uid)
      const exact = matches.find((record) => record.enterpriseId.trim() === mine)
      if (exact !== undefined) return exact
      if (matches.some((record) => record.enterpriseId.trim() !== mine)) return null
    }
    return repository.findByIdentity(credentials.uid, label)
  }

  function upsertAccount(credentials: WorkBuddyCredentials, accountId: string | null): string {
    const at = now()
    const label =
      credentials.accountId !== '' ? credentials.accountId : credentials.uid !== '' ? credentials.uid : 'WorkBuddy'
    const existing =
      accountId === null
        ? credentials.uid === ''
          ? null
          : findSameAccount(credentials, label)
        : repository.get(accountId)
    if (existing !== null) {
      repository.updateAuth(existing.id, authPatchOf(credentials), at)
      repository.updateIdentity(existing.id, label, credentials.uid, existing.plan, at)
      repository.setStatus(existing.id, 'ok', null, at)
      repository.clearRest(existing.id, at)
      noteAnswered(existing.id)
      sessions.delete(existing.id)
      rememberPreferred(existing.id)
      return existing.id
    }
    const id = randomUUID()
    repository.insert({
      id,
      label,
      authType: credentials.type,
      access: credentials.access,
      refresh: credentials.refresh,
      expires: credentials.expires,
      refreshExpiresAt: credentials.refreshExpiresAt,
      uid: credentials.uid,
      domain: credentials.domain,
      tokenType: credentials.tokenType,
      enterpriseId: credentials.enterpriseId,
      apiKey: credentials.type === 'api' ? credentials.key : '',
      plan: '',
      status: 'ok',
      statusMessage: null,
      usageJson: null,
      usageAt: null,
      restUntil: 0,
      restReason: null,
      checkin: null,
      createdAt: at,
      updatedAt: at,
    })
    rememberPreferred(id)
    return id
  }

  function finishLogin(loginId: string, attempt: LoginAttempt, credentials: WorkBuddyCredentials): void {
    if (attempt.cancelled) {
      logins.delete(loginId)
      return
    }
    const accountId = upsertAccount(credentials, attempt.accountId)
    logins.delete(loginId)
    emitLogin({ loginId, state: 'done', accountId, message: null })
    changed()
    void refreshUsage(accountId).catch((cause) => logger.warn('登录后读取积分失败', { error: errorMessageOf(cause) }))
    modelsCache = null
    void syncProxy().catch((cause) => logger.warn('登录后启动 WorkBuddy 反代失败', { error: errorMessageOf(cause) }))
  }

  async function runBrowserCallback(
    loginId: string,
    attempt: LoginAttempt,
    callback: () => Promise<WorkBuddyCredentials>,
  ): Promise<void> {
    try {
      finishLogin(loginId, attempt, await callback())
    } catch (cause) {
      logins.delete(loginId)
      if (attempt.cancelled) return
      emitLogin({ loginId, state: 'failed', accountId: null, message: errorMessageOf(cause) })
      logger.warn('WorkBuddy 浏览器登录失败', { error: errorMessageOf(cause) })
    }
  }

  async function checkinRecord(record: AccountRecord, manual: boolean): Promise<WorkBuddyCheckin> {
    const at = now()
    if (record.authType === 'api') {
      const unclaimed = checkinIneligibleRecord(at)
      repository.updateCheckin(record.id, unclaimed, at)
      changed()
      return checkinViewOf(unclaimed)
    }
    try {
      const session = await sessionFor(record)
      const result: ClientCheckin = await session.checkin()
      const checkin: AccountCheckinRecord = {
        day: localDay(at),
        at,
        outcome: result.outcome,
        message: result.message,
        credit: result.credit,
        streak: result.streak,
        nextTryAt: checkinNextTryAt(result.outcome, at),
      }
      repository.updateCheckin(record.id, checkin, at)
      if (result.outcome === 'claimed' || result.outcome === 'done') {
        repository.setStatus(record.id, 'ok', null, at)
        void refreshUsage(record.id).catch((cause) =>
          logger.warn('签到后刷新积分失败', { error: errorMessageOf(cause) }),
        )
      }
      changed()
      return checkinViewOf(checkin)
    } catch (cause) {
      noteCheckinFailure(record.id, cause, at, manual)
      throw manual ? appErrorOf(cause, { code: workbuddyErrors.checkin_failed, message: 'WorkBuddy 签到失败' }) : cause
    }
  }

  function noteCheckinFailure(accountId: string, cause: unknown, at: number, manual: boolean): void {
    logger.warn(manual ? 'WorkBuddy 签到失败' : '自动签到失败', { account: accountId, error: errorMessageOf(cause) })
    if (manual) return
    repository.updateCheckin(
      accountId,
      {
        day: localDay(at),
        at,
        outcome: 'failed',
        message: errorMessageOf(cause),
        credit: null,
        streak: null,
        nextTryAt: at + CHECKIN_RETRY_MS,
      },
      at,
    )
    changed()
  }

  async function autoCheckinAll(): Promise<void> {
    if (!autoCheckin) return
    const at = now()
    const day = localDay(at)
    for (const record of repository.list()) {
      if (record.authType !== 'oauth' || record.status === 'expired' || !checkinDue(record, day, at)) continue
      try {
        await checkinRecord(record, false)
      } catch {}
    }
  }

  async function refreshAccountUsage(record: AccountRecord): Promise<void> {
    if (record.status === 'expired') return
    try {
      const at = now()
      const usage = await (await sessionFor(record)).usage()
      repository.updateUsage(record.id, usage.plan ?? record.plan, JSON.stringify(usage), at, at)
      if (usageIsExpired(usage)) {
        repository.setStatus(record.id, 'expired', usage.error ?? 'WorkBuddy 登录已过期', at)
        return
      }
      if (usage.error !== null) return
      repository.setStatus(record.id, 'ok', null, at)
      const blocked = usage.windows.some((window) => window.refused)
      if (blocked || record.restUntil <= at) return
      repository.clearRest(record.id, at)
      probeAt.delete(record.id)
    } catch (cause) {
      logger.warn('读取 WorkBuddy 积分失败', { account: record.id, error: errorMessageOf(cause) })
      repository.setStatus(record.id, 'error', errorMessageOf(cause), now())
    }
  }

  async function refreshUsage(accountId: string | null): Promise<WorkBuddySnapshot> {
    const records =
      accountId === null
        ? repository.list()
        : [repository.get(accountId)].filter((record): record is AccountRecord => record !== null)
    if (accountId !== null && records.length === 0) {
      throw new AppError(workbuddyErrors.account_not_found, 'WorkBuddy 账号不存在')
    }
    await Promise.all(records.map(async (record) => await refreshAccountUsage(record)))
    changed()
    return snapshot()
  }

  return {
    async start() {
      if (started) return
      started = true
      if (enabled && repository.list().length > 0) {
        try {
          const fastStarted = Date.now()
          await seedCatalogue()
          const afterList = Date.now()
          await startServer()
          const afterServer = Date.now()
          await ensureProvider()
          logger.info('WorkBuddy fast start', {
            event: 'workbuddy.start.fast',
            listMs: afterList - fastStarted,
            serverMs: afterServer - afterList,
            providerMs: Date.now() - afterServer,
            accounts: repository.list().length,
          })
        } catch (cause) {
          logger.warn('WorkBuddy 反代快速启动失败', { error: errorMessageOf(cause) })
          await syncProxy().catch((cause) => logger.warn('WorkBuddy 反代启动失败', { error: errorMessageOf(cause) }))
        }
        void loadCatalogue()
          .then(() => syncProxy())
          .catch((cause) => logger.warn('WorkBuddy 在线目录刷新失败', { error: errorMessageOf(cause) }))
      } else {
        await syncProxy().catch((cause) => logger.warn('WorkBuddy 反代启动失败', { error: errorMessageOf(cause) }))
      }
      void autoCheckinAll().catch((cause) => logger.warn('WorkBuddy 自动签到失败', { error: errorMessageOf(cause) }))
      timer = setInterval(() => {
        void autoCheckinAll().catch((cause) => logger.warn('WorkBuddy 定时签到失败', { error: errorMessageOf(cause) }))
      }, CHECKIN_INTERVAL_MS)
    },
    dispose() {
      if (timer !== null) clearInterval(timer)
      timer = null
      logins.clear()
      sessions.clear()
      rateLimitStrikes.clear()
      unknownStrikes.clear()
      sticks.clear()
      void stopServer(false).catch((cause) => logger.warn('关闭 WorkBuddy 反代失败', { error: errorMessageOf(cause) }))
    },
    snapshot,
    async startBrowserLogin(accountId) {
      if (accountId !== null && repository.get(accountId) === null) {
        throw new AppError(workbuddyErrors.account_not_found, 'WorkBuddy 账号不存在')
      }
      const signIn = await startBrowserSignIn().catch((cause: unknown) => {
        throw appErrorOf(cause, { code: workbuddyErrors.login_failed, message: 'WorkBuddy 登录失败，请重试' })
      })
      const loginId = randomUUID()
      const attempt: LoginAttempt = { accountId, controller: new AbortController(), cancelled: false }
      logins.set(loginId, attempt)
      emitLogin({ loginId, state: 'waiting', accountId, message: signIn.instructions })
      void runBrowserCallback(loginId, attempt, () => signIn.callback(attempt.controller.signal))
      return { loginId, url: signIn.url, instructions: signIn.instructions }
    },
    cancelLogin(loginId) {
      const attempt = logins.get(loginId)
      if (attempt === undefined) return
      attempt.cancelled = true
      attempt.controller.abort()
      emitLogin({ loginId, state: 'failed', accountId: null, message: '登录已取消' })
      logins.delete(loginId)
    },
    async removeAccount(accountId) {
      if (repository.get(accountId) === null) {
        throw new AppError(workbuddyErrors.account_not_found, 'WorkBuddy 账号不存在')
      }
      repository.remove(accountId)
      sessions.delete(accountId)
      modelsCache = null
      if (preferredId === accountId) {
        preferredId = repository.list()[0]?.id ?? null
        if (preferredId === null) repository.setSetting(SETTING_PREFERRED, '')
        else repository.setSetting(SETTING_PREFERRED, preferredId)
      }
      changed()
      await syncProxy()
    },
    setPreferred(accountId) {
      if (repository.get(accountId) === null) {
        throw new AppError(workbuddyErrors.account_not_found, 'WorkBuddy 账号不存在')
      }
      preferredId = accountId
      repository.setSetting(SETTING_PREFERRED, accountId)
      changed()
    },
    refreshUsage,
    async checkin(accountId) {
      const record = repository.get(accountId)
      if (record === null) throw new AppError(workbuddyErrors.account_not_found, 'WorkBuddy 账号不存在')
      return await checkinRecord(record, true)
    },
    async setEnabled(next) {
      enabled = next
      repository.setSetting(SETTING_ENABLED, next ? '1' : '0')
      await syncProxy()
      changed()
      return snapshot()
    },
    async setAutoCheckin(next) {
      autoCheckin = next
      repository.setSetting(SETTING_AUTO_CHECKIN, next ? '1' : '0')
      if (next) void autoCheckinAll().catch((cause) => logger.warn('自动签到失败', { error: errorMessageOf(cause) }))
      changed()
      return snapshot()
    },
    async repairProvider() {
      await stopServer()
      providerState = 'missing'
      providerMessage = null
      modelsCache = null
      await syncProxy()
      changed()
      return snapshot()
    },
  }
}
