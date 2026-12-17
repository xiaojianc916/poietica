import type { HostCaller } from '@poietica/core-kernel'
import { secretsContract } from '@poietica/feature-secrets/contract'
import type { Logger } from '@poietica/foundation'
import type { ApiKeyEntry, ModelsPort } from '@poietica/runtime-protocol'

export const API_KEY_NAMESPACE = 'model-api-keys'

export interface ApiKeyVault {
  all(): Promise<Record<string, string>>
  put(provider: string, key: string): Promise<void>
  delete(provider: string): Promise<void>
}

export function hostApiKeyVault(host: HostCaller): ApiKeyVault {
  return {
    all: async () => (await host.call(secretsContract, 'secrets.lease', { namespace: API_KEY_NAMESPACE })).entries,
    put: async (provider, key) => {
      await host.call(secretsContract, 'secrets.put', { namespace: API_KEY_NAMESPACE, key: provider, value: key })
    },
    delete: async (provider) => {
      await host.call(secretsContract, 'secrets.delete', { namespace: API_KEY_NAMESPACE, key: provider })
    },
  }
}

export interface AdoptApiKeysResult {
  readonly moved: readonly string[]
  readonly remaining: readonly string[]
  readonly delivered: readonly string[]
}

export async function restoreApiKeys(d: {
  readonly vault: ApiKeyVault
  readonly models: ModelsPort
  readonly logger: Logger
}): Promise<AdoptApiKeysResult> {
  const moved: string[] = []
  const remaining: string[] = []
  for (const entry of await d.models.storedApiKeys()) {
    try {
      await d.vault.put(entry.provider, entry.key)
      moved.push(entry.provider)
    } catch (e) {
      remaining.push(entry.provider)
      d.logger.error('legacy api key not moved to vault, left in engine store', {
        event: 'models.api_key.plaintext_left',
        provider: entry.provider,
        error: e,
      })
    }
  }
  let leased: Record<string, string>
  try {
    leased = await d.vault.all()
  } catch (e) {
    d.logger.error('api keys could not be read from vault', {
      event: 'models.api_key.vault_unavailable',
      error: e,
    })
    return { moved, remaining, delivered: [] }
  }
  const entries: ApiKeyEntry[] = Object.entries(leased).map(([provider, key]) => ({ provider, key }))
  await d.models.loadApiKeys(entries)
  const delivered = entries.map((entry) => entry.provider)
  if (moved.length > 0) {
    d.logger.info('legacy api keys moved to vault', {
      event: 'models.api_key.migrated',
      count: moved.length,
      providers: moved,
    })
  }
  d.logger.info('api keys restored', {
    event: 'models.api_key.restored',
    count: delivered.length,
    providers: delivered,
  })
  return { moved, remaining, delivered }
}
