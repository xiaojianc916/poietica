import { describe, expect, test } from 'bun:test'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '@poietica/foundation'
import { tempDir } from '@poietica/testing/core'
import { normalizeSettings, settingsFieldsOf } from '../../../contract/settings-schema'
import { HOST_PLUGIN_MANIFEST_FILE, parseHostPluginManifest } from '../manifest'
import { readHostPluginRegistry } from '../registry'
import { HostPluginService } from '../service'

interface FixtureOverrides {
  readonly manifest?: Readonly<Record<string, unknown>>
}

async function fixture(root: string, overrides: FixtureOverrides = {}): Promise<string> {
  const dir = path.join(root, 'plugin-src')
  await mkdir(path.join(dir, 'dist'), { recursive: true })
  await writeFile(
    path.join(dir, HOST_PLUGIN_MANIFEST_FILE),
    JSON.stringify({
      id: 'com.acme.sync',
      name: 'Acme Sync',
      version: '1.0.0',
      apiVersion: 1,
      entry: 'dist/index.js',
      description: '同步项目元数据',
      publisher: 'Acme',
      contributes: {
        tools: [
          {
            name: 'sync_project',
            description: '同步当前工作区',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          },
        ],
        commands: [{ name: 'sync-project', title: '同步项目', tool: 'sync_project' }],
        events: ['conversation.turnSettled'],
      },
      ...overrides.manifest,
    }),
  )
  await writeFile(path.join(dir, 'dist', 'index.js'), 'export default { activate() {} }\n')
  return dir
}

function serviceOf(root: string): HostPluginService {
  return new HostPluginService({
    pluginsDir: path.join(root, 'plugins'),
    registryFile: path.join(root, 'plugins', 'registry.json'),
    settingsFile: path.join(root, 'plugins', 'settings.json'),
    now: () => '2026-12-31T00:00:00.000Z',
  })
}

describe('Host 插件清单', () => {
  test('缺字段、id 形状不合法、entry 越界都算清单无效', () => {
    expect(() => parseHostPluginManifest({})).toThrow(AppError)
    expect(() => parseHostPluginManifest({ ...minimal(), id: 'Acme Sync' })).toThrow('id：')
    expect(() => parseHostPluginManifest({ ...minimal(), entry: '../index.js' })).toThrow('相对路径')
    expect(() => parseHostPluginManifest({ ...minimal(), entry: 'dist/index.ts' })).toThrow('.js')
  })

  test('API 版本不等于 1 时报不兼容，不执行任何代码', () => {
    const error = catchOf(() => parseHostPluginManifest({ ...minimal(), apiVersion: 2 }))
    expect((error as AppError).code).toBe('extensions.host_plugin_incompatible_api')
  })

  test('工具与命令：分类默认 ask、超时默认 30 秒，命令必须指向已声明工具', () => {
    const manifest = parseHostPluginManifest({
      ...minimal(),
      contributes: {
        tools: [{ name: 'sync_project', description: '同步', inputSchema: { type: 'object' } }],
        commands: [{ name: 'sync-project', title: '同步', tool: 'sync_project' }],
      },
    })
    expect(manifest.tools[0]).toEqual({
      name: 'sync_project',
      description: '同步',
      inputSchema: { type: 'object' },
      classification: 'ask',
      timeoutMs: 30_000,
    })
    expect(manifest.commands).toEqual([{ name: 'sync-project', title: '同步', tool: 'sync_project' }])
    expect(() =>
      parseHostPluginManifest({
        ...minimal(),
        contributes: { commands: [{ name: 'sync-project', title: '同步', tool: 'missing' }] },
      }),
    ).toThrow('未声明的工具')
  })

  test('事件只接受白名单名称：通配符与未知事件都算清单无效', () => {
    expect(() => parseHostPluginManifest({ ...minimal(), contributes: { events: ['*'] } })).toThrow('通配符')
    expect(() =>
      parseHostPluginManifest({ ...minimal(), contributes: { events: ['conversation.run.completed'] } }),
    ).toThrow('白名单')
    expect(
      parseHostPluginManifest({ ...minimal(), contributes: { events: ['conversation.turnSettled'] } }).events,
    ).toEqual(['conversation.turnSettled'])
  })
})

