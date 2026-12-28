import { describe, expect, test } from 'bun:test'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import { noopLogger } from '@poietica/foundation'
import { isCredentialSetting } from '../../settings-access'
import { OmpSettingsPort } from '../settings'

function makePort(): { port: OmpSettingsPort; settings: Settings } {
  const settings = Settings.isolated()
  return { port: new OmpSettingsPort({ root: settings, logger: noopLogger }), settings }
}

function globalAt(settings: Settings, path: string): unknown {
  let current: unknown = settings.getGlobalSettings()
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

describe('SettingsPort', () => {
  test('catalog 只列产品开放的键，标签与分组取中文', async () => {
    const { port } = makePort()
    const catalog = await port.catalog()
    expect(catalog.length).toBeGreaterThan(10)
    const paths = catalog.map((entry) => entry.path)
    expect(paths).toContain('compaction.enabled')
    expect(paths).toContain('python.interpreter')
    expect(paths).not.toContain('tui.tight')
    expect(paths).not.toContain('enabledModels')
    const compaction = catalog.find((entry) => entry.path === 'compaction.enabled')
    expect(compaction).toMatchObject({
      group: 'Compaction',
      type: 'boolean',
      owned: false,
      section: null,
    })
    expect(compaction?.groupLabel.length).toBeGreaterThan(0)
    expect(compaction?.label.length).toBeGreaterThan(0)
    expect(compaction?.label).not.toBe('compaction.enabled')
    expect(typeof compaction?.description).toBe('string')
    expect(compaction?.description.length).toBeGreaterThan(0)
  })

  test('owned 的格子留在目录里（值照报，行由别处的控件负责）', async () => {
    const { port } = makePort()
    const catalog = await port.catalog()
    const byPath = new Map(catalog.map((entry) => [entry.path, entry]))
    for (const path of ['tools.approvalMode', 'plan.enabled', 'defaultThinkingLevel', 'browser.headless']) {
      expect(byPath.has(path)).toBe(true)
      expect(byPath.get(path)?.owned).toBe(true)
    }
    expect(byPath.get('compaction.enabled')?.owned).toBe(false)
  })

  test('记忆与个性化两页各自归到自己的 section', async () => {
    const { port } = makePort()
    const catalog = await port.catalog()
    const memory = catalog.filter((entry) => entry.section === 'memory')
    const persona = catalog.filter((entry) => entry.section === 'persona')
    expect(memory.map((entry) => entry.path)).toEqual(expect.arrayContaining(['memory.backend', 'mnemopi.bank']))
    expect(persona.map((entry) => entry.path)).toContain('personality')
    for (const entry of catalog) {
      if (entry.section !== null) expect(['memory', 'persona']).toContain(entry.section)
    }
    const thinking = catalog.find((entry) => entry.path === 'defaultThinkingLevel')
    expect(thinking?.section).toBe('persona')
    expect(thinking?.owned).toBe(true)
  })

  test('condition 与 options 原样带出来', async () => {
    const { port } = makePort()
    const catalog = await port.catalog()
    const byPath = new Map(catalog.map((entry) => [entry.path, entry]))
    expect(byPath.get('mnemopi.bank')?.condition).toBe('mnemopiActive')
    expect(byPath.get('hindsight.apiUrl')?.condition).toBe('hindsightActive')
    expect(byPath.get('memory.backend')?.condition).toBeNull()

    const backend = byPath.get('memory.backend')
    expect(backend?.options).not.toBeNull()
    expect(backend?.options?.find((option) => option.value === 'hindsight')?.label.length).toBeGreaterThan(0)
    const personality = byPath.get('personality')
    expect(personality?.options?.find((option) => option.value === 'none')?.label.length).toBeGreaterThan(0)
  })

  test('catalog 的每一条都过 zod（SettingDescriptor）', async () => {
    const { port } = makePort()
    const { SettingDescriptor } = await import('@poietica/runtime-protocol')
    for (const entry of await port.catalog()) {
      expect(SettingDescriptor.safeParse(entry).success).toBe(true)
    }
  })

  test('凭据类设置的 value 一律 null，默认值照报', async () => {
    const { port, settings } = makePort()
    const handle = (await import('@oh-my-pi/pi-coding-agent/config/registry')).lookup('hindsight.apiToken')
    expect(isCredentialSetting('hindsight.apiToken')).toBe(true)
    handle?.set(settings, 'token-should-not-leak' as never)
    const entry = (await port.catalog()).find((row) => row.path === 'hindsight.apiToken')
    expect(entry?.value).toBeNull()
    expect(JSON.stringify(entry)).not.toContain('token-should-not-leak')
    expect(entry?.defaultValue).toBeNull()
  })

  test('凭据类设置：set 拒绝；injectSecret 只进覆盖层；null 连旧值一起删；storedSecrets 交出旧明文', async () => {
    const { port, settings } = makePort()
    await expect(port.set('hindsight.apiToken', 'plain')).rejects.toMatchObject({ code: 'kernel.invalid_params' })
    expect(globalAt(settings, 'hindsight.apiToken')).toBeUndefined()

    await port.injectSecret('hindsight.apiToken', 'tok-runtime')
    expect(globalAt(settings, 'hindsight.apiToken')).toBeUndefined()
    expect((await port.catalog()).find((row) => row.path === 'hindsight.apiToken')?.hasValue).toBe(true)

    await port.injectSecret('hindsight.apiToken', null)
    const handle = (await import('@oh-my-pi/pi-coding-agent/config/registry')).lookup('hindsight.apiToken')
    handle?.set(settings, 'tok-legacy' as never)
    expect(await port.storedSecrets()).toEqual([{ path: 'hindsight.apiToken', value: 'tok-legacy' }])
    await port.injectSecret('hindsight.apiToken', null)
    expect(globalAt(settings, 'hindsight.apiToken')).toBeUndefined()
    expect(await port.storedSecrets()).toEqual([])
    await expect(port.injectSecret('compaction.enabled', 'x')).rejects.toMatchObject({ code: 'kernel.invalid_params' })
  })

  test('sharpshooter.model 用模型目录现算选项，含「自动」空串档', async () => {
    const settings = Settings.isolated()
    const port = new OmpSettingsPort({
      root: settings,
      logger: noopLogger,
      registry: {
        all: () => [],
        available: () => [
          { provider: 'anthropic', id: 'claude-sonnet-4', name: 'Claude Sonnet 4' },
          { provider: 'openai', id: 'gpt-5', name: 'GPT-5' },
        ],
        find: () => undefined,
        hasConfiguredAuth: () => true,
        hydrateCredentialScopedModelCaches: async () => undefined,
        refreshInBackground: () => undefined,
        refreshProvider: async () => undefined,
      },
    })
    const entry = (await port.catalog()).find((row) => row.path === 'sharpshooter.model')
    expect(entry?.options?.map((option) => option.value)).toEqual(['', 'anthropic/claude-sonnet-4', 'openai/gpt-5'])
    for (const option of entry?.options ?? []) {
      expect(option.label.length).toBeGreaterThan(0)
      expect(option.description).toBeNull()
    }
  })

  test('没有模型目录时 sharpshooter.model 没有选项（不编假清单）', async () => {
    const { port } = makePort()
    const entry = (await port.catalog()).find((row) => row.path === 'sharpshooter.model')
    expect(entry?.options).toBeNull()
  })

  test('set / reset：不在清单里的路径抛 kernel.invalid_params', async () => {
    const { port } = makePort()
    await expect(port.set('not.a.setting', 1)).rejects.toMatchObject({ code: 'kernel.invalid_params' })
    await expect(port.reset('not.a.setting')).rejects.toMatchObject({ code: 'kernel.invalid_params' })
    await expect(port.set('tui.tight', true)).rejects.toMatchObject({ code: 'kernel.invalid_params' })
  })

  test('set 写进 global 层并 fire，reset 把它删掉（回落默认）', async () => {
    const { port, settings } = makePort()
    const seen: string[][] = []
    const sub = port.onDidChange((value) => {
      seen.push([...value.paths])
    })
    await port.set('compaction.enabled', false)
    expect(globalAt(settings, 'compaction.enabled')).toBe(false)
    await port.reset('compaction.enabled')
    expect(globalAt(settings, 'compaction.enabled')).toBeUndefined()
    expect(seen).toEqual([['compaction.enabled'], ['compaction.enabled']])
    sub.dispose()
  })

  test('capabilities 读 / 写两个能力开关', async () => {
    const { port, settings } = makePort()
    expect(await port.capabilities()).toEqual({ computerUse: false, browserControl: true })
    await port.setCapability('computerUse', true)
    expect(globalAt(settings, 'computer.enabled')).toBe(true)
    expect(await port.capabilities()).toEqual({ computerUse: true, browserControl: true })
  })

  test('setPythonInterpreter：写 python.interpreter，传 null 时 unset', async () => {
    const { port, settings } = makePort()
    await port.setPythonInterpreter('C:\\python\\python.exe')
    expect(globalAt(settings, 'python.interpreter')).toBe('C:\\python\\python.exe')
    expect(await port.getPythonInterpreter()).toBe('C:\\python\\python.exe')
    await port.setPythonInterpreter(null)
    expect(globalAt(settings, 'python.interpreter')).toBeUndefined()
    expect(await port.getPythonInterpreter()).toBeNull()
  })
})
