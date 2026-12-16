/*
 * 模型页的视图形状与纯逻辑（照 features/models/src/ui/model-catalog.ts / catalog-read.ts / models-settings.tsx）：
 * 形状一一对应原版组件读取的字段，换算规则（provider 顺序、模型草稿、校验、API 格式映射）逐字迁移。
 */

export interface ProviderView {
  readonly id: string
  readonly name: string
  readonly configured: boolean
  readonly custom: boolean
  readonly authKind: 'api_key' | 'none'
  readonly docsUrl: string | null
  readonly api: string | null
  readonly baseUrl: string | null
}

export interface ModelInfoView {
  readonly provider: string
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly contextWindow: number | null
  readonly reasoning: boolean
  readonly vision: boolean
}

export interface LoginProviderView {
  readonly id: string
  readonly name: string
  readonly provider: string
  readonly available: boolean
  readonly authenticated: boolean
  readonly account: string | null
  readonly issuesApiKey: boolean
}

export type LoginEventView =
  | {
      readonly kind: 'auth'
      readonly url: string
      readonly launchUrl: string | null
      readonly code: string | null
      readonly instructions: string | null
    }
  | { readonly kind: 'progress'; readonly message: string }
  | {
      readonly kind: 'prompt'
      readonly promptId: string
      readonly message: string
      readonly placeholder: string | null
      readonly secret: boolean
      readonly allowEmpty: boolean
      readonly fallback: boolean
    }
  | {
      readonly kind: 'done'
      readonly identity: {
        readonly kind: 'oauth' | 'api_key'
        readonly email: string | null
        readonly orgName: string | null
      } | null
    }
  | { readonly kind: 'failed'; readonly message: string }

export interface ProviderDto {
  readonly id: string
  readonly providerType: string
  readonly wireType: string | null
  readonly baseUrl: string | null
  readonly defaultModel: string | null
  readonly hasApiKey: boolean
  readonly status: string
  readonly models: readonly string[] | null
}

export interface ModelDto {
  readonly provider: string
  readonly model: string
  readonly displayName: string | null
  readonly maxContextSize: number
  readonly capabilities: readonly string[] | null
  readonly maxOutputSize: number | null
  readonly supportEfforts: readonly string[] | null
  readonly adaptiveThinking: boolean | null
  readonly defaultEffort: string | null
}

export interface CatalogModelDto {
  readonly id: string
  readonly name: string | null
  readonly maxContextSize: number
  readonly capabilities: readonly string[] | null
  readonly reasoning: boolean
}

export interface CatalogProviderDto {
  readonly id: string
  readonly name: string
  readonly wireType: string | null
  readonly guessed: boolean
  readonly needsBaseUrl: boolean
  readonly rejected: boolean
  readonly rejectReason: string | null
  readonly envKey: string | null
  readonly models: readonly CatalogModelDto[]
}

export interface ModelCatalogData {
  readonly providers: readonly ProviderDto[]
  readonly models: readonly ModelDto[]
  readonly catalog: readonly CatalogProviderDto[]
  readonly defaultModel: string | null
}

export type ModelProvider = ModelCatalogData['providers'][number]
export type ModelDescriptor = ModelCatalogData['models'][number]
export type CatalogProvider = ModelCatalogData['catalog'][number]

