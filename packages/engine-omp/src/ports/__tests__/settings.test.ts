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
  test('凭据类设置的 value 一律 null，不把明文带进目录', async () => {
    const { port, settings } = makePort()
    const handle = (await import('@oh-my-pi/pi-coding-agent/config/registry')).lookup('hindsight.apiToken')
    expect(isCredentialSetting('hindsight.apiToken')).toBe(true)
    handle?.set(settings, 'token-should-not-leak' as never)
    const entry = (await port.catalog()).find((row) => row.path === 'hindsight.apiToken')
    expect(entry?.value).toBeNull()
    expect(JSON.stringify(entry)).not.toContain('token-should-not-leak')
  })

  test('凭据类设置：set 拒绝；injectSecret 只进覆盖层；null 清掉旧值；storedSecrets 交出旧明文', async () => {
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
    expect(await port.storedSecrets()).toEqual([])
    await expect(port.injectSecret('compaction.enabled', 'x')).rejects.toMatchObject({ code: 'kernel.invalid_params' })
  })

  test('set 写进 global 层并 fire，reset 回落默认；清单外的路径拒绝', async () => {
    const { port, settings } = makePort()
    await expect(port.set('not.a.setting', 1)).rejects.toMatchObject({ code: 'kernel.invalid_params' })
    await expect(port.set('tui.tight', true)).rejects.toMatchObject({ code: 'kernel.invalid_params' })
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

  test('capabilities 与 python 解释器读写', async () => {
    const { port, settings } = makePort()
    expect(await port.capabilities()).toEqual({ computerUse: false, browserControl: true })
    await port.setCapability('computerUse', true)
    expect(globalAt(settings, 'computer.enabled')).toBe(true)
    await port.setPythonInterpreter('C:\\python\\python.exe')
    expect(await port.getPythonInterpreter()).toBe('C:\\python\\python.exe')
    await port.setPythonInterpreter(null)
    expect(await port.getPythonInterpreter()).toBeNull()
  })
})
