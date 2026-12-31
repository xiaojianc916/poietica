import { AppError, type Logger } from '@poietica/foundation'
import type { ModelsPort } from '@poietica/runtime/contract'
import type { CustomProviderDef, ModelInfo, ModelRef, ModelRoleInfo, ProviderInfo } from '../../contract/models'
import { modelsErrors } from '../../contract/models/errors'
import type { ApiKeyVault } from './api-keys'

export interface ModelsServiceDeps {
  readonly models: ModelsPort
  readonly vault: ApiKeyVault
  readonly logger: Logger
  readonly emitChanged: () => void
}

export interface ModelsService {
  providers(): Promise<ProviderInfo[]>
  setApiKey(provider: string, apiKey: string): Promise<void>
  clearApiKey(provider: string): Promise<void>
  logout(provider: string): Promise<void>
  upsertCustomProvider(def: CustomProviderDef): Promise<void>
  removeCustomProvider(providerId: string): Promise<void>
  catalog(): Promise<ModelInfo[]>
  setEnabled(model: ModelRef, enabled: boolean): Promise<void>
  defaults(): Promise<{ model: ModelRef | null; thinking: string | null }>
  roles(): Promise<ModelRoleInfo[]>
  setRole(role: string, selector: string | null): Promise<void>
  setDefaults(input: { model?: ModelRef; thinking?: string | null }): Promise<void>
}

async function builtinIds(models: ModelsPort): Promise<ReadonlySet<string>> {
  const providers = await models.providers()
  return new Set(providers.filter((p) => !p.custom).map((p) => p.id))
}

export function createModelsService(d: ModelsServiceDeps): ModelsService {
  return {
    providers: () => d.models.providers(),

    async setApiKey(provider, apiKey) {
      const providers = await d.models.providers()
      if (!providers.some((p) => p.id === provider)) {
        throw new AppError(modelsErrors.provider_not_found, '模型服务商不存在')
      }
      await d.vault.put(provider, apiKey)
      await d.models.setApiKey(provider, apiKey)
      d.logger.info('api key set', { provider })
      d.emitChanged()
    },

    async clearApiKey(provider) {
      const providers = await d.models.providers()
      if (!providers.some((p) => p.id === provider)) {
        throw new AppError(modelsErrors.provider_not_found, '模型服务商不存在')
      }
      await d.vault.delete(provider)
      await d.models.clearApiKey(provider)
      d.logger.info('api key cleared', { provider })
      d.emitChanged()
    },

    async logout(provider) {
      const logins = await d.models.loginProviders()
      if (!logins.some((p) => p.provider === provider)) {
        throw new AppError(modelsErrors.provider_not_found, '模型服务商不存在')
      }
      await d.models.logout(provider)
      d.logger.info('account logout', { provider })
      d.emitChanged()
    },

    async upsertCustomProvider(def) {
      if ((await builtinIds(d.models)).has(def.id)) {
        throw new AppError(modelsErrors.builtin_provider_readonly, '内置服务商不能删除或修改')
      }
      await d.models.upsertCustomProvider(def)
      d.logger.info('custom provider saved', { provider: def.id })
      d.emitChanged()
    },

    async removeCustomProvider(providerId) {
      if ((await builtinIds(d.models)).has(providerId)) {
        throw new AppError(modelsErrors.builtin_provider_readonly, '内置服务商不能删除或修改')
      }
      await d.models.removeCustomProvider(providerId)
      d.logger.info('custom provider removed', { provider: providerId })
      d.emitChanged()
    },

    catalog: () => d.models.models(),

    async setEnabled(model, enabled) {
      await d.models.setModelEnabled(model, enabled)
      d.emitChanged()
    },

    async defaults() {
      return { model: await d.models.defaultModel(), thinking: await d.models.defaultThinking() }
    },

    async setDefaults(input) {
      if (input.model !== undefined) await d.models.setDefaultModel(input.model)
      if (input.thinking !== undefined) await d.models.setDefaultThinking(input.thinking)
      d.emitChanged()
    },

    roles() {
      return d.models.modelRoles()
    },
    async setRole(role, selector) {
      await d.models.setModelRole(role, selector)
      d.logger.info('model role set', { role, selector })
      d.emitChanged()
    },
  }
}
