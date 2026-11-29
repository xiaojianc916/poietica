import type { ModelsApi } from './api'
import type { ModelCatalogData, ModelCatalogOperation, ModelCatalogPort } from './model-catalog'

/* ModelCatalogPort 在 models 契约上的实现：读写都落在 models 契约上，快照的取数与缓存由 `ModelsApi` 统一管
 * （每一次进入这一页都会新建一个 store，缓存放在 api 那一层才能跨挂载复用）。 */
async function saveCustomProvider(
  api: ModelsApi,
  operation: Extract<ModelCatalogOperation, { readonly kind: 'create' | 'replace' }>,
): Promise<void> {
  const source = operation.kind === 'create' ? operation.provider : operation.provider
  const id = operation.kind === 'create' ? operation.provider.id : (operation.provider.newId ?? operation.providerId)
  await api.upsertCustomProvider({
    id,
    name: id,
    api:
      source.providerType === 'anthropic'
        ? 'anthropic-messages'
        : source.providerType === 'openai_responses'
          ? 'openai-responses'
          : 'openai-completions',
    baseUrl: source.baseUrl ?? '',
    models: source.models.map((model) => {
      const capabilities = new Set(model.capabilities ?? [])

      return {
        id: model.model,
        name: model.displayName ?? model.model,
        contextWindow: model.maxContextSize,
        reasoning: model.adaptiveThinking === true,
        vision: capabilities.has('vision'),
      }
    }),
  })
  if (operation.kind === 'replace' && operation.providerId !== id) {
    await api.removeCustomProvider(operation.providerId)
  }
  if (source.apiKey !== undefined && source.apiKey !== '') await api.setApiKey(id, source.apiKey)
}

/* 自定义服务商删掉 models.yml 里那一段；内置服务商的「移除」= 存着的 Key 与账号登录都清掉（omp 的目录里它还在，回到「从目录添加」那一页） */
async function removeProvider(api: ModelsApi, target: string): Promise<void> {
  if ((await api.providers()).some((p) => p.id === target && p.custom)) {
    await api.removeCustomProvider(target)
    return
  }
  await api.clearApiKey(target)
  const logins = await api.loginProviders()
  if (logins.some((login) => login.provider === target && login.authenticated)) await api.logout(target)
}

export function createCatalogPort(api: ModelsApi): ModelCatalogPort {
  const execute = async (operation: ModelCatalogOperation): Promise<ModelCatalogData> => {
    switch (operation.kind) {
      case 'snapshot':
        return api.catalogSnapshot()
      case 'refreshProviders':
        /* 用户按的是「从模型来源刷新元数据」：必须绕过缓存去问一次 omp 的目录。 */
        return api.refreshCatalog()
      case 'delete':
        await removeProvider(api, operation.providerId)
        break
      case 'create':
      case 'replace':
        await saveCustomProvider(api, operation)
        break
      case 'importCatalog': {
        // 目录导入 = 给这家服务商填 key（内置服务商在 omp 里只需要这一个）。
        if (operation.apiKey !== undefined && operation.apiKey !== '') {
          await api.setApiKey(operation.catalogId, operation.apiKey)
        }
        break
      }
      case 'setDefault': {
        const at = operation.modelId.indexOf('/')
        if (at > 0) {
          await api.setDefaults({
            model: { provider: operation.modelId.slice(0, at), id: operation.modelId.slice(at + 1) },
          })
        }
        break
      }
    }
    /* 写完的一次读不能命中写之前的缓存：先作废，再取新的一张。 */
    return api.refreshCatalog()
  }

  return {
    execute,
    peek: () => api.peekCatalog(),
    // 契约的 models.changed 通知到了要重取。
    subscribeInvalidation: async (listener) => {
      const subscription = api.onChanged(listener)
      return () => {
        subscription.dispose()
      }
    },
  }
}
