import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import { AgentStorage } from '@oh-my-pi/pi-coding-agent/session/agent-storage'
import { noopLogger } from '@poietica/foundation'
import { dataLayout } from '@poietica/runtime-layout'
import type { OmpModelRegistry } from '../../omp-context'
import { hashMediaRef } from '../../projector/media'
import { ompPorts } from '../omp-ports'

/*
 * 组合根这一层的两条硬要求（都在真机上翻过车）：
 * 1. `reload` 回调必须调**真实存在**的方法 —— omp 的 ModelRegistry 没有 `reload()`，旧代码
 *    `registry.reload?.()` 静默落到 undefined，写完 models.yml 目录不更新（omp 知识 #18）；
 * 2. `providers()` 的 configured 要跟 omp 自己的鉴权判据同源（见 models.ts 的端口注释）。
 */

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempLayout() {
  const root = mkdtempSync(path.join(tmpdir(), 'poietica-omp-ports-'))
  made.push(root)
  return dataLayout(root)
}

/** 一个只记「谁被调过」的 registry 替身：端口要调的方法必须是真实存在的那几个（omp 知识 #18）。 */
function registryOf(): { registry: OmpModelRegistry; calls: string[] } {
  const calls: string[] = []
  const registry: OmpModelRegistry = {
    getAll: () => [],
    getAvailable: () => [],
    find: () => undefined,
    hasConfiguredAuth: () => false,
    hydrateCredentialScopedModelCaches: async () => {
      calls.push('hydrateCredentials')
    },
    refreshIfStale: async () => {
      calls.push('refreshIfStale')
      return true
    },
    refresh: async (strategy) => {
      calls.push(`refresh:${strategy ?? 'default'}`)
    },
    refreshInBackground: () => {
      calls.push('refreshInBackground')
    },
    refreshProvider: async (providerId) => {
      calls.push(`refreshProvider:${providerId}`)
    },
  }
  return { registry, calls }
}

async function portsOf(): Promise<{
  models: Awaited<ReturnType<typeof ompPorts>>['models']
  calls: string[]
}> {
  const { registry, calls } = registryOf()
  const ports = await ompPorts({
    layout: tempLayout(),
    logger: noopLogger,
    root: Settings.isolated(),
    registry,
    authStorage: {
      keys: { setRuntime: () => undefined, removeRuntime: () => undefined },
      credentials: {
        list: () => [],
        has: () => false,
        set: async () => undefined,
        remove: async () => undefined,
      },
    },
    mcpManagers: () => [],
    mediaRef: hashMediaRef,
  })
  return { models: ports.models, calls }
}

describe('ompPorts 的 reload 回调', () => {
  test('写完自定义服务商后离线重读目录，不等在线发现', async () => {
    const { models, calls } = await portsOf()
    await models.upsertCustomProvider({
      id: 'mine',
      name: 'Mine',
      api: 'openai-completions',
      baseUrl: 'https://mine.test/v1',
      models: [{ id: 'm1', name: 'M1', contextWindow: null, reasoning: false, vision: false }],
    })
    expect(calls).toContain('refresh:offline')
    expect(calls).not.toContain('refreshIfStale')
  })

  test('写掉 key 之后也重读（凭据换了目录要跟着重算）', async () => {
    const { models, calls } = await portsOf()
    await models.setApiKey('anthropic', 'sk-test')
    expect(calls).toEqual(['hydrateCredentials', 'refreshInBackground', 'refresh:offline'])
  })
})

async function waitFor(ready: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!ready()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for external reload')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('ompPorts 的外部文件监视', () => {
  test('magpie 等外部写入 config.yml 与 models.yml 后重读并通知订阅者', async () => {
    const layout = tempLayout()
    const agentDir = layout.ompAgentDir
    mkdirSync(agentDir, { recursive: true })
    const modelsFile = path.join(agentDir, 'models.yml')
    const configFile = path.join(agentDir, 'config.yml')
    writeFileSync(modelsFile, 'providers: {}\n')
    writeFileSync(configFile, 'modelRoles:\n  default: own/model\n')
    const root = await Settings.loadIsolated({ agentDir, cwd: layout.root })
    const { registry, calls } = registryOf()
    const ports = await ompPorts({
      layout,
      logger: noopLogger,
      root,
      registry,
      authStorage: {
        keys: { setRuntime: () => undefined, removeRuntime: () => undefined },
        credentials: {
          list: () => [],
          has: () => false,
          set: async () => undefined,
          remove: async () => undefined,
        },
      },
      mcpManagers: () => [],
      mediaRef: hashMediaRef,
      watchAgentFiles: true,
      watchIntervalMs: 15,
    })
    const events: string[] = []
    ports.models.onDidChange(() => {
      events.push('change')
    })
    ports.models.onDidChangeDefaults(() => {
      events.push('defaults')
    })
    try {
      expect(root.getModelRole('default')).toBe('own/model')

      writeFileSync(configFile, 'modelRoles:\n  default: magpie/demo/pro\n')
      await waitFor(() => root.getModelRole('default') === 'magpie/demo/pro')
      await waitFor(() => events.includes('defaults'))

      events.length = 0
      writeFileSync(modelsFile, 'providers:\n  magpie:\n    baseUrl: http://127.0.0.1:3425/v1\n')
      await waitFor(() => calls.includes('refresh:offline'))
      await waitFor(() => events.includes('change'))
    } finally {
      ports.dispose()
      AgentStorage.close()
    }
  })
})
