import { describe, expect, test } from 'bun:test'
import type { ModelsPort } from '@poietica/runtime-protocol'
import { openDatabase } from '@poietica/storage-sqlite'
import { createTestLogger } from '@poietica/test-kit'
import type {
  WorkBuddyCheckin,
  WorkBuddyProxyOptions,
  WorkBuddySession,
  WorkBuddyUsage,
} from '@poietica/workbuddy-client'
import { migrations } from '../migrations'
import { type AccountRecord, createWorkBuddyRepository } from '../repository'
import { createWorkBuddyService } from '../service'

const NOW = Date.UTC(2026, 10, 1, 4, 0, 0)

function usageOf(overrides: Partial<WorkBuddyUsage> = {}): WorkBuddyUsage {
  return { plan: 'Free plan', windows: [], signIn: 'kept', error: null, ...overrides }
}

const SESSION: WorkBuddySession = {
  fetch: async () => new Response('{}'),
  usage: async () => usageOf(),
  checkin: async () => ({ outcome: 'claimed', credit: 5, streak: 2, message: null }),
  validate: async () => undefined,
}

interface Harness {
  readonly repository: ReturnType<typeof createWorkBuddyRepository>
  readonly service: ReturnType<typeof createWorkBuddyService>
  readonly logins: Map<string, unknown>
  readonly proxyOptions: () => WorkBuddyProxyOptions | null
  readonly now: () => number
  readonly setNow: (value: number) => void
  readonly close: () => void
  readonly providers: {
    id: string
    name: string
    baseUrl: string
    custom?: boolean
    models?: readonly { id: string; contextWindow: number | null }[]
  }[]
  readonly setProviders: (value: { id: string; name: string; custom: boolean }[]) => void
}

interface SeedOptions {
  readonly clock?: () => number
  readonly providers?: { id: string; name: string; custom: boolean }[]
  readonly registryModels?: readonly {
    readonly provider: string
    readonly id: string
    readonly name: string
    readonly enabled: boolean
    readonly contextWindow: number | null
    readonly reasoning: boolean
    readonly vision: boolean
  }[]
  readonly settings?: Record<string, string>
}

function seed(
  record: Partial<AccountRecord> = {},
  session: Partial<WorkBuddySession> = {},
  options: SeedOptions = {},
): Harness {
  const db = openDatabase(':memory:')
  const moduleDb = db.forModule('workbuddy')
  for (const migration of migrations) moduleDb.exec(migration.sql)
  const repository = createWorkBuddyRepository(moduleDb)
  repository.insert({
    id: 'a1',
    label: '稻黄草',
    authType: 'oauth',
    access: 'access',
    refresh: 'refresh',
    expires: NOW + 60_000,
    refreshExpiresAt: NOW + 120_000,
    uid: 'u1',
    domain: 'cn',
    tokenType: 'Bearer',
    enterpriseId: '',
    apiKey: '',
    plan: 'Free plan',
    status: 'ok',
    statusMessage: null,
    usageJson: JSON.stringify({
      plan: 'Free plan',
      windows: [
        {
          name: 'Credits',
          used: 7.5,
          amount: 12,
          limit: 160,
          balance: null,
          unit: 'credits',
          display: '12 / 160',
          resetsAt: '2026-11-03T00:00:00.000Z',
          runsOutAt: null,
          span: null,
          models: null,
          refused: false,
          aside: false,
          runsOut: null,
          notModels: null,
        },
      ],
      signIn: 'kept',
      error: null,
    }),
    usageAt: NOW,
    restUntil: 0,
    restReason: null,
    checkin: { day: '2026-11-01', at: NOW, outcome: 'claimed', message: null, credit: 5, streak: 2, nextTryAt: 0 },
    createdAt: NOW,
    updatedAt: NOW,
    ...record,
  })
  const written: Harness['providers'][number][] = []
  let catalog = options.providers ?? []
  const models = {
    models: async () => options.registryModels ?? [],
    providers: async () => catalog,
    upsertCustomProvider: async (def: Harness['providers'][number]) => {
      written.push(def)
    },
    removeCustomProvider: async () => undefined,
  } as unknown as ModelsPort
  for (const [key, value] of Object.entries(options.settings ?? {})) repository.setSetting(key, value)
  let clock = options.clock?.() ?? NOW
  let proxyOptions: WorkBuddyProxyOptions | null = null
  const service = createWorkBuddyService({
    repository,
    models,
    logger: createTestLogger(),
    now: () => clock,
    emitChanged: () => undefined,
    emitLogin: () => undefined,
    startProxy: (given) => {
      proxyOptions = given
      return { port: 1234, baseUrl: 'http://127.0.0.1:1234/p/secret/v1', stop: () => undefined }
    },
    openSession: async () => ({ ...SESSION, ...session }),
  })
  return {
    repository,
    service,
    logins: new Map(),
    proxyOptions: () => proxyOptions,
    now: () => clock,
    setNow: (value) => {
      clock = value
    },
    close: () => db.close(),
    providers: written,
    setProviders: (value) => {
      catalog = value
    },
  }
}

