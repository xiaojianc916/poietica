import type { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import { type SettingsScope, settingAt } from '../settings-access'

export function settingTypeOf(path: string): string {
  return settingAt(path).type
}

export function addArrayMember(scope: SettingsScope, path: string, item: string): void {
  settingAt(path).setMember(scope, item, { member: true })
}

export function removeArrayMember(scope: SettingsScope, path: string, item: string): void {
  settingAt(path).setMember(scope, item, { member: false })
}

export function modelRoleOf(scope: SettingsScope, role: string): string | undefined {
  return settingsInstanceOf(scope).getModelRole(role)
}

export function setModelRoleOf(scope: SettingsScope, role: string, value: string | undefined): void {
  settingsInstanceOf(scope).setModelRole(role, value)
}

export async function flushOf(scope: SettingsScope): Promise<void> {
  await settingsInstanceOf(scope).flush()
}

export function settingsInstanceOf(scope: SettingsScope): Settings {
  return 'settings' in scope ? scope.settings : scope
}
