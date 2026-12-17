import { orderedSettings } from '@oh-my-pi/pi-coding-agent/config/all-settings'
import { AppError, Emitter, type Logger, SystemErrorCode } from '@poietica/foundation'
import type { Capabilities, SettingDescriptor, SettingsPort } from '@poietica/runtime-protocol'
import type { z } from 'zod'
import { toEngineError } from '../errors'
import {
  isConfiguredSetting,
  isCredentialSetting,
  overrideSetting,
  readSetting,
  type SettingOptionRaw,
  type SettingsScope,
  type SettingUiMetadata,
  settingDefaultOf,
  settingUiOf,
  unsetGlobalSetting,
  writeGlobalSetting,
} from '../settings-access'
import { aliasOf, type OmpModelLike, type RegistryPort } from './model-helpers'
import {
  descriptionOf,
  groupLabelOf,
  isProductSetting,
  labelOf,
  modelSelectorSettingOf,
  optionLabelOf,
  ownedElsewhereOf,
  sectionOf,
} from './settings-catalog'
import { flushOf, settingTypeOf } from './settings-writes'

const CAPABILITY_PATHS = {
  computerUse: 'computer.enabled',
  browserControl: 'browser.enabled',
} as const satisfies Readonly<Record<keyof z.infer<typeof Capabilities>, string>>

type CapabilityName = keyof z.infer<typeof Capabilities>

export interface SettingsPortDeps {
  readonly root: SettingsScope
  readonly logger: Logger
  readonly registry?: RegistryPort | undefined
}

export class OmpSettingsPort implements SettingsPort {
  readonly #change = new Emitter<{ readonly paths: readonly string[] }>()
  readonly onDidChange = this.#change.event
  readonly groupOrder: readonly string[]

  constructor(private readonly d: SettingsPortDeps) {
    this.groupOrder = groupOrderOf()
  }

  async catalog(): Promise<z.infer<typeof SettingDescriptor>[]> {
    try {
      const modelChoices = this.#modelChoices()
      const out: z.infer<typeof SettingDescriptor>[] = []
      for (const row of catalogRows()) {
        out.push(this.#descriptorOf(row.id, settingUiOf(row.id), modelChoices))
      }
      return out
    } catch (error) {
      throw toEngineError(error)
    }
  }

  #modelChoices(): readonly { value: string; label: string; description: null }[] {
    const registry = this.d.registry
    if (registry === undefined) return []
    let models: readonly OmpModelLike[]
    try {
      models = registry.available()
    } catch (error) {
      this.d.logger.warn('model choices unavailable', { error: String(error) })
      return []
    }
    return [
      { value: '', label: '自动（使用 smol 角色）', description: null },
      ...models.map((model) => ({ value: aliasOf(model), label: model.name ?? model.id, description: null })),
    ]
  }