function stubConfig(data: unknown | null) {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (new URL(url).pathname === '/v3/config') {
      if (data === null) return Response.json({ code: 500, msg: 'boom' }, { status: 500 })
      return Response.json({ code: 0, data })
    }
    return Response.json({ code: 0, data: null })
  }) as unknown as typeof fetch
  return {
    restore: () => {
      globalThis.fetch = real
    },
  }
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

async function started(h: Harness): Promise<WorkBuddyProxyOptions> {
  await h.service.setEnabled(true)
  const options = h.proxyOptions()
  if (options === null) throw new Error('反代没有启动')
  return options
}

describe('WorkBuddy Core 服务', () => {
  test('快照把积分、套餐、首选与签到放在账号视图上', () => {
    const { close, service } = seed()
    service.setPreferred('a1')
    const snapshot = service.snapshot()
    expect(snapshot.accounts[0]).toMatchObject({
      label: '稻黄草',
      plan: 'Free plan',
      preferred: true,
      checkedInToday: true,
      kind: 'browser',
    })
    expect(snapshot.accounts[0]?.usage?.windows[0]?.display).toBe('12 / 160')
    expect(snapshot.accounts[0]?.checkin?.credit).toBe(5)
    close()
  })

  test('升级前存下的 usage_json 缺 aside/runsOut/notModels，仍能读出积分', () => {
    const legacy = JSON.stringify({
      plan: 'Free plan',
      windows: [
        {
          name: 'Credits',
          used: 7.5,
          amount: 12,
          limit: 160,
          balance: null,
          unit: 'credits',
          display: '12 / 160',
          resetsAt: null,
          runsOutAt: null,
          span: null,
          models: null,
          refused: false,
        },
      ],
      signIn: null,
      error: null,
    })
    const { close, repository, service } = seed({ usageJson: legacy })
    expect(repository.get('a1')?.usageJson).toBe(legacy)
    const window = service.snapshot().accounts[0]?.usage?.windows[0]
    expect(window?.display).toBe('12 / 160')
    expect(window).toMatchObject({ aside: false, runsOut: null, notModels: null })
    close()
  })

  test('移除首选后自动换下一个账号；没有账号时反代退回 missing', async () => {
    const { close, repository, service } = seed()
    repository.setSetting('preferred_account_id', 'a1')
    await service.removeAccount('a1')
    expect(service.snapshot().accounts).toEqual([])
    expect(service.snapshot().proxy.providerState).toBe('missing')
    close()
  })

  test('API Key 账号的签到是 ineligible，不调用上游', async () => {
    const { close, service } = seed({
      id: 'key',
      authType: 'api',
      access: 'ck_12345678',
      refresh: '',
      uid: 'anonymous_12345678',
      apiKey: 'ck_12345678',
      checkin: null,
    })
    const result = await service.checkin('key')
    expect(result).toMatchObject({ outcome: 'ineligible', message: 'API Key 账号不参与签到' })
    expect(service.snapshot().accounts[0]?.checkedInToday).toBe(false)
    close()
  })
})

