import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { lookup } from '@oh-my-pi/pi-coding-agent/config/registry'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import type { Logger } from '@poietica/foundation'
import type { OmpModel } from '../../omp-context'
import { OmpModelsPort } from '../models'
import { CustomProvidersFile, modelsFilePath } from '../models-file'
import { ompRolesOf } from '../omp-ports'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'poietica-models-'))
  made.push(dir)
  return dir
}

const MODELS: readonly OmpModel[] = [
  {
    provider: 'anthropic',
    id: 'claude-opus-4-5',
    name: 'Opus',
    reasoning: true,
    contextWindow: 200000,
    input: ['text', 'image'],
  },
  { provider: 'openai', id: 'gpt-5', name: 'GPT-5', reasoning: true, contextWindow: 400000, input: ['text'] },
]

interface Harness {
  readonly port: OmpModelsPort
  readonly settings: Settings
  readonly credentials: Ledger
  readonly authorized: Set<string>
  readonly logged: string[]
  readonly reloads: number[]
  readonly refreshed: string[]
  readonly runtime: Map<string, string>
}

class Ledger {
  #rows: { id: number; provider: string; type: 'api_key' | 'oauth'; email: string | null; key: string | null }[] = []
  #next = 1
  add(provider: string, type: 'api_key' | 'oauth', email: string | null = null, key: string | null = null): void {
    this.#rows.push({ id: this.#next++, provider, type, email, key })
  }
  has(provider: string, type?: 'api_key' | 'oauth'): boolean {
    return this.#rows.some((row) => row.provider === provider && (type === undefined || row.type === type))
  }
  email(provider: string): string | null {
    return this.#rows.find((row) => row.provider === provider && row.type === 'oauth')?.email ?? null
  }
  list(provider?: string): { id: number; provider: string; credential: { type: string; key?: string } }[] {
    return this.#rows
      .filter((row) => provider === undefined || row.provider === provider)
      .map((row) => ({
        id: row.id,
        provider: row.provider,
        credential: row.key === null ? { type: row.type } : { type: row.type, key: row.key },
      }))
  }
  remove(provider: string, id: number): boolean {
    const before = this.#rows.length
    this.#rows = this.#rows.filter((row) => !(row.provider === provider && row.id === id))
    return this.#rows.length !== before
  }
  drop(provider: string, type: 'api_key' | 'oauth'): void {
    this.#rows = this.#rows.filter((row) => !(row.provider === provider && row.type === type))
  }
}

function makePort(models: readonly OmpModel[] = MODELS): Harness {
  const dir = tempDir()
  const settings = Settings.isolated()
  const credentials = new Ledger()
  credentials.add('anthropic', 'api_key', null, 'sk-legacy-anthropic')
  credentials.add('anthropic', 'oauth', 'pro@example.com')
  const runtime = new Map<string, string>()
  const authorized = new Set<string>(['anthropic'])
  const logged: string[] = []
  const logger: Logger = {
    debug: () => undefined,
    info: (message, data) => logged.push(`${message} ${JSON.stringify(data ?? null)}`),
    warn: (message, data) => logged.push(`${message} ${JSON.stringify(data ?? null)}`),
    error: () => undefined,
    enabled: () => true,
    child: () => logger,
  }
  const reloads: number[] = []
  const refreshed: string[] = []
  const port = new OmpModelsPort({
    registry: {
      all: () => models,
      available: () => models,
      find: (provider, id) => models.find((model) => model.provider === provider && model.id === id),
      hasConfiguredAuth: (model) => authorized.has(model.provider),
      hydrateCredentialScopedModelCaches: () => Promise.resolve(),
      refreshInBackground: () => undefined,
      refreshProvider: (provider) => {
        refreshed.push(provider)
        return Promise.resolve()
      },
    },
    oauth: {
      providers: () => [
        { id: 'anthropic', name: 'Claude Pro/Max', available: true, kind: 'account' },
        {
          id: 'openai-codex-device',
          name: 'ChatGPT（设备码）',
          available: true,
          storeCredentialsAs: 'openai-codex',
          kind: 'account',
        },
        { id: 'openrouter', name: 'OpenRouter', available: true, kind: 'browser-key' },
        { id: 'deepseek', name: 'DeepSeek', available: true, kind: 'manual-key' },
      ],
      authenticated: (provider) => credentials.has(provider, 'oauth'),
      account: (provider) => credentials.email(provider),
      logout: async (provider) => {
        credentials.drop(provider, 'oauth')
      },
      login: async (providerId, ctrl) => {
        ctrl.onAuth({
          url: `https://auth.example/${providerId}`,
          launchUrl: 'http://127.0.0.1:1455/go',
          instructions: 'Enter code: ABCD-1234',
        })
        ctrl.onProgress('Waiting for browser authentication...')
        ctrl.onProgress('Some brand-new omp phrase')
        const code = await ctrl.onPrompt({
          message: 'Paste the authorization code (or full redirect URL):',
          secret: true,
        })
        credentials.add(
          providerId === 'openai-codex-device' ? 'openai-codex' : providerId,
          'oauth',
          `${code}@example.com`,
        )
        return { type: 'oauth', email: `${code}@example.com` }
      },
    },
    roles: ompRolesOf(settings, { getAvailable: () => models }),
    credentials: {
      has: (provider) => credentials.has(provider),
      list: (provider) => credentials.list(provider),
      removeById: (provider, id) => Promise.resolve(credentials.remove(provider, id)),
    },
    runtimeKeys: {
      set: (provider, key) => {
        runtime.set(provider, key)
        authorized.add(provider)
      },
      remove: (provider) => {
        runtime.delete(provider)
      },
    },
    root: settings,
    customProviders: new CustomProvidersFile({
      file: modelsFilePath(dir),
      logger,
      reload: () => {
        reloads.push(reloads.length)
      },
    }),
    logger,
    reload: () => {
      reloads.push(reloads.length)
      return Promise.resolve()
    },
  })
  return { port, settings, credentials, authorized, logged, reloads, refreshed, runtime }
}