describe('Host 插件设置 schema', () => {
  test('字段映射：布尔为开关、枚举为选择、数字为数字输入，必填与标题来自 schema', () => {
    const fields = settingsFieldsOf({
      type: 'object',
      required: ['token'],
      properties: {
        token: { type: 'string', title: '令牌' },
        verbose: { type: 'boolean' },
        mode: { type: 'string', enum: ['a', 'b'] },
        retries: { type: 'integer', description: '重试次数' },
      },
    })

    expect(fields).toEqual([
      { key: 'token', label: '令牌', kind: 'text', required: true, description: null, options: [] },
      { key: 'verbose', label: 'verbose', kind: 'switch', required: false, description: null, options: [] },
      {
        key: 'mode',
        label: 'mode',
        kind: 'select',
        required: false,
        description: null,
        options: [
          { value: 'a', label: 'a' },
          { value: 'b', label: 'b' },
        ],
      },
      { key: 'retries', label: 'retries', kind: 'number', required: false, description: '重试次数', options: [] },
    ])
  })

  test('校验：类型、枚举与必填；未声明的键被丢掉；没有 schema 时原样保存', () => {
    const schema = {
      type: 'object',
      required: ['token'],
      properties: {
        token: { type: 'string' },
        retries: { type: 'integer' },
        mode: { type: 'string', enum: ['fast'] },
      },
    }

    expect(normalizeSettings(schema, { token: 'x', retries: 2, mode: 'fast', extra: 1 })).toEqual({
      token: 'x',
      retries: 2,
      mode: 'fast',
    })

    const typeError = catchOf(() => normalizeSettings(schema, { token: 'x', retries: 2.5 }))
    expect((typeError as AppError).code).toBe('extensions.host_plugin_invalid_settings')
    const enumError = catchOf(() => normalizeSettings(schema, { token: 'x', mode: 'slow' }))
    expect((enumError as AppError).message).toContain('fast')
    const missing = catchOf(() => normalizeSettings(schema, {}))
    expect((missing as AppError).message).toContain('token')

    expect(normalizeSettings(null, { anything: true })).toEqual({ anything: true })
  })
})

