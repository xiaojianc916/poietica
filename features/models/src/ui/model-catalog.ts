/* 模型目录的数据词汇。**迁移**自 legacy：形状逐字保留（组件因此一个字段都不用改），但产地换成新架构 —— 由 models 契约的 ProviderInfo / ModelInfo
 * 折出来。 */
export interface ProviderDto {
  readonly id: string
  readonly providerType: string
  /** 旧界面的 API 格式 id（PROVIDER_TYPES 的 value）：自定义服务商回读 models.yml 的 api，其余为 null */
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
export interface ModelCatalogWire {
  readonly providers: readonly ProviderDto[]
  readonly models: readonly ModelDto[]
  readonly catalog: readonly CatalogProviderDto[]
  readonly defaultModel: string | null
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

export interface ProviderReplacement extends Omit<ProviderInput, 'id'> {
  readonly newId?: string
}

type Snapshot<T> = T extends readonly unknown[]
  ? ReadonlyArray<Snapshot<T[number]>>
  : T extends object
    ? { readonly [Key in keyof T]: Snapshot<T[Key]> }
    : T
export type ModelCatalogData = Snapshot<ModelCatalogWire>
export type ModelProvider = ModelCatalogData['providers'][number]
export type ModelDescriptor = ModelCatalogData['models'][number]
export type CatalogProvider = ModelCatalogData['catalog'][number]

export function modelAlias(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`
}

/*
 * API 格式的两套词汇一份产地：契约（models.yml 里 provider 那一格的 api）与旧界面（PROVIDER_TYPES 的
 * value）。写只支持这三档 —— 界面上另外三档（kimi / google-genai / vertexai）没有对应的 api，一律按默认
 * 档写；读回来因此只会是这三个值之一，选项卡上显示的正是实际生效的那一档。
 */
const PROVIDER_TYPE_BY_API = {
  'openai-completions': 'openai',
  'openai-responses': 'openai_responses',
  'anthropic-messages': 'anthropic',
} as const

export type ProviderApiName = keyof typeof PROVIDER_TYPE_BY_API

/** 写路径：界面选的格式 id → models.yml 的 api 名。 */
export function apiOfProviderType(providerType: string): ProviderApiName {
  const found = Object.entries(PROVIDER_TYPE_BY_API).find(([, type]) => type === providerType)
  return (found?.[0] as ProviderApiName | undefined) ?? 'openai-completions'
}

/** 读路径：models.yml 存的 api 名 → 界面格式 id（编辑已有服务商时那张选项卡要显示的当前值）。 */
export function providerTypeOfApi(api: ProviderApiName): string {
  return PROVIDER_TYPE_BY_API[api]
}

export interface ModelCatalogSnapshot {
  readonly data: ModelCatalogData | null
  readonly loading: boolean
  readonly mutating: boolean
  readonly error: string | null
}

export type ModelCatalogOperation =
  | { readonly kind: 'snapshot' }
  | { readonly kind: 'refreshProviders' }
  | { readonly kind: 'create'; readonly provider: ProviderInput }
  | {
      readonly kind: 'replace'
      readonly providerId: string
      readonly provider: ProviderReplacement
    }
  | { readonly kind: 'delete'; readonly providerId: string }
  | {
      readonly kind: 'importCatalog'
      readonly catalogId: string
      readonly apiKey?: string
      readonly baseUrl?: string
      readonly id?: string
    }
  | { readonly kind: 'setDefault'; readonly modelId: string }

export interface ModelCatalogPort {
  readonly execute: (operation: ModelCatalogOperation) => Promise<ModelCatalogData>
  /** 上一次读到的快照（同步、不看 TTL）：store 用它做首帧，挂载后再刷新。 */
  readonly peek?: () => ModelCatalogData | undefined
  readonly subscribeInvalidation: (listener: () => void) => Promise<() => void>
}

/** 目录 store 的读法（实现是 catalog-store.ts 里那个类） */
export interface ModelCatalogStore {
  readonly subscribe: (listener: () => void) => () => void
  readonly getSnapshot: () => ModelCatalogSnapshot
  readonly load: () => Promise<void>
  readonly refresh: () => Promise<void>
  readonly refreshFromSources: () => Promise<void>
  readonly mutate: (operation: Exclude<ModelCatalogOperation, { readonly kind: 'snapshot' }>) => Promise<void>
  readonly setDefaultModel: (modelId: string) => Promise<void>
  dispose(): void
}