describe('ModelsPort', () => {
  test('login 把网址、设备码与要填的格子交给宿主，凭据记在 storeCredentialsAs 名下', async () => {
    const harness = makePort()
    const seen: string[] = []
    const identity = await harness.port.login('openai-codex-device', {
      onAuth: (info) => seen.push(`auth ${info.url} ${info.launchUrl} code=${info.code} ${info.instructions}`),
      onProgress: (message) => seen.push(`progress ${message}`),
      onPrompt: async (prompt) => {
        seen.push(`prompt ${prompt.message} secret=${prompt.secret}`)
        return 'me'
      },
      signal: new AbortController().signal,
    })
    expect(seen).toEqual([
      'auth https://auth.example/openai-codex-device http://127.0.0.1:1455/go code=ABCD-1234 null',
      'progress 等待在浏览器中完成授权…',
      'prompt 粘贴授权码或完整的回调地址 secret=true',
    ])
    expect(identity).toEqual({ kind: 'oauth', email: 'me@example.com', orgName: null })
    expect(harness.refreshed).toEqual(['openai-codex'])
    expect(harness.credentials.has('openai-codex', 'oauth')).toBe(true)
  })

  test('logout 只删 OAuth 那一行，API Key 留着；不在 omp 名单里的登录报 invalid_params', async () => {
    const harness = makePort()
    await harness.port.logout('anthropic')
    expect(harness.credentials.has('anthropic', 'oauth')).toBe(false)
    expect(harness.credentials.has('anthropic', 'api_key')).toBe(true)
    expect(harness.refreshed).toEqual(['anthropic'])
    await expect(
      harness.port.login('nope', {
        onAuth: () => undefined,
        onProgress: () => undefined,
        onPrompt: async () => '',
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'kernel.invalid_params' })
  })

  test('providers 的 configured 跟 omp 的鉴权判据，不由凭据表说了算', async () => {
    const harness = makePort()
    expect((await harness.port.providers()).map((p) => [p.id, p.configured])).toEqual([
      ['anthropic', true],
      ['openai', false],
    ])
    harness.authorized.add('openai')
    expect((await harness.port.providers()).map((p) => [p.id, p.configured])).toEqual([
      ['anthropic', true],
      ['openai', true],
    ])
    expect(harness.credentials.has('openai')).toBe(false)
  })

  test('setApiKey 只进内存：不写凭据表，日志里没有 key', async () => {
    const harness = makePort()
    await harness.port.setApiKey('openai', 'sk-secret-value')
    expect(harness.runtime.get('openai')).toBe('sk-secret-value')
    expect(harness.credentials.has('openai')).toBe(false)
    expect(harness.logged.join('\n')).not.toContain('sk-secret-value')
  })

  test('loadApiKeys 之后旧行被删、账号登录留着；clearApiKey 只删 API Key 那一行', async () => {
    const harness = makePort()
    expect(await harness.port.storedApiKeys()).toEqual([{ provider: 'anthropic', key: 'sk-legacy-anthropic' }])
    await harness.port.loadApiKeys([
      { provider: 'anthropic', key: 'sk-legacy-anthropic' },
      { provider: 'openai', key: 'sk-openai' },
    ])
    expect(harness.runtime.get('anthropic')).toBe('sk-legacy-anthropic')
    expect(harness.credentials.has('anthropic', 'api_key')).toBe(false)
    expect(harness.credentials.has('anthropic', 'oauth')).toBe(true)
    expect(await harness.port.storedApiKeys()).toEqual([])
    await harness.port.clearApiKey('anthropic')
    expect(harness.runtime.has('anthropic')).toBe(false)
    expect(harness.credentials.has('anthropic', 'oauth')).toBe(true)
  })

  test('setModelEnabled：空表时先把可用清单写进白名单，再摘掉这一条', async () => {
    const harness = makePort()
    await harness.port.setModelEnabled({ provider: 'openai', id: 'gpt-5' }, false)
    expect(readEnabled(harness.settings)).toEqual(['anthropic/claude-opus-4-5'])
    await harness.port.setModelEnabled({ provider: 'openai', id: 'gpt-5' }, true)
    expect(readEnabled(harness.settings)).toEqual(['anthropic/claude-opus-4-5', 'openai/gpt-5'])
  })

  test('默认选择器带 :档位 后缀时 id 不被污染；setDefaultModel 保留后缀、null 去掉、非法档位拒绝', async () => {
    const harness = makePort()
    setSetting(harness.settings, 'modelRoles', { default: 'anthropic/claude-opus-4-5:max' })
    expect(await harness.port.defaultSelection()).toEqual({
      model: { provider: 'anthropic', id: 'claude-opus-4-5' },
      thinking: 'max',
    })
    await harness.port.setDefaultModel({ provider: 'openai', id: 'gpt-5' })
    expect(readRole(harness.settings)).toBe('openai/gpt-5:max')
    await harness.port.setDefaultModel({ provider: 'openai', id: 'gpt-5' }, null)
    expect(readRole(harness.settings)).toBe('openai/gpt-5')
    await expect(harness.port.setDefaultModel({ provider: 'openai', id: 'gpt-5' }, 'turbo')).rejects.toThrow()
    setSetting(harness.settings, 'modelRoles', {})
    expect(await harness.port.defaultSelection()).toEqual({ model: null, thinking: null })
  })

  test('magpie 默认选择器不带思考后缀时，默认档位来自 defaultThinkingLevel', async () => {
    const harness = makePort([
      ...MODELS,
      {
        provider: 'magpie',
        id: 'auto/deepseek-v4.1-flash',
        name: 'DeepSeek',
        reasoning: true,
        contextWindow: 1000000,
        input: ['text'],
        thinking: { efforts: ['low', 'high', 'max'] },
      },
    ])
    const ref = { provider: 'magpie', id: 'auto/deepseek-v4.1-flash' }
    setSetting(harness.settings, 'modelRoles', { default: 'magpie/auto/deepseek-v4.1-flash' })
    setSetting(harness.settings, 'defaultThinkingLevel', 'max')
    expect(await harness.port.defaultSelection()).toEqual({ model: ref, thinking: 'max' })
    await harness.port.setDefaultModel(ref, 'low')
    expect(readRole(harness.settings)).toBe('magpie/auto/deepseek-v4.1-flash')
    expect((harness.settings.getGlobalSettings() as Record<string, unknown>).defaultThinkingLevel).toBe('low')
    expect(await harness.port.defaultSelection()).toEqual({ model: ref, thinking: 'low' })
    await harness.port.setDefaultModel(ref, 'auto')
    expect(readRole(harness.settings)).toBe('magpie/auto/deepseek-v4.1-flash')
    expect((harness.settings.getGlobalSettings() as Record<string, unknown>).defaultThinkingLevel).toBe('auto')
    expect((await harness.port.defaultSelection()).thinking).toBeNull()
    await harness.port.setDefaultModel(ref)
    expect((harness.settings.getGlobalSettings() as Record<string, unknown>).defaultThinkingLevel).toBe('auto')
    await expect(harness.port.setDefaultModel({ provider: 'openai', id: 'gpt-5' }, 'auto')).rejects.toThrow()
  })

  test('upsertCustomProvider 写进 models.yml、让 registry 重读，并把 provider 认成自定义', async () => {
    const harness = makePort()
    await harness.port.upsertCustomProvider({
      id: 'openai',
      name: 'Mine',
      api: 'openai-completions',
      baseUrl: 'https://mine.test/v1',
      models: [{ id: 'm1', name: 'M1', contextWindow: null, reasoning: false, vision: false }],
    })
    const withMine = await harness.port.providers()
    expect(withMine.find((provider) => provider.id === 'openai')).toMatchObject({ custom: true })
    expect(harness.reloads.length).toBeGreaterThan(0)
    await harness.port.removeCustomProvider('openai')
    const after = await harness.port.providers()
    expect(after.find((provider) => provider.id === 'openai')).toMatchObject({ custom: false })
  })
})

function setSetting(settings: Settings, path: string, value: unknown): void {
  settingHandle(path).set(settings, value as never)
}

function settingHandle(path: string): { set(scope: Settings, value: never): void } {
  const handle = lookup(path)
  if (handle === undefined) throw new Error(`没有这个设置：${path}`)
  return handle as unknown as { set(scope: Settings, value: never): void }
}

function readEnabled(settings: Settings): readonly string[] {
  const value = settings.getGlobalSettings().enabledModels
  return Array.isArray(value) ? (value as string[]) : []
}

function readRole(settings: Settings): unknown {
  const value = settings.getGlobalSettings().modelRoles
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>).default : undefined
}