  #descriptorOf(
    id: string,
    meta: SettingUiMetadata,
    modelChoices: readonly SettingOptionValue[],
  ): z.infer<typeof SettingDescriptor> {
    const credential = isCredentialSetting(id)
    const configured = credential ? isConfiguredSetting(this.d.root, id) : false

    return {
      path: id,
      group: meta.group ?? '',
      groupLabel: groupLabelOf(meta.group ?? ''),
      label: labelOf(id, meta.label),
      description: descriptionOf(id, meta.description ?? ''),
      type: descriptorTypeOf(id),
      options: optionsOf(id, meta.options, modelChoices),
      value: credential ? null : (readSetting(this.d.root, id) ?? null),
      defaultValue: settingDefaultOf(id) ?? null,
      warning: meta.warning ?? null,
      condition: meta.condition ?? null,
      owned: ownedElsewhereOf(id),
      section: sectionOf(id, meta.tab),
      secret: credential,
      hasValue: configured,
    }
  }

  async set(path: string, value: unknown): Promise<void> {
    try {
      this.#requireProductSetting(path)
      if (isCredentialSetting(path)) {
        throw new AppError(SystemErrorCode.invalidParams, `凭据类设置不能写进配置文件：${path}`)
      }
      writeGlobalSetting(this.d.root, path, value)
      await flushOf(this.d.root)
      this.#change.fire({ paths: [path] })
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async reset(path: string): Promise<void> {
    try {
      this.#requireProductSetting(path)
      unsetGlobalSetting(this.d.root, path)
      await flushOf(this.d.root)
      this.#change.fire({ paths: [path] })
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async injectSecret(path: string, value: string | null): Promise<void> {
    try {
      this.#requireProductSetting(path)
      if (!isCredentialSetting(path)) {
        throw new AppError(SystemErrorCode.invalidParams, `不是凭据类设置：${path}`)
      }
      overrideSetting(this.d.root, path, value ?? undefined)
      if (value === null) {
        unsetGlobalSetting(this.d.root, path)
        await flushOf(this.d.root)
      }
      this.#change.fire({ paths: [path] })
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async storedSecrets(): Promise<readonly { readonly path: string; readonly value: string }[]> {
    try {
      const out: { path: string; value: string }[] = []
      for (const row of catalogRows()) {
        if (!isCredentialSetting(row.id) || !isConfiguredSetting(this.d.root, row.id)) continue
        const value = readSetting(this.d.root, row.id)
        if (typeof value === 'string' && value !== '') out.push({ path: row.id, value })
      }
      return out
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async capabilities(): Promise<z.infer<typeof Capabilities>> {
    try {
      return {
        computerUse: readSetting(this.d.root, CAPABILITY_PATHS.computerUse) === true,
        browserControl: readSetting(this.d.root, CAPABILITY_PATHS.browserControl) === true,
      }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async setCapability(name: CapabilityName, enabled: boolean): Promise<void> {
    try {
      const path: string = CAPABILITY_PATHS[name]
      writeGlobalSetting(this.d.root, path, enabled)
      await flushOf(this.d.root)
      this.d.logger.info('capability toggled', { name: String(name), enabled })
      this.#change.fire({ paths: [path] })
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async setPythonInterpreter(exePath: string | null): Promise<void> {
    try {
      const path = 'python.interpreter'
      if (exePath === null) unsetGlobalSetting(this.d.root, path)
      else writeGlobalSetting(this.d.root, path, exePath)
      await flushOf(this.d.root)
      this.#change.fire({ paths: [path] })
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async getPythonInterpreter(): Promise<string | null> {
    try {
      const value = readSetting(this.d.root, 'python.interpreter')
      return typeof value === 'string' && value.length > 0 ? value : null
    } catch (error) {
      throw toEngineError(error)
    }
  }

  dispose(): void {
    this.#change.dispose()
  }

  #requireProductSetting(path: string): void {
    const type = settingTypeOf(path)
    if (!isProductSetting(path, type)) {
      throw new AppError(SystemErrorCode.invalidParams, `这不是产品开放的设置：${path}`)
    }
  }
}

function optionsOf(
  id: string,
  raw: readonly SettingOptionRaw[] | undefined,
  modelChoices: readonly SettingOptionValue[],
): z.infer<typeof SettingDescriptor>['options'] {
  if (raw === undefined) {
    return modelSelectorSettingOf(id) && modelChoices.length > 0 ? [...modelChoices] : null
  }
  return raw.map((option) => ({
    value: option.value,
    label: optionLabelOf(id, option.value, option.label),
    description: option.description ?? null,
  }))
}

type SettingOptionValue = NonNullable<z.infer<typeof SettingDescriptor>['options']>[number]

function descriptorTypeOf(path: string): 'boolean' | 'enum' | 'number' | 'string' {
  const type = settingTypeOf(path)
  switch (type) {
    case 'boolean':
      return 'boolean'
    case 'enum':
      return 'enum'
    case 'number':
      return 'number'
    default:
      return 'string'
  }
}

function catalogRows(): readonly { readonly id: string; readonly group: string; readonly tab: string }[] {
  const rows: { id: string; group: string; tab: string }[] = []
  for (const setting of orderedSettings()) {
    const ui = setting.ui
    if (ui === undefined || ui.group === undefined) continue
    if (!isProductSetting(setting.id, settingTypeOf(setting.id))) continue
    rows.push({ id: setting.id, group: ui.group, tab: ui.tab })
  }
  return rows
}

function groupOrderOf(): readonly string[] {
  return [...new Set(catalogRows().map((row) => row.group))]
}
