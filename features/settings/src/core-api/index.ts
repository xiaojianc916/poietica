import { defineServiceToken } from '@poietica/core-kernel/services'
import type { SettingContext, SettingDefinition, SettingScope, SettingView } from '../contract/entities'

export interface SettingWrite {
  readonly key: string
  readonly scope: SettingScope
  readonly scopeId: string
  readonly value: unknown
}

export interface SettingsProvider {
  readonly id: string
  owns(key: string): boolean
  describe(context?: SettingContext): Promise<readonly SettingView[]>
  set?(input: SettingWrite): Promise<void>
}

export interface SettingsService {
  register(definition: SettingDefinition): void
  registerProvider(provider: SettingsProvider): void
  get(key: string, context?: SettingContext): SettingView
  set(input: SettingWrite): void
  write(input: SettingWrite): Promise<void>
  describeAll(context?: SettingContext): Promise<readonly SettingView[]>
}

export const SettingsServiceToken = defineServiceToken<SettingsService>('settings', 'SettingsService')
