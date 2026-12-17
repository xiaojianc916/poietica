import { readSetting, type SettingsScope } from './settings-access'

export const FOREIGN_PROVIDERS: readonly string[] = Object.freeze([
  'claude',
  'claude-plugins',
  'codex',
  'gemini',
  'opencode',
  'cursor',
  'windsurf',
  'cline',
  'github',
  'vscode',
  'agents-md',
  'claude-md',
  'agent-plugins',
  'ssh-config',
])

const DISABLED_KEY = 'disabledProviders'

/*
 * 禁用全部外来 provider（omp 知识 #10）：写全局层并 flush，**不用**运行时覆盖层 —— 覆盖层是整表替换，
 * 会把此刻的列表钉死，用户以后在设置页启停 provider 都会被盖住。返回本次新禁用的 id；幂等。
 */
export async function disableForeignProviders(
  scope: SettingsScope,
  flush: () => Promise<void>,
  disableProvider: (providerId: string) => void,
): Promise<readonly string[]> {
  const current = readSetting(scope, DISABLED_KEY)
  const disabled = new Set(Array.isArray(current) ? (current as string[]) : [])
  const added = FOREIGN_PROVIDERS.filter((id) => !disabled.has(id))
  if (added.length === 0) return Object.freeze([])
  for (const id of added) disableProvider(id)
  await flush()
  return Object.freeze(added)
}
