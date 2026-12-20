import '@oh-my-pi/pi-coding-agent/config/all-settings'
import { type AnySetting, lookup, type ScopeLike } from '@oh-my-pi/pi-coding-agent/config/registry'
import { AppError, SystemErrorCode } from '@poietica/foundation'

export type SettingsScope = ScopeLike

export function settingAt(path: string): AnySetting {
  const setting = lookup(path)
  if (setting === undefined) throw new AppError(SystemErrorCode.invalidParams, `omp 没有这个设置：${path}`)
  return setting
}

export function readSetting(scope: SettingsScope, path: string): unknown {
  return settingAt(path).get(scope)
}

export type SecretsMode = 'auto' | 'on' | 'off'

export function secretsModeOf(scope: SettingsScope): SecretsMode {
  const value = readSetting(scope, 'secrets.enabled')
  return value === 'on' || value === 'off' ? value : 'auto'
}

export function writeGlobalSetting(scope: SettingsScope, path: string, value: unknown): void {
  settingAt(path).set(scope, value as never)
}

export function unsetGlobalSetting(scope: SettingsScope, path: string): void {
  settingAt(path).unset(scope)
}

export function overrideSetting(scope: SettingsScope, path: string, value: unknown): void {
  settingAt(path).override(scope, value as never)
}

export function listenSetting(scope: SettingsScope, path: string, onChange: (value: unknown) => void): () => void {
  return settingAt(path).listen(scope, (value) => onChange(value))
}

/**
 * 这一格有没有被**谁显式配过**（全局、项目或运行时覆盖），而不是回落到 schema 默认。
 * 判「有没有人选过」只能问它，不能读值：值与默认相同时读不出来（omp 知识 #11 依赖这个区分）。
 */
export function isConfiguredSetting(scope: SettingsScope, path: string): boolean {
  return settingAt(path).isConfigured(scope)
}

export function isCredentialSetting(path: string): boolean {
  return settingAt(path).isCredential === true
}

export function settingDefaultOf(path: string): unknown {
  return settingAt(path).default
}

export interface SettingUiMetadata {
  readonly label: string
  readonly description: string | undefined
  readonly group: string | undefined
  readonly tab: string
  readonly options: readonly SettingOptionRaw[] | undefined
  readonly warning: string | undefined
  readonly condition: string | undefined
}

export interface SettingOptionRaw {
  readonly value: string
  readonly label: string
  readonly description: string | undefined
}

export function settingUiOf(path: string): SettingUiMetadata {
  const setting = settingAt(path) as unknown as {
    ui?: {
      label?: string
      description?: string
      group?: string
      tab?: string
      options?: unknown
      warning?: string
      condition?: string
    }
    enumValues?: readonly string[]
  }
  const ui = setting.ui
  return {
    label: ui?.label ?? path,
    description: ui?.description,
    group: ui?.group,
    tab: ui?.tab ?? '',
    options: optionsRawOf(ui?.options) ?? optionsRawOf(setting.enumValues),
    warning: ui?.warning,
    condition: ui?.condition,
  }
}

function optionsRawOf(raw: unknown): readonly SettingOptionRaw[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: SettingOptionRaw[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      out.push({ value: item, label: item, description: undefined })
      continue
    }
    if (typeof item !== 'object' || item === null) continue
    const option = item as { value?: unknown; label?: unknown; description?: unknown }
    if (typeof option.value !== 'string') continue
    out.push({
      value: option.value,
      label: typeof option.label === 'string' ? option.label : option.value,
      description: typeof option.description === 'string' ? option.description : undefined,
    })
  }
  return out.length === 0 ? undefined : out
}