describe('WorkBuddy 反代与模型目录', () => {
  test('重启后按 provider_registered 认领自己写的那份（omp 把服务商名字报成 id）', async () => {
    const h = seed(
      {},
      {},
      {
        providers: [{ id: 'workbuddy', name: 'workbuddy', custom: true }],
        settings: { provider_registered: '1' },
      },
    )
    const enabled = await h.service.setEnabled(true)
    expect(enabled.proxy.providerState).toBe('registered')
    expect(enabled.proxy.providerMessage).toBeNull()
    expect(h.providers.at(-1)).toMatchObject({
      id: 'workbuddy',
      baseUrl: 'http://127.0.0.1:1234/p/secret/v1',
    })
    h.close()
  })

  test('不是自己注册的条目在冲突时不改写', async () => {
    const h = seed({}, {}, { providers: [{ id: 'workbuddy', name: '别人的', custom: true }] })
    const enabled = await h.service.setEnabled(true)
    expect(enabled.proxy.providerState).toBe('conflict')
    expect(h.providers).toEqual([])
    h.close()
  })

  test('没有登记时仍收养旧版按显示名留下的条目', async () => {
    const h = seed({}, {}, { providers: [{ id: 'workbuddy', name: 'WorkBuddy', custom: true }] })
    const enabled = await h.service.setEnabled(true)
    expect(enabled.proxy.providerState).toBe('registered')
    expect(h.providers.at(-1)).toMatchObject({ baseUrl: 'http://127.0.0.1:1234/p/secret/v1' })
    expect(h.repository.settings().provider_registered).toBe('1')
    h.close()
  })

  test('内置服务商占着同一个 id 时报冲突，不往 models.yml 写影子条目', async () => {
    const h = seed({}, {}, { providers: [{ id: 'workbuddy', name: 'workbuddy', custom: false }] })
    const enabled = await h.service.setEnabled(true)
    expect(enabled.proxy.providerState).toBe('conflict')
    expect(enabled.proxy.providerMessage).toBe('workbuddy 是内置服务商，不能覆盖')
    expect(h.providers).toEqual([])
    h.close()
  })

  test('模型目录跟着账号走：上游有的模型写进 models.yml，静态表里没有的也在', async () => {
    const stub = stubConfig({
      agents: [{ name: 'cli', models: ['deepseek-v4.1-flash', 'glm-6-preview'] }],
      models: [
        { id: 'deepseek-v4.1-flash', name: 'Deepseek-V4.1-Flash', maxInputTokens: 1000000 },
        { id: 'glm-6-preview', name: 'GLM-6 Preview', maxInputTokens: 800000 },
      ],
    })
    try {
      const h = seed()
      const enabled = await h.service.setEnabled(true)
      const ids = h.providers.at(-1)?.models?.map((model) => model.id)
      expect(ids).toEqual(['deepseek-v4.1-flash', 'glm-6-preview'])
      expect(h.providers.at(-1)?.models?.find((model) => model.id === 'glm-6-preview')?.contextWindow).toBe(800000)
      expect(enabled.proxy.providerState).toBe('registered')
      h.close()
    } finally {
      stub.restore()
    }
  })

  test('启动先用已落盘的服务商模型清单，在线目录失败也不退回静态默认表', async () => {
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      Response.json({ code: 500, msg: 'boom' }, { status: 500 })) as unknown as typeof fetch
    const h = seed(
      {},
      {},
      {
        providers: [{ id: 'workbuddy', name: 'workbuddy', custom: true }],
        settings: { provider_registered: '1' },
        registryModels: [
          {
            provider: 'workbuddy',
            id: 'fast-model',
            name: '快速',
            enabled: true,
            contextWindow: 300000,
            reasoning: true,
            vision: true,
          },
          {
            provider: 'workbuddy',
            id: 'balanced-model',
            name: '均衡',
            enabled: true,
            contextWindow: 300000,
            reasoning: true,
            vision: true,
          },
        ],
      },
    )
    try {
      await h.service.start()
      await settle()
      expect(h.providers.at(-1)?.models?.map((model) => model.id)).toEqual(['fast-model', 'balanced-model'])
      expect(h.repository.settings().provider_registered).toBe('1')
    } finally {
      globalThis.fetch = realFetch
      h.close()
    }
  })

  test('上游读不到时退回静态表，反代照样注册', async () => {
    const stub = stubConfig(null)
    try {
      const h = seed()
      const enabled = await h.service.setEnabled(true)
      expect(h.providers.at(-1)?.models?.map((model) => model.id)).toContain('deepseek-v4.1-flash')
      expect(enabled.proxy.providerState).toBe('registered')
      h.close()
    } finally {
      stub.restore()
    }
  })
})

