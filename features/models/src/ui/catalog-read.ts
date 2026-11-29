import type { ModelInfo, ProviderInfo } from '../contract'
import type { CatalogProviderDto, ModelCatalogData, ModelDto, ProviderDto } from './model-catalog'

/*
 * 「模型」页要的那一张表（providers / models / catalog / defaultModel）由三条契约方法折出来。
 * 映射是纯函数：取数、缓存与失效都在 api 那一层，这里只管把三张表拼成组件读的形状。
 */
function toProvider(provider: ProviderInfo): ProviderDto {
  return {
    id: provider.id,
    providerType: provider.custom ? 'custom' : 'builtin',
    baseUrl: null,
    defaultModel: null,
    hasApiKey: provider.configured,
    status: provider.configured ? 'configured' : 'unconfigured',
    models: null,
  }
}

/** 三条方法的原始结果 → 组件读的那张快照。`defaultModel` 是 `provider/id`，没有默认值时为 null。 */
export function catalogDataOf(
  providers: readonly ProviderInfo[],
  models: readonly ModelInfo[],
  defaultModel: { readonly provider: string; readonly id: string } | null,
): ModelCatalogData {
  const configured = providers.filter((provider) => provider.custom || provider.configured)
  const ids = new Set(configured.map((provider) => provider.id))

  const wireModels: ModelDto[] = models
    .filter((model) => ids.has(model.provider))
    .map((model) => ({
      provider: model.provider,
      model: model.id,
      displayName: model.name,
      maxContextSize: model.contextWindow ?? 0,
      capabilities: null,
      maxOutputSize: null,
      supportEfforts: null,
      adaptiveThinking: model.reasoning,
      defaultEffort: null,
    }))

  const catalog: CatalogProviderDto[] = providers
    .filter((provider) => !provider.custom && !provider.configured)
    .map((provider) => ({
      id: provider.id,
      name: provider.name,
      wireType: null,
      guessed: false,
      needsBaseUrl: false,
      rejected: false,
      rejectReason: null,
      envKey: null,
      models: models
        .filter((model) => model.provider === provider.id)
        .map((model) => ({
          id: model.id,
          name: model.name,
          maxContextSize: model.contextWindow ?? 0,
          capabilities: null,
          reasoning: model.reasoning,
        })),
    }))

  return {
    providers: configured.map(toProvider),
    models: wireModels,
    catalog,
    defaultModel: defaultModel === null ? null : `${defaultModel.provider}/${defaultModel.id}`,
  }
}
