import { AppError } from '@poietica/foundation'
import type { SettingsPort } from '@poietica/runtime/contract'
import type { Capabilities, SettingDescriptor, SettingGroup } from '../../contract/settings'
import { agentSettingsErrors } from '../../contract/settings/errors'
import type { SecretSettingsVault } from './secret-settings'

export interface AgentSettingsServiceDeps {
  readonly settings: SettingsPort
  readonly groupOrder: readonly string[]
  readonly emitChanged: (paths: readonly string[]) => void
  readonly vault: SecretSettingsVault
}

export interface AgentSettingsService {
  catalog(): Promise<{ groups: SettingGroup[] }>
  set(path: string, value: unknown): Promise<SettingDescriptor>
  reset(path: string): Promise<SettingDescriptor>
  capabilities(): Promise<Capabilities>
  setCapability(name: keyof Capabilities, enabled: boolean): Promise<Capabilities>
}

export function validateValue(descriptor: SettingDescriptor, value: unknown): boolean {
  switch (descriptor.type) {
    case 'boolean':
      return typeof value === 'boolean'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'enum': {
      const options = descriptor.options ?? []
      return typeof value === 'string' && options.some((option) => option.value === value)
    }
    case 'string':
      return typeof value === 'string'
  }
}

export function groupOf(settings: readonly SettingDescriptor[], groupOrder: readonly string[]): SettingGroup[] {
  const byId = new Map<string, SettingGroup>()
  for (const s of settings) {
    const existing = byId.get(s.group)
    if (existing === undefined) byId.set(s.group, { id: s.group, label: s.groupLabel, settings: [s] })
    else existing.settings.push(s)
  }
  const ordered: SettingGroup[] = []
  const taken = new Set<string>()
  for (const id of groupOrder) {
    const found = byId.get(id)
    if (found === undefined) continue
    ordered.push(found)
    taken.add(id)
  }
  for (const [id, group] of byId) if (!taken.has(id)) ordered.push(group)
  return ordered
}

export function createAgentSettingsService(d: AgentSettingsServiceDeps): AgentSettingsService {
  const find = async (path: string): Promise<SettingDescriptor> => {
    const descriptor = (await d.settings.catalog()).find((s) => s.path === path)
    if (descriptor === undefined) {
      throw new AppError(agentSettingsErrors.unknown_setting, '不是产品开放的设置项')
    }
    return descriptor
  }

  const latest = async (path: string): Promise<SettingDescriptor> => find(path)

  const setSecret = async (path: string, value: string): Promise<void> => {
    if (value === '') {
      await d.vault.delete(path)
      await d.settings.injectSecret(path, null)
      return
    }
    await d.vault.put(path, value)
    await d.settings.injectSecret(path, value)
  }

  return {
    async catalog() {
      return { groups: groupOf(await d.settings.catalog(), d.groupOrder) }
    },
    async set(path, value) {
      const descriptor = await find(path)
      if (!validateValue(descriptor, value)) {
        throw new AppError(agentSettingsErrors.invalid_value, '值不符合这一项的类型约束')
      }
      if (descriptor.secret) {
        await setSecret(path, value as string)
        return latest(path)
      }
      await d.settings.set(path, value)
      return latest(path)
    },
    async reset(path) {
      const descriptor = await find(path)
      if (descriptor.secret) {
        await setSecret(path, '')
        return latest(path)
      }
      await d.settings.reset(path)
      return latest(path)
    },
    capabilities: () => d.settings.capabilities(),
    async setCapability(name, enabled) {
      await d.settings.setCapability(name as 'computerUse' | 'browserControl', enabled)
      return d.settings.capabilities()
    },
  }
}