describe('WorkBuddy 账号休息状态机', () => {
  test('受限的账号歇 2 小时；都歇着时报「最早回来的时刻」而不是伪造的未登录', async () => {
    const h = seed()
    const options = await started(h)
    options.onAccountFailure?.('a1', { kind: 'restricted', status: 403, signIn: null })
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 2 * 60 * 60 * 1000)

    const resting = await options.accounts()
    expect(resting.accounts).toEqual([])
    expect(resting.restingUntil).toBe(NOW + 2 * 60 * 60 * 1000)

    h.setNow(NOW + 2 * 60 * 60 * 1000 + 1)
    expect((await options.accounts()).accounts.map((account) => account.id)).toEqual(['a1'])
    h.close()
  })

  test('都歇着时每分钟放最快回来的那个去探一次路', async () => {
    const h = seed()
    const options = await started(h)
    options.onAccountFailure?.('a1', { kind: 'restricted', status: 403, signIn: null })
    expect((await options.accounts()).accounts).toEqual([])

    h.setNow(NOW + 61_000)
    const probed = await options.accounts()
    expect(probed.accounts.map((account) => account.id)).toEqual(['a1'])
    expect(probed.restingUntil).toBeUndefined()

    h.setNow(NOW + 90_000)
    expect((await options.accounts()).accounts).toEqual([])
    h.close()
  })

  test('模型侧状态（400 11133）不休息：换号试一次就够，谁都别歇', async () => {
    const h = seed()
    const options = await started(h)
    options.onAccountFailure?.('a1', {
      kind: 'model_state',
      status: 400,
      signIn: 'kept',
      resetAt: NOW + 30 * 60 * 1000,
      model: 'deepseek-v4.1-flash',
    })
    expect(h.repository.get('a1')?.restUntil).toBe(0)
    expect((await options.accounts()).accounts.map((account) => account.id)).toEqual(['a1'])
    h.close()
  })

  test('限流 1 分钟起、连续命中翻倍，封顶 30 分钟；成功一次就清零', async () => {
    const h = seed()
    const options = await started(h)
    const failure = { kind: 'rate_limit', status: 429, signIn: null } as const
    options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 60_000)
    options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 2 * 60_000)
    options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 4 * 60_000)

    options.onAccountAnswered?.('a1')
    expect(h.repository.get('a1')?.restUntil).toBe(0)
    options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 60_000)

    for (let i = 0; i < 8; i++) options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 30 * 60_000)

    options.onAccountRenewed?.('a1')
    expect(h.repository.get('a1')?.restUntil).toBe(0)
    options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 60_000)
    h.close()
  })

  test('隔了 30 分钟才再被限流，算新的一轮，从 1 分钟重新起', async () => {
    const h = seed()
    const options = await started(h)
    const failure = { kind: 'rate_limit', status: 429, signIn: null } as const
    options.onAccountFailure?.('a1', failure)
    h.setNow(NOW + 60_000 + 31 * 60_000)
    options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 60_000 + 31 * 60_000 + 60_000)
    h.close()
  })

  test('上游没归类的失败也换号歇一会儿，并按自己的阶梯翻倍', async () => {
    const h = seed()
    const options = await started(h)
    const failure = { kind: 'unknown', status: 502, signIn: null } as const
    options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 60_000)
    options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 2 * 60_000)
    for (let i = 0; i < 10; i++) options.onAccountFailure?.('a1', failure)
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 10 * 60_000)
    h.close()
  })

  test('上游给了恢复时刻就按它休息，不再按固定时长瞎猜', async () => {
    const h = seed()
    const options = await started(h)
    options.onAccountFailure?.('a1', {
      kind: 'rate_limit',
      status: 429,
      signIn: null,
      resetAt: NOW + 42 * 60_000,
    })
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 42 * 60_000)
    h.close()
  })

  test('短的失败不会把更长的休息缩短', async () => {
    const h = seed()
    const options = await started(h)
    options.onAccountFailure?.('a1', { kind: 'restricted', status: 403, signIn: null })
    const restricted = h.repository.get('a1')?.restUntil ?? 0
    options.onAccountFailure?.('a1', { kind: 'rate_limit', status: 429, signIn: null })
    expect(h.repository.get('a1')?.restUntil).toBe(restricted)
    h.close()
  })

  test('额度用尽的账号歇 30 分钟', async () => {
    const h = seed()
    const options = await started(h)
    options.onAccountFailure?.('a1', { kind: 'exhausted', status: 400, signIn: null })
    expect(h.repository.get('a1')?.restUntil).toBe(NOW + 30 * 60_000)
    h.close()
  })

  test('kept 的 401 不把账号标成失效', async () => {
    const h = seed()
    const options = await started(h)
    options.onAccountFailure?.('a1', { kind: 'sign_in', status: 401, signIn: 'kept' })
    expect(h.repository.get('a1')?.status).toBe('ok')
    expect(h.repository.get('a1')?.restUntil).toBe(0)
    h.close()
  })

  test('expired 的 401 标失效；上游没说语义时按 expired 处理', async () => {
    const explicit = seed()
    const first = await started(explicit)
    first.onAccountFailure?.('a1', { kind: 'sign_in', status: 401, signIn: 'expired' })
    expect(explicit.repository.get('a1')?.status).toBe('expired')
    explicit.close()

    const silent = seed()
    const second = await started(silent)
    second.onAccountFailure?.('a1', { kind: 'sign_in', status: 401, signIn: null })
    expect(silent.repository.get('a1')?.status).toBe('expired')
    silent.close()
  })

  test('全部账号都在休息时给最早回来的时刻，不是空手而归', async () => {
    const h = seed()
    h.repository.insert({
      ...(h.repository.get('a1') as AccountRecord),
      id: 'a2',
      uid: 'u2',
      label: '第二个',
      createdAt: NOW + 1,
    })
    const options = await started(h)
    options.onAccountFailure?.('a1', { kind: 'restricted', status: 403, signIn: null })
    options.onAccountFailure?.('a2', { kind: 'exhausted', status: 400, signIn: null })
    const handed = await options.accounts()
    expect(handed.accounts).toEqual([])
    expect(handed.restingUntil).toBe(NOW + 30 * 60_000)
    h.close()
  })
})

