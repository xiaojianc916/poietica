import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { type TurnSettled, turnSettled } from '@poietica/conversation/services'
import { defineCoreModule } from '@poietica/core-kernel'
import { defineServiceToken } from '@poietica/core-kernel/services'
import { createCoreHarness } from '@poietica/core-kernel/testing'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import type { TypedRpcClient } from '@poietica/rpc'
import { createFakeEngine } from '@poietica/testing/runtime'
import { workspacesModule } from '@poietica/workspace/core'
import { extensionsContract } from '../../contract'
import extensions from '../index'

interface TurnEvents {
  emitTurnSettled(payload: TurnSettled): void
}

const TurnEventsToken = defineServiceToken<TurnEvents>('conversation', 'TurnEvents')

const conversationStub = defineCoreModule({
  id: 'conversation',
  setup(ctx) {
    ctx.services.provide(TurnEventsToken, {
      emitTurnSettled: (payload) => ctx.events.emit(turnSettled, payload),
    })
  },
})

type SkillRow = {
  id: string
  name: string
  description: string
  source: 'builtin' | 'user' | 'project'
  enabled: boolean
  path: string
}

const USER_SKILL: SkillRow = {
  id: '/skills/mine',
  name: 'mine',
  description: '',
  source: 'user',
  enabled: true,
  path: 'D:/skills/mine',
}

const BUILTIN_SKILL: SkillRow = {
  id: 'builtin-1',
  name: '内置技能',
  description: '',
  source: 'builtin',
  enabled: true,
  path: 'D:/app/skills/builtin-1',
}

async function writeHostPluginSource(
  root: string,
  name: string,
  input: { readonly version: string; readonly activateBody: string },
): Promise<string> {
  const dir = path.join(root, name)
  await mkdir(path.join(dir, 'dist'), { recursive: true })
  await writeFile(
    path.join(dir, 'poietica.plugin.json'),
    JSON.stringify({
      id: 'com.acme.host-demo',
      name: 'Host Demo',
      version: input.version,
      apiVersion: 1,
      entry: 'dist/index.mjs',
      contributes: {
        tools: [
          {
            name: 'sync_project',
            description: '同步当前工作区',
            inputSchema: {
              type: 'object',
              properties: { text: { type: 'string' } },
              required: ['text'],
              additionalProperties: false,
            },
            classification: 'read',
          },
        ],
      },
    }),
  )
  await writeFile(
    path.join(dir, 'dist', 'index.mjs'),
    [
      "import { appendFile } from 'node:fs/promises'",
      '',
      'export default {',
      '  async activate(ctx) {',
      "    await appendFile(ctx.dataDir + '/activations.log', 'activate\\n')",
      `    ${input.activateBody}`,
      '  },',
      '}',
      '',
    ].join('\n'),
  )
  return dir
}

async function waitForHostPlugin(
  api: TypedRpcClient<typeof extensionsContract>,
  pluginId: string,
  status: 'active' | 'disabled',
): Promise<{ id: string; status: string; error: string | null }> {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const plugin = (await api.call('hostPlugins.list', {})).plugins.find((row) => row.id === pluginId)
    if (plugin?.status === status) return plugin
    if (plugin?.status === 'failed') throw new Error(`Host 插件启动失败：${plugin.error ?? ''}`)
    await Bun.sleep(20)
  }
  throw new Error('等待 Host 插件状态超时')
}