export function modelAlias(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`
}

const PROVIDER_TYPE_BY_API = {
  'openai-completions': 'openai',
  'openai-responses': 'openai_responses',
  'anthropic-messages': 'anthropic',
} as const

export type ProviderApiName = keyof typeof PROVIDER_TYPE_BY_API

export function apiOfProviderType(providerType: string): ProviderApiName {
  const found = Object.entries(PROVIDER_TYPE_BY_API).find(([, type]) => type === providerType)
  return (found?.[0] as ProviderApiName | undefined) ?? 'openai-completions'
}

export function providerTypeOfApi(api: ProviderApiName): string {
  return PROVIDER_TYPE_BY_API[api]
}

/** Core 的 providers/models 两张表 → 原版 ModelCatalogData（与 catalog-read.ts 逐字段一致）。 */
export function catalogDataOf(providers: readonly ProviderView[], models: readonly ModelInfoView[]): ModelCatalogData {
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
    providers: configured.map((provider) => ({
      id: provider.id,
      providerType: provider.custom ? 'custom' : 'builtin',
      wireType: provider.api === null ? null : providerTypeOfApi(provider.api as ProviderApiName),
      baseUrl: provider.baseUrl,
      defaultModel: null,
      hasApiKey: provider.configured,
      status: provider.configured ? 'configured' : 'unconfigured',
      models: null,
    })),
    models: wireModels,
    catalog,
    defaultModel: null,
  }
}

export const PROVIDER_TYPES = [
  { value: 'openai', label: 'OpenAI Chat' },
  { value: 'openai_responses', label: 'OpenAI Responses' },
  { value: 'anthropic', label: 'Anthropic Messages' },
  { value: 'kimi', label: 'Kimi' },
  { value: 'google-genai', label: 'Google GenAI' },
  { value: 'vertexai', label: 'Vertex AI' },
] as const

const COUNT_FORMAT = new Intl.NumberFormat('zh-CN')

export function formatCount(value: number): string {
  return COUNT_FORMAT.format(value)
}

export function reconcileProviderOrder(
  providers: readonly ModelProvider[],
  preferred: readonly string[],
): ModelProvider[] {
  const remaining = new Map(providers.map((provider) => [provider.id, provider]))
  const ordered: ModelProvider[] = []
  for (const id of preferred) {
    const provider = remaining.get(id)
    if (provider !== undefined) {
      ordered.push(provider)
      remaining.delete(id)
    }
  }
  for (const provider of providers) {
    if (remaining.delete(provider.id)) ordered.push(provider)
  }
  return ordered
}

export interface ModelDraft {
  readonly key: string
  readonly model: string
  readonly displayName: string
  readonly maxContextSize: string
  readonly thinkingCapability: 'thinking' | 'always_thinking' | null
  readonly supportEfforts: string
  readonly otherCapabilities: readonly string[]
  readonly writeFields: { readonly maxOutputSize?: number; readonly adaptiveThinking?: boolean }
}

export interface ProviderModelInput {
  readonly model: string
  readonly maxContextSize: number
  readonly displayName?: string
  readonly capabilities?: readonly string[]
  readonly maxOutputSize?: number
  readonly supportEfforts?: readonly string[]
  readonly adaptiveThinking?: boolean
}

export interface ProviderInput {
  readonly id: string
  readonly providerType: string
  readonly apiKey?: string
  readonly baseUrl?: string
  readonly defaultModel?: string
  readonly models: readonly ProviderModelInput[]
}

let draftSeq = 0

function nextDraftKey(): string {
  draftSeq += 1
  return `draft-${String(draftSeq)}`
}

export const emptyModel = (): ModelDraft => ({
  key: nextDraftKey(),
  model: '',
  displayName: '',
  maxContextSize: '',
  thinkingCapability: null,
  supportEfforts: '',
  otherCapabilities: [],
  writeFields: {},
})

function modelIdForDraft(providerId: string, alias: string): string {
  const prefix = `${providerId}/`
  return alias.startsWith(prefix) ? alias.slice(prefix.length) : alias
}

export function draftFromModel(model: ModelDescriptor, providerId: string): ModelDraft {
  return {
    key: nextDraftKey(),
    model: modelIdForDraft(providerId, model.model),
    displayName: model.displayName ?? '',
    maxContextSize: String(model.maxContextSize),
    thinkingCapability: model.capabilities?.includes('always_thinking')
      ? 'always_thinking'
      : model.capabilities?.includes('thinking') ||
          model.adaptiveThinking === true ||
          (model.supportEfforts?.length ?? 0) > 0
        ? 'thinking'
        : null,
    supportEfforts: model.supportEfforts?.join(', ') ?? '',
    otherCapabilities: (model.capabilities ?? []).filter(
      (capability) => capability !== 'thinking' && capability !== 'always_thinking',
    ),
    writeFields: {
      ...(model.maxOutputSize === null ? {} : { maxOutputSize: model.maxOutputSize }),
      ...(model.adaptiveThinking === null ? {} : { adaptiveThinking: model.adaptiveThinking }),
    },
  }
}

const parsedEfforts = (value: string): string[] => [
  ...new Set(
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  ),
]

export function validateModels(
  models: readonly ModelDraft[],
):
  | { readonly ok: true; readonly models: readonly ProviderModelInput[] }
  | { readonly ok: false; readonly message: string } {
  const seen = new Set<string>()
  const result: ProviderModelInput[] = []
  for (const draft of models) {
    const problem = modelDraftProblem(draft, seen)
    if (problem !== null) return { ok: false, message: problem }
    result.push(buildModelInput(draft))
  }
  return result.length === 0 ? { ok: false, message: '至少配置一个模型。' } : { ok: true, models: result }
}

function modelDraftProblem(draft: ModelDraft, seen: Set<string>): string | null {
  const model = draft.model.trim()
  const maxContextSize = Number(draft.maxContextSize)
  if (model === '' || !Number.isSafeInteger(maxContextSize) || maxContextSize < 1) {
    return '每个模型都要填写模型 ID 和正整数上下文长度。'
  }
  if (seen.has(model)) return `模型 ID 不能重复：${model}`
  seen.add(model)
  return null
}

function buildModelInput(draft: ModelDraft): ProviderModelInput {
  const model = draft.model.trim()
  const capabilities = [
    ...draft.otherCapabilities,
    ...(draft.thinkingCapability === null ? [] : [draft.thinkingCapability]),
  ]
  const efforts = parsedEfforts(draft.supportEfforts)
  return {
    model,
    maxContextSize: Number(draft.maxContextSize),
    ...draft.writeFields,
    ...(capabilities.length === 0 ? {} : { capabilities }),
    ...(draft.thinkingCapability === null || efforts.length === 0 ? {} : { supportEfforts: efforts }),
    ...(draft.thinkingCapability === null ? {} : { adaptiveThinking: draft.writeFields.adaptiveThinking }),
    ...(draft.displayName.trim() === '' ? {} : { displayName: draft.displayName.trim() }),
  }
}

export function defaultModelOf(
  models: readonly ProviderModelInput[],
  current: { readonly provider: ModelProvider } | undefined,
): string | undefined {
  const [firstModel] = models
  if (current === undefined) return firstModel?.model
  const prefix = `${current.provider.id}/`
  const configured = current.provider.defaultModel?.startsWith(prefix)
    ? current.provider.defaultModel.slice(prefix.length)
    : undefined
  if (configured !== undefined && models.some((model) => model.model === configured)) return configured
  return firstModel?.model
}

export function providerDetailsOf(
  providerType: string,
  models: readonly ProviderModelInput[],
  defaultModel: string | undefined,
  baseUrl: string,
): {
  readonly providerType: string
  readonly models: readonly ProviderModelInput[]
  readonly defaultModel?: string
  readonly baseUrl?: string
} {
  const trimmedBase = baseUrl.trim()
  return {
    providerType,
    models,
    ...(defaultModel === undefined ? {} : { defaultModel }),
    ...(trimmedBase === '' ? {} : { baseUrl: trimmedBase }),
  }
}

/** 校验后的表单 → 契约要的 CustomProviderDef（照 catalog-port.ts 的 saveCustomProvider 映射）。 */
export function toCustomProviderDef(
  providerId: string,
  providerType: string,
  baseUrl: string | undefined,
  models: readonly ProviderModelInput[],
): {
  readonly id: string
  readonly name: string
  readonly api: ProviderApiName
  readonly baseUrl: string
  readonly models: readonly {
    readonly id: string
    readonly name: string
    readonly contextWindow: number
    readonly reasoning: boolean
    readonly vision: boolean
  }[]
} {
  return {
    id: providerId,
    name: providerId,
    api: apiOfProviderType(providerType),
    baseUrl: baseUrl ?? '',
    models: models.map((model) => {
      const capabilities = new Set(model.capabilities ?? [])
      return {
        id: model.model,
        name: model.displayName ?? model.model,
        contextWindow: model.maxContextSize,
        reasoning: model.adaptiveThinking === true,
        vision: capabilities.has('vision'),
      }
    }),
  }
}