function usageJsonOfSpend(creditsUsed: number, extraUsed: number, runsOutAt: string): string {
  const window = (name: string, used: number, limit: number, aside: boolean) => ({
    name,
    used,
    amount: used,
    limit,
    balance: null,
    unit: 'credits',
    display: `${used} / ${limit}`,
    resetsAt: null,
    runsOutAt,
    span: null,
    models: null,
    refused: false,
    aside,
    runsOut: null,
    notModels: null,
  })
  return JSON.stringify({
    plan: 'Free plan',
    windows: [window('Credits', creditsUsed, 500, false), window('Extra credits', extraUsed, 5000, true)],
    signIn: 'kept',
    error: null,
  })
}

function usageJsonOf(runsOutAt: string): string {
  return JSON.stringify({
    plan: 'Free plan',
    windows: [
      {
        name: 'Credits',
        used: 7.5,
        amount: 12,
        limit: 160,
        balance: null,
        unit: 'credits',
        display: '12 / 160',
        resetsAt: '2026-11-03T00:00:00.000Z',
        runsOutAt,
        span: null,
        models: null,
        refused: false,
        aside: false,
        runsOut: null,
        notModels: null,
      },
    ],
    signIn: 'kept',
    error: null,
  })
}

function seedTwo(runsOutAtA1: string, runsOutAtA2: string): Harness {
  const h = seed({ usageJson: usageJsonOf(runsOutAtA1) })
  h.repository.insert({
    ...(h.repository.get('a1') as AccountRecord),
    id: 'a2',
    uid: 'u2',
    label: '第二个',
    usageJson: usageJsonOf(runsOutAtA2),
    createdAt: NOW + 1,
  })
  return h
}