describe('extensions core', () => {
  test('装一个没有 SKILL.md 的 zip → extensions.invalid_skill_package（不是 kernel.invalid_params）', async () => {
    const base = createFakeEngine()
    const engine = {
      ...base,
      skills: {
        ...base.skills,
        installFromZip: async () => {
          throw new AppError(SystemErrorCode.invalidParams, '压缩包里没有 SKILL.md')
        },
      },
    }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: engine as never,
    })
    const api = h.client(extensionsContract)
    const err = await api.call('skills.install', { source: { kind: 'zip', path: 'D:/x.zip' } }).catch((e: unknown) => e)
    expect((err as AppError).code).toBe('extensions.invalid_skill_package')
    await h.dispose()
  })

  test('卸载没装过的插件 → extensions.plugin_not_found（不是 kernel.not_found）', async () => {
    const base = createFakeEngine()
    const engine = {
      ...base,
      plugins: {
        ...base.plugins,
        uninstall: async () => {
          throw new AppError(SystemErrorCode.notFound, '没有这个插件：x@y')
        },
      },
    }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: engine as never,
    })
    const api = h.client(extensionsContract)
    const err = await api.call('plugins.uninstall', { pluginId: 'x@y' }).catch((e: unknown) => e)
    expect((err as AppError).code).toBe('extensions.plugin_not_found')
    await h.dispose()
  })

  test('删除用户技能：先调 shell.trashItem，再让引擎 forget', async () => {
    const trashed: string[] = []
    const forgotten: string[] = []
    const base = createFakeEngine()
    const engine = {
      ...base,
      skills: {
        ...base.skills,
        list: async () => [USER_SKILL],
        forget: async (id: string) => {
          forgotten.push(id)
        },
      },
    }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: engine as never,
      hostHandlers: {
        'shell.trashItem': (params: unknown) => {
          trashed.push((params as { path: string }).path)
          return {}
        },
      },
    })
    const api = h.client(extensionsContract)
    await api.call('skills.remove', { skillId: USER_SKILL.id })

    expect(trashed).toEqual([USER_SKILL.path])
    expect(forgotten).toEqual([USER_SKILL.id])
    await h.dispose()
  })

  test('删除内置技能被拒（extensions.skill_not_removable），且不碰回收站', async () => {
    const trashed: string[] = []
    const base = createFakeEngine()
    const engine = { ...base, skills: { ...base.skills, list: async () => [BUILTIN_SKILL] } }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: engine as never,
      hostHandlers: {
        'shell.trashItem': (params: unknown) => {
          trashed.push((params as { path: string }).path)
          return {}
        },
      },
    })
    const api = h.client(extensionsContract)
    const err = await api.call('skills.remove', { skillId: BUILTIN_SKILL.id }).catch((e: unknown) => e)

    expect((err as AppError).code).toBe('extensions.skill_not_removable')
    expect(trashed).toEqual([])
    await h.dispose()
  })

  test('shell.trashItem 失败时不 forget', async () => {
    const forgotten: string[] = []
    const base = createFakeEngine()
    const engine = {
      ...base,
      skills: {
        ...base.skills,
        list: async () => [USER_SKILL],
        forget: async (id: string) => {
          forgotten.push(id)
        },
      },
    }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: engine as never,
      hostHandlers: {
        'shell.trashItem': () => {
          throw new Error('platform.trash_failed')
        },
      },
    })
    const api = h.client(extensionsContract)
    await api.call('skills.remove', { skillId: USER_SKILL.id }).catch(() => undefined)

    expect(forgotten).toEqual([])
    await h.dispose()
  })

  test('mcp.catalog 把引擎的目录结果原样交回，空关键词是空数组', async () => {
    const entry = {
      id: 'x/one',
      name: 'x-one',
      title: 'One',
      description: '说明',
      homepage: null,
      sourceType: 'package' as const,
      useCount: 3,
      verified: false,
      inputs: [],
      warnings: [],
      config: { type: 'stdio', command: 'npx' },
    }
    const base = createFakeEngine({ mcpCatalog: [entry] })
    const h = await createCoreHarness({ modules: [workspacesModule, conversationStub, extensions], engine: base })
    const api = h.client(extensionsContract)

    expect((await api.call('mcp.catalog', { query: '   ' })).entries).toEqual([])

    const found = await api.call('mcp.catalog', { query: 'One' })
    expect(found.entries).toEqual([entry])

    await h.dispose()
  })

  test('plugins.list 原样交回引擎的插件清单', async () => {
    const plugin = {
      id: 'acme@market',
      name: 'Acme',
      version: '1.0.0',
      description: '示例插件',
      enabled: true,
      source: 'D:/data/omp/plugins/acme',
    }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: createFakeEngine({ plugins: [plugin] }),
    })
    const api = h.client(extensionsContract)

    expect((await api.call('plugins.list', {})).plugins).toEqual([plugin])

    await h.dispose()
  })

  test('启停插件写入引擎并广播 plugins.changed', async () => {
    const plugin = {
      id: 'acme@market',
      name: 'Acme',
      version: '1.0.0',
      description: '',
      enabled: true,
      source: 'D:/data/omp/plugins/acme',
    }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: createFakeEngine({ plugins: [plugin] }),
    })
    const api = h.client(extensionsContract)

    await api.call('plugins.setEnabled', { pluginId: plugin.id, enabled: false })

    expect((await api.call('plugins.list', {})).plugins).toEqual([{ ...plugin, enabled: false }])
    expect(h.notifications(extensionsContract, 'plugins.changed')).toHaveLength(1)

    await h.dispose()
  })

  test('安装插件把引擎写入的清单项交回并广播变化', async () => {
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: createFakeEngine(),
    })
    const api = h.client(extensionsContract)

    const installed = await api.call('plugins.install', { pluginId: 'acme@market' })

    expect(installed.id).toBe('acme@market')
    expect((await api.call('plugins.list', {})).plugins.map((plugin) => plugin.id)).toEqual(['acme@market'])
    expect(h.notifications(extensionsContract, 'plugins.changed')).toHaveLength(1)

    await h.dispose()
  })

  test('市场插件按可安装 id 交回，关键词过滤交给引擎', async () => {
    const entry = { id: 'acme@market', name: 'acme', version: '1.0.0', description: '', installed: false }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: createFakeEngine({ marketplace: [entry] }),
    })
    const api = h.client(extensionsContract)

    expect((await api.call('plugins.marketplace', { query: null })).entries).toEqual([entry])
    expect((await api.call('plugins.marketplace', { query: 'zzz' })).entries).toEqual([])

    await h.dispose()
  })

  test('添加插件市场后出现在市场列表', async () => {
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: createFakeEngine(),
    })
    const api = h.client(extensionsContract)

    await api.call('plugins.addMarketplace', { source: 'D:/market' })

    const marketplaces = (await api.call('plugins.marketplaces', {})).marketplaces
    expect(marketplaces.map((marketplace) => marketplace.name)).toEqual(['D:/market'])

    await h.dispose()
  })

  test('plugins.discover 返回自动发现的 OMP 插件，可直接安装', async () => {
    const entry = {
      id: '@acme/omp-helper',
      name: '@acme/omp-helper',
      version: '1.2.0',
      description: '自动发现',
      installed: false,
    }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: createFakeEngine({ discoveredPlugins: [entry] }),
    })
    const api = h.client(extensionsContract)

    expect((await api.call('plugins.discover', {})).entries).toEqual([entry])
    const installed = await api.call('plugins.install', { pluginId: entry.id })
    expect(installed.id).toBe(entry.id)

    await h.dispose()
  })

  test('刷新不存在的插件市场 → extensions.marketplace_not_found', async () => {
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: createFakeEngine(),
    })
    const api = h.client(extensionsContract)

    const err = await api.call('plugins.refreshMarketplace', { name: 'missing' }).catch((e: unknown) => e)

    expect((err as AppError).code).toBe('extensions.marketplace_not_found')
    await h.dispose()
  })

  test('hostPlugins：安装本地目录后进清单并广播变化，启停写回状态', async () => {
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: createFakeEngine(),
    })
    const api = h.client(extensionsContract)
    const source = path.join(h.dataRoot, 'host-plugin-src')
    await mkdir(path.join(source, 'dist'), { recursive: true })
    await writeFile(
      path.join(source, 'poietica.plugin.json'),
      JSON.stringify({
        id: 'com.acme.sync',
        name: 'Acme Sync',
        version: '1.0.0',
        apiVersion: 1,
        entry: 'dist/index.js',
        contributes: { tools: [{ name: 'sync_project', description: '同步', inputSchema: { type: 'object' } }] },
      }),
    )
    await writeFile(path.join(source, 'dist', 'index.js'), 'export default {}\n')

    const installed = await api.call('hostPlugins.install', { source })

    expect(installed).toMatchObject({ id: 'com.acme.sync', status: 'disabled', enabled: false })
    expect(h.notifications(extensionsContract, 'hostPlugins.changed')).toHaveLength(1)

    await api.call('hostPlugins.setEnabled', { pluginId: 'com.acme.sync', enabled: true })
    const plugin = await waitForHostPlugin(api, 'com.acme.sync', 'active')
    expect(plugin).toMatchObject({ id: 'com.acme.sync', enabled: true, status: 'active' })

    await h.dispose()
  })

  test('hostPlugins：启用后注册动态工具，工具调用经 Broker 路由到 Worker，停用后撤销', async () => {
    const engine = createFakeEngine()
    const h = await createCoreHarness({ modules: [workspacesModule, conversationStub, extensions], engine })
    const api = h.client(extensionsContract)
    const source = path.join(import.meta.dir, 'fixtures', 'host-plugin')
    await api.call('hostPlugins.install', { source })
    await api.call('hostPlugins.setEnabled', { pluginId: 'com.acme.host-demo', enabled: true })
    await waitForHostPlugin(api, 'com.acme.host-demo', 'active')

    const alias = [...engine.toolSpecs().keys()].find((name) => name.includes('sync_project'))
    expect(alias).toBeDefined()
    const spec = engine.toolSpecs().get(alias ?? '')
    expect(spec?.approval).toBe('read')
    const result = await spec?.execute(
      { text: 'now' },
      {
        cwd: h.dataRoot,
        sessionKey: 'host-plugin-test',
        signal: new AbortController().signal,
      },
    )
    expect(result?.text).toBe('sync:now')

    await api.call('hostPlugins.setEnabled', { pluginId: 'com.acme.host-demo', enabled: false })
    expect(engine.toolSpecs().has(alias ?? '')).toBe(false)
    const disabled = (await api.call('hostPlugins.list', {})).plugins[0]
    expect(disabled).toMatchObject({ id: 'com.acme.host-demo', enabled: false, status: 'disabled' })

    await h.dispose()
  })

  test('hostPlugins：更新按 generation 切换工具，候选启动失败保留旧版本，reload 重启当前版本', async () => {
    const engine = createFakeEngine()
    const h = await createCoreHarness({ modules: [workspacesModule, conversationStub, extensions], engine })
    const api = h.client(extensionsContract)
    await api.call('hostPlugins.install', { source: path.join(import.meta.dir, 'fixtures', 'host-plugin') })
    await api.call('hostPlugins.setEnabled', { pluginId: 'com.acme.host-demo', enabled: true })
    await waitForHostPlugin(api, 'com.acme.host-demo', 'active')

    const call = { cwd: h.dataRoot, sessionKey: 'host-plugin-update', signal: new AbortController().signal }
    const alias = [...engine.toolSpecs().keys()].find((name) => name.includes('sync_project')) ?? ''
    const run = async (): Promise<string | undefined> => {
      const result = await engine.toolSpecs().get(alias)?.execute({ text: 'now' }, call)
      return result?.text
    }
    expect(await run()).toBe('sync:now')

    const activations = path.join(h.dataRoot, 'plugins', 'data', 'com.acme.host-demo', 'activations.log')
    const activationsOf = async (): Promise<number> =>
      (await readFile(activations, 'utf8')).split('\n').filter((line) => line !== '').length

    const v2 = await writeHostPluginSource(h.dataRoot, 'host-plugin-v2', {
      version: '2.0.0',
      activateBody: "ctx.tools.register('sync_project', async (input) => ({ text: 'sync2:' + input.text }))",
    })
    const updated = await api.call('hostPlugins.install', { source: v2 })
    expect(updated).toMatchObject({ version: '2.0.0', status: 'active' })
    expect(await run()).toBe('sync2:now')
    expect(await activationsOf()).toBe(2)

    const v3 = await writeHostPluginSource(h.dataRoot, 'host-plugin-v3', {
      version: '3.0.0',
      activateBody: "throw new Error('升级失败')",
    })
    const failure = await api.call('hostPlugins.install', { source: v3 }).catch((error: unknown) => error)
    expect((failure as AppError).code).toBe('extensions.host_plugin_update_failed')
    expect(await run()).toBe('sync2:now')
    expect((await api.call('hostPlugins.list', {})).plugins[0]).toMatchObject({ version: '2.0.0', status: 'active' })

    const beforeReload = await activationsOf()
    const reloaded = await api.call('hostPlugins.reload', { pluginId: 'com.acme.host-demo' })
    expect(reloaded).toMatchObject({ version: '2.0.0', status: 'active' })
    expect(await activationsOf()).toBe(beforeReload + 1)
    expect(await run()).toBe('sync2:now')

    await api.call('hostPlugins.setEnabled', { pluginId: 'com.acme.host-demo', enabled: false })
    const disabledReload = await api
      .call('hostPlugins.reload', { pluginId: 'com.acme.host-demo' })
      .catch((error: unknown) => error)
    expect((disabledReload as AppError).code).toBe('extensions.host_plugin_disabled')

    await h.dispose()
  })

  test('hostPlugins：设置按插件命名空间保存，保存后按新设置重启，越界值被拒', async () => {
    const engine = createFakeEngine()
    const h = await createCoreHarness({ modules: [workspacesModule, conversationStub, extensions], engine })
    const api = h.client(extensionsContract)
    await api.call('hostPlugins.install', { source: path.join(import.meta.dir, 'fixtures', 'host-plugin') })
    await api.call('hostPlugins.setEnabled', { pluginId: 'com.acme.host-demo', enabled: true })
    await waitForHostPlugin(api, 'com.acme.host-demo', 'active')

    const echoAlias = [...engine.toolSpecs().keys()].find((name) => name.includes('settings_echo')) ?? ''
    const call = { cwd: h.dataRoot, sessionKey: 'host-plugin-settings', signal: new AbortController().signal }
    const echo = async (): Promise<string | undefined> =>
      (await engine.toolSpecs().get(echoAlias)?.execute({}, call))?.text
    expect(await echo()).toBe('')

    const initial = await api.call('hostPlugins.settings', { pluginId: 'com.acme.host-demo' })
    expect(initial.settings).toEqual({})
    expect(initial.fields).toEqual([
      { key: 'greeting', label: '问候语', kind: 'text', required: false, description: null, options: [] },
    ])

    const saved = await api.call('hostPlugins.setSettings', {
      pluginId: 'com.acme.host-demo',
      settings: { greeting: '你好' },
    })
    expect(saved).toMatchObject({ status: 'active', hasSettings: true })
    expect(await echo()).toBe('你好')

    const rejected = await api
      .call('hostPlugins.setSettings', { pluginId: 'com.acme.host-demo', settings: { greeting: 5 } })
      .catch((error: unknown) => error)
    expect((rejected as AppError).code).toBe('extensions.host_plugin_invalid_settings')
    expect(await echo()).toBe('你好')
    const stored = JSON.parse(await readFile(path.join(h.dataRoot, 'plugins', 'settings.json'), 'utf8'))
    expect(stored.plugins['com.acme.host-demo']).toEqual({ greeting: '你好' })

    await h.dispose()
  })

  test('hostPlugins：白名单事件经宿主投递给声明订阅的 Worker', async () => {
    const engine = createFakeEngine()
    const h = await createCoreHarness({ modules: [workspacesModule, conversationStub, extensions], engine })
    const api = h.client(extensionsContract)
    await api.call('hostPlugins.install', { source: path.join(import.meta.dir, 'fixtures', 'host-plugin') })
    await api.call('hostPlugins.setEnabled', { pluginId: 'com.acme.host-demo', enabled: true })
    await waitForHostPlugin(api, 'com.acme.host-demo', 'active')

    h.kernel.services.get(TurnEventsToken).emitTurnSettled({
      threadId: 'thread-1',
      clientTurnId: null,
      outcome: 'completed',
      error: null,
    })

    const eventsFile = path.join(h.dataRoot, 'plugins', 'data', 'com.acme.host-demo', 'events.log')
    const deadline = Date.now() + 10_000
    let received: unknown[] = []
    while (Date.now() < deadline) {
      const text = await readFile(eventsFile, 'utf8').catch(() => '')
      received = text
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line))
      if (received.length > 0) break
      await Bun.sleep(20)
    }
    expect(received).toEqual([{ threadId: 'thread-1', clientTurnId: null, outcome: 'completed', error: null }])

    const echoAlias = [...engine.toolSpecs().keys()].find((name) => name.includes('events_echo')) ?? ''
    const echoed = await engine.toolSpecs().get(echoAlias)?.execute(
      {},
      {
        cwd: h.dataRoot,
        sessionKey: 'host-events',
        signal: new AbortController().signal,
      },
    )
    expect(JSON.parse(echoed?.text ?? '[]')).toEqual(received)

    await h.dispose()
  })

  test('目录取不到时抛给调用方，不假装成「没有结果」', async () => {
    const base = createFakeEngine()
    const engine = {
      ...base,
      mcp: {
        ...base.mcp,
        catalog: async () => {
          throw new AppError('engine.upstream', '目录方 503')
        },
      },
    }
    const h = await createCoreHarness({
      modules: [workspacesModule, conversationStub, extensions],
      engine: engine as never,
    })
    const api = h.client(extensionsContract)

    const err = await api.call('mcp.catalog', { query: 'slack' }).catch((e: unknown) => e)
    expect((err as AppError).code).toBe('engine.upstream')

    await h.dispose()
  })
})