describe('Host 插件安装与注册表', () => {
  test('安装只复制文件：落盘到版本目录、注册表记录摘要、状态为已停用', async () => {
    const root = await tempDir('host-plugin-')
    try {
      const source = await fixture(root.path)
      const service = serviceOf(root.path)
      await service.commit(await service.stage(source))
      const [installed] = await service.list()

      expect(installed).toMatchObject({
        id: 'com.acme.sync',
        name: 'Acme Sync',
        version: '1.0.0',
        apiVersion: 1,
        enabled: false,
        status: 'disabled',
        tools: ['sync_project'],
        commands: ['sync-project'],
        events: ['conversation.turnSettled'],
        error: null,
      })
      expect(installed?.source).toBe(source)

      const installPath = path.join(root.path, 'plugins', 'installed', 'com.acme.sync', '1.0.0')
      expect(await readFile(path.join(installPath, 'dist', 'index.js'), 'utf8')).toContain('export default')
      const registry = await readHostPluginRegistry(path.join(root.path, 'plugins', 'registry.json'))
      expect(registry.plugins).toHaveLength(1)
      expect(registry.plugins[0]?.digest).toMatch(/^[0-9a-f]{64}$/)
      expect(registry.plugins[0]?.installPath).toBe(installPath)
      expect(registry.plugins[0]?.previous).toBeNull()
    } finally {
      await root.dispose()
    }
  })

  test('同一 id 同一版本重复安装被拒，旧安装保持不变', async () => {
    const root = await tempDir('host-plugin-')
    try {
      const source = await fixture(root.path)
      const service = serviceOf(root.path)
      await service.commit(await service.stage(source))

      const error = await service.stage(source).catch((e: unknown) => e)
      expect((error as AppError).code).toBe('extensions.host_plugin_already_installed')
      expect((await service.list()).map((plugin) => plugin.id)).toEqual(['com.acme.sync'])
    } finally {
      await root.dispose()
    }
  })

  test('入口或符号链接越出插件目录：拒绝安装且不写注册表', async () => {
    const root = await tempDir('host-plugin-')
    try {
      const source = await fixture(root.path, { manifest: { entry: '../outside.js' } })
      await writeFile(path.join(root.path, 'outside.js'), 'export default {}\n')
      const service = serviceOf(root.path)

      const error = await service.stage(source).catch((e: unknown) => e)
      expect((error as AppError).code).toBe('extensions.host_plugin_invalid_manifest')
      expect(await service.list()).toEqual([])
      expect(await readdir(root.path).then((rows) => rows.includes('plugins'))).toBe(false)
    } finally {
      await root.dispose()
    }
  })

  test('启停写回注册表，卸载删除程序文件并移除记录', async () => {
    const root = await tempDir('host-plugin-')
    try {
      const service = serviceOf(root.path)
      await service.commit(await service.stage(await fixture(root.path)))

      await service.setEnabled('com.acme.sync', true)
      expect((await service.list())[0]).toMatchObject({ enabled: true, status: 'installed' })

      const dataFile = path.join(service.dataDirOf('com.acme.sync'), 'state.json')
      await writeFile(dataFile, '{}')

      await service.uninstall('com.acme.sync')
      expect(await service.list()).toEqual([])
      expect(await readdir(path.join(root.path, 'plugins', 'installed')).then((rows) => rows.length)).toBe(0)
      expect(await readFile(dataFile, 'utf8')).toBe('{}')

      const error = await service.uninstall('com.acme.sync').catch((e: unknown) => e)
      expect((error as AppError).code).toBe('extensions.host_plugin_not_found')
    } finally {
      await root.dispose()
    }
  })

  test('更新：新版本成为当前版本，旧版本进 previous 并保留目录，更早版本被清理，启用状态沿用', async () => {
    const root = await tempDir('host-plugin-')
    try {
      const service = serviceOf(root.path)
      await service.commit(await service.stage(await fixture(root.path)))
      await service.setEnabled('com.acme.sync', true)

      await service.commit(await service.stage(await fixture(root.path, { manifest: { version: '1.1.0' } })))
      const record = await service.commit(
        await service.stage(await fixture(root.path, { manifest: { version: '1.2.0' } })),
      )

      expect(record).toMatchObject({ version: '1.2.0', enabled: true, previous: { version: '1.1.0' } })
      expect(await readdir(path.join(root.path, 'plugins', 'installed', 'com.acme.sync')).then((rows) => rows.sort())).toEqual([
        '1.1.0',
        '1.2.0',
      ])
      expect((await service.list())[0]).toMatchObject({ version: '1.2.0', enabled: true })
    } finally {
      await root.dispose()
    }
  })

  test('回退：当前版本退回 previous 并删除失败版本目录；没有旧版本时拒绝回退', async () => {
    const root = await tempDir('host-plugin-')
    try {
      const service = serviceOf(root.path)
      await service.commit(await service.stage(await fixture(root.path)))

      const rejected = await service.rollback('com.acme.sync').catch((e: unknown) => e)
      expect((rejected as AppError).code).toBe('extensions.host_plugin_update_failed')

      await service.commit(await service.stage(await fixture(root.path, { manifest: { version: '1.1.0' } })))
      const reverted = await service.rollback('com.acme.sync')

      expect(reverted.record).toMatchObject({ version: '1.0.0', previous: null })
      expect(reverted.manifest.version).toBe('1.0.0')
      expect(await readdir(path.join(root.path, 'plugins', 'installed', 'com.acme.sync'))).toEqual(['1.0.0'])
    } finally {
      await root.dispose()
    }
  })

  test('丢弃候选：只删除未提交的版本目录，清单与注册表不变', async () => {
    const root = await tempDir('host-plugin-')
    try {
      const service = serviceOf(root.path)
      await service.commit(await service.stage(await fixture(root.path)))
      const staged = await service.stage(await fixture(root.path, { manifest: { version: '1.1.0' } }))

      await service.discard(staged)

      expect(await readdir(path.join(root.path, 'plugins', 'installed', 'com.acme.sync'))).toEqual(['1.0.0'])
      expect((await service.list())[0]).toMatchObject({ version: '1.0.0' })
    } finally {
      await root.dispose()
    }
  })

  test('注册表损坏时报错且不改写原文件', async () => {
    const root = await tempDir('host-plugin-')
    try {
      const registryFile = path.join(root.path, 'plugins', 'registry.json')
      await mkdir(path.dirname(registryFile), { recursive: true })
      await writeFile(registryFile, '{ this is not json')
      const service = serviceOf(root.path)

      const error = await service.list().catch((e: unknown) => e)
      expect((error as AppError).code).toBe('extensions.host_plugin_registry_corrupt')
      expect(await readFile(registryFile, 'utf8')).toBe('{ this is not json')
    } finally {
      await root.dispose()
    }
  })
})

function minimal(): Record<string, unknown> {
  return { id: 'com.acme.sync', name: 'Acme Sync', version: '1.0.0', apiVersion: 1, entry: 'dist/index.js' }
}

function catchOf(run: () => unknown): unknown {
  try {
    run()
    return undefined
  } catch (error) {
    return error
  }
}