describe('WorkBuddy 会话黏号', () => {
  test('同一会话的第二个请求仍先问上次答出来的号', async () => {
    const h = seedTwo('2026-11-05T00:00:00.000Z', '2026-11-10T00:00:00.000Z')
    const options = await started(h)
    expect((await options.accounts('conv-1')).accounts.map((account) => account.id)).toEqual(['a1', 'a2'])

    options.onAccountAnswered?.('a1', 'conv-1')
    h.repository.updateUsage('a1', 'Free plan', usageJsonOf('2026-11-20T00:00:00.000Z'), NOW, NOW)
    expect((await options.accounts('conv-1')).accounts.map((account) => account.id)).toEqual(['a1', 'a2'])
    expect((await options.accounts('conv-2')).accounts.map((account) => account.id)).toEqual(['a2', 'a1'])
    h.close()
  })

  test('超过黏号保鲜期就不再黏，回到按排序选', async () => {
    const h = seedTwo('2026-11-05T00:00:00.000Z', '2026-11-10T00:00:00.000Z')
    const options = await started(h)
    options.onAccountAnswered?.('a1', 'conv-1')
    h.repository.updateUsage('a1', 'Free plan', usageJsonOf('2026-11-20T00:00:00.000Z'), NOW, NOW)

    h.setNow(NOW + 5 * 60_000)
    expect((await options.accounts('conv-1')).accounts.map((account) => account.id)).toEqual(['a1', 'a2'])
    h.setNow(NOW + 5 * 60_000 + 1)
    expect((await options.accounts('conv-1')).accounts.map((account) => account.id)).toEqual(['a2', 'a1'])
    h.close()
  })

  test('黏住的号在休息或失效时不再黏', async () => {
    const resting = seedTwo('2026-11-05T00:00:00.000Z', '2026-11-10T00:00:00.000Z')
    const restOptions = await started(resting)
    restOptions.onAccountAnswered?.('a1', 'conv-1')
    resting.repository.updateUsage('a1', 'Free plan', usageJsonOf('2026-11-20T00:00:00.000Z'), NOW, NOW)
    restOptions.onAccountFailure?.('a1', { kind: 'rate_limit', status: 429, signIn: null })
    expect((await restOptions.accounts('conv-1')).accounts.map((account) => account.id)).toEqual(['a2'])
    resting.close()

    const expired = seedTwo('2026-11-05T00:00:00.000Z', '2026-11-10T00:00:00.000Z')
    const expiredOptions = await started(expired)
    expiredOptions.onAccountAnswered?.('a1', 'conv-1')
    expired.repository.updateUsage('a1', 'Free plan', usageJsonOf('2026-11-20T00:00:00.000Z'), NOW, NOW)
    expired.repository.setStatus('a1', 'expired', 'WorkBuddy 拒绝了这次登录，请重新登录', NOW)
    expect((await expiredOptions.accounts('conv-1')).accounts.map((account) => account.id)).toEqual(['a2'])
    expired.close()
  })
})

