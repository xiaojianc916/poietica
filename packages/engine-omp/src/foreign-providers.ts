import { readSetting, type SettingsScope } from './settings-access'

export const FOREIGN_PROVIDERS: readonly string[] = Object.freeze([
  'claude',
  'claude-plugins',
  'codex',
  'opencode',
  'agents-md',
  'claude-md',
  'agent-plugins',
  'ssh-config',
])

export const IMPLICIT_LOCAL_PROVIDERS: readonly string[] = Object.freeze(['ollama', 'llama.cpp', 'lm-studio', 'apple'])

const DISABLED_PROVIDERS: readonly string[] = Object.freeze([...FOREIGN_PROVIDERS, ...IMPLICIT_LOCAL_PROVIDERS])

const DISABLED_KEY = 'disabledProviders'

/*
 * 禁用外来 provider 与 omp 隐式本地发现 provider（omp 知识 #10）：写全局层并 flush，**不用**运行时
 * 覆盖层 —— 覆盖层是整表替换，会把此刻的列表钉死，用户以后在设置页启停 provider 都会被盖住。
 * 隐式本地发现 provider 会让冷缓存首次 session.open 阻塞在在线模型发现；产品没有本地自动发现入口，
 * 本地模型经 models.yml 自定义服务商配置。返回本次新禁用的 id；幂等。
 */
export async function disableUnsupportedProviders(
  scope: SettingsScope,
  flush: () => Promise<void>,
  disableProvider: (providerId: string) => void,
): Promise<readonly string[]> {
  const current = readSetting(scope, DISABLED_KEY)
  const disabled = new Set(Array.isArray(current) ? (current as string[]) : [])
  const added = DISABLED_PROVIDERS.filter((id) => !disabled.has(id))
  if (added.length === 0) return Object.freeze([])
  for (const id of added) disableProvider(id)
  await flush()
  return Object.freeze(added)
}
