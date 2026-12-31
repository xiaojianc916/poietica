import { describe, expect, test } from 'bun:test'
import { AppError } from '@poietica/foundation'
import { createTestLogger, type TestLogRecord } from '@poietica/testing/core'
import { createFakeEngine } from '@poietica/testing/runtime'
import type { ModelInfo, ProviderInfo } from '../../../contract/models'
import { type ApiKeyVault, restoreApiKeys } from '../api-keys'
import { createModelsService } from '../service'

function memoryVault(o: { failPut?: boolean } = {}): ApiKeyVault & { readonly data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    all: async () => Object.fromEntries(data),
    put: async (provider, key) => {
      if (o.failPut === true) throw new AppError('secrets.unavailable', '系统的凭据加密不可用，密钥没有保存')
      data.set(provider, key)
    },
    delete: async (provider) => {
      data.delete(provider)
    },
  }
}

function make(providers: ProviderInfo[] = [], models: ModelInfo[] = [], vault = memoryVault()) {
  const engine = createFakeEngine()
  const logger = createTestLogger()
  const records: TestLogRecord[] = logger.records
  let changed = 0
  const service = createModelsService({
    models: {
      ...engine.models,
      async providers() {
        return providers
      },
      async models() {
        return models
      },
    },
    vault,
    logger,
    emitChanged: () => {
      changed += 1
    },
  })
  return { service, records, changed: () => changed, engine, vault }
}

const PROVIDERS: ProviderInfo[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    configured: false,
    custom: false,
    authKind: 'api_key',
    docsUrl: null,
    api: null,
    baseUrl: null,
  },
  {
    id: 'mine',
    name: 'Mine',
    configured: true,
    custom: true,
    authKind: 'api_key',
    docsUrl: null,
    api: 'openai-completions',
    baseUrl: 'https://mine.test/v1',
  },
]

describe('models 服务（14 页 §6.5）', () => {
  test('模型角色：清单与候选来自引擎；设了能读回，传 null 删掉；引擎不认的角色被拒', async () => {
    const { service, changed } = make(PROVIDERS)
    const tiny = async () => (await service.roles()).find((r) => r.role === 'tiny')
    expect((await tiny())?.selector).toBeNull()

    await service.setRole('tiny', 'anthropic/claude-haiku')
    expect((await tiny())?.selector).toBe('anthropic/claude-haiku')

    await service.setRole('tiny', null)
    expect((await tiny())?.selector).toBeNull()
    expect(changed()).toBeGreaterThanOrEqual(2)
    await expect(service.setRole('title', 'anthropic/claude-haiku')).rejects.toThrow()
  })

  test('setApiKey 之后测试 logger 收到的全部字段中都不含 sk-ant——…', async () => {
    const { service, records } = make(PROVIDERS)
    await service.setApiKey('anthropic', 'sk-ant-xxxxxxxx')
    const dump = JSON.stringify(records)
    expect(dump).not.toContain('sk-ant')
    expect(dump).toContain('anthropic')
  })

  test('setApiKey 先落凭据库再交给引擎内存；clearApiKey 两边都撤（ADR-008）', async () => {
    const { service, engine, vault } = make(PROVIDERS)
    await service.setApiKey('anthropic', 'sk-ant-xxxxxxxx')
    expect(vault.data.get('anthropic')).toBe('sk-ant-xxxxxxxx')
    expect(engine.apiKeys.get('anthropic')).toBe('sk-ant-xxxxxxxx')
    await service.clearApiKey('anthropic')
    expect(vault.data.has('anthropic')).toBe(false)
    expect(engine.apiKeys.has('anthropic')).toBe(false)
  })

  test('凭据库写不进去（系统加密不可用）：setApiKey 失败，引擎里也没有这把钥匙', async () => {
    const { service, engine } = make(PROVIDERS, [], memoryVault({ failPut: true }))
    await expect(service.setApiKey('anthropic', 'sk-ant-xxxxxxxx')).rejects.toMatchObject({
      code: 'secrets.unavailable',
    })
    expect(engine.apiKeys.has('anthropic')).toBe(false)
  })

  test('removeCustomProvider(内置) → models.builtin_provider_readonly', async () => {
    const { service } = make(PROVIDERS)
    const err = await service.removeCustomProvider('anthropic').catch((e: unknown) => e)
    expect((err as AppError).code).toBe('models.builtin_provider_readonly')
  })

  test('启动：引擎磁盘上的旧钥匙搬进凭据库，再把凭据库全部交给引擎内存；搬不进的留在原处', async () => {
    const engine = createFakeEngine({ storedApiKeys: [{ provider: 'openai', key: 'sk-legacy' }] })
    const vault = memoryVault()
    vault.data.set('anthropic', 'sk-ant-vault')
    const logger = createTestLogger()
    const adopted = await restoreApiKeys({ vault, models: engine.models, logger })
    expect(adopted).toEqual({ moved: ['openai'], remaining: [], delivered: ['anthropic', 'openai'] })
    expect(vault.data.get('openai')).toBe('sk-legacy')
    expect(engine.apiKeys.get('openai')).toBe('sk-legacy')
    expect(engine.apiKeys.get('anthropic')).toBe('sk-ant-vault')
    expect(await engine.models.storedApiKeys()).toEqual([])
    expect(JSON.stringify(logger.records)).not.toContain('sk-')

    const stuck = createFakeEngine({ storedApiKeys: [{ provider: 'openai', key: 'sk-legacy' }] })
    const blocked = await restoreApiKeys({ vault: memoryVault({ failPut: true }), models: stuck.models, logger })
    expect(blocked.remaining).toEqual(['openai'])
    expect(blocked.moved).toEqual([])
    expect(await stuck.models.storedApiKeys()).toEqual([{ provider: 'openai', key: 'sk-legacy' }])
  })
})
