import type { HostCaller } from '@poietica/core-kernel'
import { secretsContract } from '@poietica/feature-secrets/contract'
import type { Logger } from '@poietica/foundation'
import type { SettingsPort } from '@poietica/runtime-protocol'

export const SECRET_SETTINGS_NAMESPACE = 'omp-settings'

export interface SecretSettingsVault {
  all(): Promise<Record<string, string>>
  put(path: string, value: string): Promise<void>
  delete(path: string): Promise<void>
}

export function hostSecretSettingsVault(host: HostCaller): SecretSettingsVault {
  const namespace = SECRET_SETTINGS_NAMESPACE
  return {
    all: async () => (await host.call(secretsContract, 'secrets.lease', { namespace })).entries,
    put: async (path, value) => {
      await host.call(secretsContract, 'secrets.put', { namespace, key: path, value })
    },
    delete: async (path) => {
      await host.call(secretsContract, 'secrets.delete', { namespace, key: path })
    },
  }
}

export async function restoreSecretSettings(d: {
  readonly vault: SecretSettingsVault
  readonly settings: SettingsPort
  readonly logger: Logger
}): Promise<void> {
  const moved: string[] = []
  for (const stored of await d.settings.storedSecrets()) {
    try {
      await d.vault.put(stored.path, stored.value)
      await d.settings.reset(stored.path)
      moved.push(stored.path)
    } catch (e) {
      d.logger.error('legacy secret setting not moved to vault', {
        event: 'agent_settings.secret.plaintext_left',
        path: stored.path,
        error: e,
      })
    }
  }
  if (moved.length > 0) {
    d.logger.info('legacy secret settings moved to vault', {
      event: 'agent_settings.secret.migrated',
      count: moved.length,
      paths: moved,
    })
  }
  let leased: Record<string, string>
  try {
    leased = await d.vault.all()
  } catch (e) {
    d.logger.error('secret settings could not be read from vault', {
      event: 'agent_settings.secret.vault_unavailable',
      error: e,
    })
    return
  }
  for (const [path, value] of Object.entries(leased)) {
    try {
      await d.settings.injectSecret(path, value)
    } catch (e) {
      d.logger.warn('secret setting not injected', { event: 'agent_settings.secret.inject_failed', path, error: e })
    }
  }
}
