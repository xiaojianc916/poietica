import { describe, expect, test } from 'bun:test'
import { createCoreHarness } from '@poietica/core-kernel/testing'
import { workspacesModule } from '@poietica/feature-workspace/core'
import { AppError, SystemErrorCode } from '@poietica/foundation'
import { createFakeEngine } from '@poietica/testing/runtime'
import { extensionsContract } from '../../contract'
import extensions from '../index'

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
    const h = await createCoreHarness({ modules: [workspacesModule, extensions], engine: engine as never })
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
    const h = await createCoreHarness({ modules: [workspacesModule, extensions], engine: engine as never })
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
      modules: [workspacesModule, extensions],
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
      modules: [workspacesModule, extensions],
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
      modules: [workspacesModule, extensions],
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
    const h = await createCoreHarness({ modules: [workspacesModule, extensions], engine: base })
    const api = h.client(extensionsContract)

    expect((await api.call('mcp.catalog', { query: '   ' })).entries).toEqual([])

    const found = await api.call('mcp.catalog', { query: 'One' })
    expect(found.entries).toEqual([entry])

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
    const h = await createCoreHarness({ modules: [workspacesModule, extensions], engine: engine as never })
    const api = h.client(extensionsContract)

    const err = await api.call('mcp.catalog', { query: 'slack' }).catch((e: unknown) => e)
    expect((err as AppError).code).toBe('engine.upstream')

    await h.dispose()
  })
})
