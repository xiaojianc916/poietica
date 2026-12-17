import { ISOLATION_ENV_KEYS } from './isolation-env'

export interface LaunchEnv {
  readonly keys: readonly string[]
  scrubInjected(): Promise<readonly string[]>
}

export function captureLaunchEnv(env: Record<string, string | undefined> = process.env): LaunchEnv {
  const keys = new Set(Object.keys(env))
  return {
    keys: [...keys],
    async scrubInjected() {
      await import('@oh-my-pi/pi-utils')
      const removed: string[] = []
      const kept = new Set(ISOLATION_ENV_KEYS)
      for (const key of Object.keys(env)) {
        if (!keys.has(key) && !kept.has(key)) {
          delete env[key]
          removed.push(key)
        }
      }
      removed.push(...(await dropProviderKeys(env, kept)))
      return Object.freeze(removed)
    },
  }
}

interface ProviderEnvApi {
  listProvidersWithEnvKey?: () => string[]
  getEnvApiKeyName?: (provider: string) => string | null
}

async function dropProviderKeys(env: Record<string, string | undefined>, kept: ReadonlySet<string>): Promise<string[]> {
  const api = (await import('@oh-my-pi/pi-ai')) as ProviderEnvApi
  if (typeof api.listProvidersWithEnvKey !== 'function' || typeof api.getEnvApiKeyName !== 'function') return []
  const removed: string[] = []
  for (const provider of api.listProvidersWithEnvKey()) {
    const name = api.getEnvApiKeyName(provider)
    if (name !== null && !kept.has(name) && env[name] !== undefined) {
      delete env[name]
      removed.push(name)
    }
  }
  return removed
}