describe('WorkBuddy 选号读 aside 积分的真实消耗', () => {
  function seedSpend(a1Extra: number, a2Extra: number): Harness {
    const at = '2026-11-05T00:00:00.000Z'
    const h = seed({ usageJson: usageJsonOfSpend(0, a1Extra, at) })
    h.repository.insert({
      ...(h.repository.get('a1') as AccountRecord),
      id: 'a2',
      uid: 'u2',
      label: '第二个',
      usageJson: usageJsonOfSpend(0, a2Extra, at),
      createdAt: NOW + 1,
    })
    return h
  }

  test('aside 窗口用得更满的号排到后面', async () => {
    const h = seedSpend(4500, 100)
    const options = await started(h)
    expect((await options.accounts(undefined)).accounts.map((account) => account.id)).toEqual(['a2', 'a1'])
    h.close()
  })

  test('aside 窗口不参与 90% / 98% 的分档', async () => {
    const h = seedSpend(4950, 5000)
    const options = await started(h)
    expect((await options.accounts(undefined)).accounts.map((account) => account.id)).toEqual(['a1', 'a2'])
    h.close()
  })
})

describe('WorkBuddy 签到退避', () => {
  test('签到失败会写下一次重试时刻，30 分钟内不再自动去问', async () => {
    const timeline: number[] = []
    const h = seed(
      { checkin: null },
      {
        checkin: async () => {
          timeline.push(h.now())
          throw new Error('上游没应答')
        },
      },
    )
    await h.service.setAutoCheckin(true)
    await settle()
    expect(timeline).toHaveLength(1)
    const record = h.repository.get('a1')?.checkin
    expect(record).toMatchObject({ outcome: 'failed', nextTryAt: NOW + 30 * 60 * 1000 })

    h.setNow(NOW + 29 * 60 * 1000)
    await h.service.setAutoCheckin(true)
    await settle()
    expect(timeline).toHaveLength(1)

    h.setNow(NOW + 30 * 60 * 1000)
    await h.service.setAutoCheckin(true)
    await settle()
    expect(timeline).toHaveLength(2)
    h.close()
  })

  test('当天签成了就不再自动问；换一天才再问', async () => {
    const timeline: number[] = []
    const h = seed(
      { checkin: null },
      {
        checkin: async () => {
          timeline.push(h.now())
          return { outcome: 'claimed', credit: 5, streak: 2, message: null } satisfies WorkBuddyCheckin
        },
      },
    )
    await h.service.setAutoCheckin(true)
    await settle()
    expect(timeline).toHaveLength(1)
    h.setNow(NOW + 8 * 60 * 60 * 1000)
    await h.service.setAutoCheckin(true)
    await settle()
    await h.service.setAutoCheckin(true)
    await settle()
    expect(timeline).toHaveLength(1)
    h.setNow(NOW + 24 * 60 * 60 * 1000)
    await h.service.setAutoCheckin(true)
    await settle()
    expect(timeline).toHaveLength(2)
    h.close()
  })

  test('12 点前的 ineligible 排 30 分钟后重试，12 点后的不排', async () => {
    const early = seed(
      { checkin: null },
      {
        checkin: async () => ({ outcome: 'ineligible', credit: null, streak: null, message: '不参与' }),
      },
    )
    early.setNow(Date.UTC(2026, 10, 1, 3, 59, 0))
    await early.service.setAutoCheckin(true)
    await settle()
    expect(early.repository.get('a1')?.checkin?.nextTryAt).toBe(Date.UTC(2026, 10, 1, 3, 59, 0) + 30 * 60 * 1000)
    early.close()

    const late = seed(
      { checkin: null },
      {
        checkin: async () => ({ outcome: 'inactive', credit: null, streak: null, message: '活动结束' }),
      },
    )
    await late.service.setAutoCheckin(true)
    await settle()
    expect(late.repository.get('a1')?.checkin?.nextTryAt).toBe(0)
    late.close()
  })

  test('启动不等上游模型目录：慢目录期间反代与服务商先立起来', async () => {
    const realFetch = globalThis.fetch
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (new URL(url).pathname === '/v3/config') {
        await gate
        return Response.json({
          code: 0,
          data: {
            agents: [{ name: 'cli', models: ['slow-live-model'] }],
            models: [{ id: 'slow-live-model', name: 'Slow Live Model', maxInputTokens: 123456 }],
          },
        })
      }
      return Response.json({ code: 0, data: null })
    }) as unknown as typeof fetch
    const h = seed(
      {},
      {},
      {
        providers: [{ id: 'workbuddy', name: 'workbuddy', custom: true }],
        settings: { provider_registered: '1' },
      },
    )
    try {
      const before = performance.now()
      await h.service.start()
      expect(performance.now() - before).toBeLessThan(500)
      expect(h.service.snapshot().proxy.providerState).toBe('registered')
      expect(h.providers.length).toBeGreaterThan(0)

      release()
      const deadline = Date.now() + 1000
      while (Date.now() < deadline) {
        if (h.providers.some((provider) => provider.models?.some((model) => model.id === 'slow-live-model'))) break
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      expect(h.providers.at(-1)?.models?.some((model) => model.id === 'slow-live-model')).toBe(true)
    } finally {
      release()
      globalThis.fetch = realFetch
      h.close()
    }
  })
})

describe('WorkBuddy 签到日期口径', () => {
  test('localDay 固定按 UTC+8 换日，与本机时区无关', async () => {
    const h = seed({ checkin: null })
    h.setNow(Date.UTC(2026, 10, 1, 23, 0, 0))
    await h.service.checkin('a1')
    expect(h.repository.get('a1')?.checkin?.day).toBe('2026-11-02')

    h.setNow(Date.UTC(2026, 10, 2, 15, 0, 0))
    await h.service.checkin('a1')
    expect(h.repository.get('a1')?.checkin?.day).toBe('2026-11-02')

    h.setNow(Date.UTC(2026, 10, 2, 16, 30, 0))
    await h.service.checkin('a1')
    expect(h.repository.get('a1')?.checkin?.day).toBe('2026-11-03')
    h.close()
  })
})

describe('WorkBuddy 账号身份归并（0.2.56）', () => {
  function loginReply(pathname: string, who: Record<string, unknown>): Response {
    if (pathname === '/v2/plugin/auth/state') {
      return Response.json({ code: 0, data: { state: 'st', authUrl: 'https://copilot.tencent.com/login' } })
    }
    if (pathname === '/v2/plugin/auth/token') {
      return Response.json({
        code: 0,
        data: { accessToken: 'access-new', refreshToken: 'refresh-new', expiresIn: 3600 },
      })
    }
    if (pathname === '/v2/plugin/login/account') return Response.json({ code: 0, data: who })
    return Response.json({ code: 0, data: {} })
  }

  function loginStub(who: Record<string, unknown>): () => void {
    const real = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      return loginReply(url.pathname, who)
    }) as typeof fetch
    return () => {
      globalThis.fetch = real
    }
  }

  async function waitLabel(h: ReturnType<typeof seed>, label: string): Promise<void> {
    const deadline = Date.now() + 1000
    while (Date.now() < deadline) {
      if (h.repository.list().some((record) => record.label === label)) return
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }

  test('同一 uid 与企业下昵称改了也归到原账号，不新增一行', async () => {
    const h = seed()
    const restore = loginStub({ uid: 'u1', nickname: '新昵称' })
    try {
      await h.service.startBrowserLogin(null)
      await waitLabel(h, '新昵称')
      expect(h.repository.list()).toHaveLength(1)
      expect(h.repository.get('a1')?.label).toBe('新昵称')
    } finally {
      restore()
      h.close()
    }
  })

  test('同一 uid 但企业不同：分开成另一个账号', async () => {
    const h = seed()
    const restore = loginStub({ uid: 'u1', nickname: '新昵称', enterpriseId: 'ent-1', enterpriseName: 'East' })
    try {
      await h.service.startBrowserLogin(null)
      await waitLabel(h, '新昵称 · East')
      expect(h.repository.list()).toHaveLength(2)
      expect(h.repository.get('a1')?.label).toBe('稻黄草')
    } finally {
      restore()
      h.close()
    }
  })
})
