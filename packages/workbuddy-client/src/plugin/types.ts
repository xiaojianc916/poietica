export interface Site {
  readonly id: string
  readonly name: string
  readonly endpoint: string
  readonly authID: string
  readonly platform: string
  readonly ai: boolean
  readonly app: string
  readonly cli: string
  readonly appName: string
  readonly runtime?: string
  readonly keys: string
  readonly models: readonly ModelSpec[]
  readonly messages?: boolean
  readonly noImages?: ReadonlySet<string>
  readonly electron?: {
    readonly name: string
    readonly chrome: string
    readonly version: string
  }
  readonly billingLanguage?: string
}

export type ModelSpec = readonly [string, string, number] | readonly [string, string, number, readonly string[]]

export interface Auth {
  type?: string
  access?: string
  refresh?: string
  expires?: number
  refreshExpiresAt?: number
  uid?: string
  accountId?: string
  domain?: string
  tokenType?: string
  enterpriseId?: string
  key?: string
  source?: string
  user?: string
  plan?: string
  [key: string]: unknown
}

export interface TokenGrant {
  accessToken?: string
  refreshToken?: string
  domain?: string
  tokenType?: string
  expiresAt?: number
  expiresIn?: number
  refreshExpiresAt?: number
  refreshExpiresIn?: number
  [key: string]: unknown
}

export interface Envelope {
  code?: number | string
  msg?: string
  message?: string
  error?: { message?: string }
  data?: unknown
  [key: string]: unknown
}

export interface ContentPart {
  type?: string
  text?: string
  signature?: string
  [key: string]: unknown
}

export interface ToolFunction {
  name?: string
  parameters?: JsonSchema
  arguments?: unknown
  [key: string]: unknown
}

export interface ToolCall {
  id?: string
  function?: ToolFunction
  [key: string]: unknown
}

export interface ToolSpec {
  type?: string
  function?: ToolFunction
  name?: string
  input_schema?: JsonSchema
  [key: string]: unknown
}

export interface ToolChoice {
  type?: string
  function?: ToolFunction
  [key: string]: unknown
}

export interface ChunkChoice {
  message?: ChatMessage
  delta?: ChatMessage
  finish_reason?: string | null
  [key: string]: unknown
}

export interface Chunk {
  choices?: readonly ChunkChoice[]
  usage?: unknown
  [key: string]: unknown
}

export interface ReasoningDetail {
  text?: string
  summary?: string
  [key: string]: unknown
}

export interface Chat {
  model?: string
  messages?: ChatMessage[]
  tools?: ToolSpec[]
  tool_choice?: string | ToolChoice
  system?: unknown
  reasoning_effort?: string
  reasoning?: { effort?: string }
  max_tokens?: number
  max_completion_tokens?: number
  stream?: boolean
  [key: string]: unknown
}

export interface ChatMessage {
  role?: string
  content?: string | ContentPart[] | null
  tool_calls?: readonly ToolCall[]
  name?: string
  reasoning_content?: string
  reasoning_details?: readonly ReasoningDetail[]
  [key: string]: unknown
}

export interface ModelInfo {
  id: string
  providerID: string
  name: string
  api: { id: string; url: string; npm: string }
  status: string
  headers: Record<string, string>
  options: Record<string, unknown>
  cost: { input: number; output: number; cache: { read: number; write: number } }
  limit: { context: number; output: number }
  capabilities: Record<string, unknown>
  release_date: string
  variants: Record<string, unknown>
  free: boolean
  rate: number
  rateWas: number
  [key: string]: unknown
}

export interface ModelItem {
  id: string
  name?: string
  api?: 'chat' | 'messages'
  context?: number
  output?: number
  efforts?: readonly string[]
  images?: boolean
  free?: boolean
  rate?: number
  rateWas?: number
  effort?: string
}

export type ModelList = readonly ModelItem[]

export interface SignIn {
  readonly url: string
  readonly instructions: string
  readonly method: string
  callback(code?: string, options?: { readonly signal?: AbortSignal }): Promise<Auth & { type: string; error?: string }>
}

export interface UsageWindow {
  name: string
  used?: number
  amount?: number
  limit?: number
  balance?: number
  unit?: string
  display?: string
  resetsAt?: string
  runsOutAt?: string
  runsOut?: number
  span?: number
  models?: readonly string[]
  refused?: boolean
  aside?: boolean
  notModels?: readonly string[]
  [key: string]: unknown
}

export interface Usage {
  plan?: string
  windows: UsageWindow[]
  signIn?: string
  error?: string
  [key: string]: unknown
}

export interface Promotion {
  kind?: string
  enabled?: boolean
  modelIds?: readonly string[]
  discount?: { factor?: number; discountedCredits?: string | number }
  schedule?: { validFrom?: string; validUntil?: string; daily?: readonly unknown[] }
  [key: string]: unknown
}

export interface ModelDetail {
  id?: string
  credits?: string | number
  supportsReasoning?: boolean
  reasoning?: { supportedEfforts?: readonly string[]; effort?: string; defaultEffort?: string }
  [key: string]: unknown
}

export interface PackageRow {
  PackageCode?: string
  CapacityType?: string
  CycleTotalCapacity?: string | number | null
  CycleUsedCapacity?: string | number | null
  CycleRemainCapacity?: string | number | null
  CycleStartTime?: string
  CycleEndTime?: string
  DeductionEndTime?: string | number
  ExpiredTime?: string | number
  [key: string]: unknown
}

export interface Checkin {
  outcome: string
  credit?: number
  streak?: number
  message?: string | undefined
  [key: string]: unknown
}

export interface AuthStore {
  readonly auth?: {
    readonly set?: (input: { readonly path: { readonly id: string }; readonly body: Auth }) => Promise<void> | void
  }
  readonly app?: {
    readonly log?: (input: {
      readonly body: { readonly service: string; readonly level: string; readonly message: string }
    }) => Promise<void> | void
  }
}

export interface ChatHeadersInput {
  readonly model?: { readonly providerID?: string }
  readonly provider?: { readonly info?: { readonly id?: string } }
  readonly sessionID?: string
}

export interface Plugin {
  config(config: { provider?: Record<string, ProviderConfig> }): Promise<void> | void
  readonly 'chat.headers'?: (
    input: ChatHeadersInput | undefined,
    output: { readonly headers: Record<string, string> },
  ) => Promise<void> | void
  readonly provider: {
    readonly id: string
    models(provider: ProviderConfig, input: { readonly auth?: Auth }): Promise<Record<string, unknown> | undefined>
  }
  readonly auth: {
    readonly loader: (getAuth: () => Promise<Auth | undefined>) => Promise<Loader>
    readonly usage: (getAuth: () => Promise<Auth | undefined>) => Promise<Usage>
    readonly checkin?: (getAuth: () => Promise<Auth | undefined>) => Promise<Checkin>
    readonly methods: readonly AuthMethod[]
    readonly options?: readonly unknown[]
    readonly refreshLead?: number
    readonly refresh?: (auth: Auth) => Promise<Auth | undefined>
  }
}

export interface ProviderConfig {
  name?: string
  api?: string
  npm?: string
  models?: Record<string, unknown>
  [key: string]: unknown
}

export interface Loader {
  readonly baseURL: string
  readonly apiKey: string
  readonly fetch?: (input: Request | string, init?: RequestInit) => Promise<Response>
}

export interface OAuthMethod {
  readonly type: string
  readonly label: string
  authorize?(): Promise<SignIn>
}

export interface ApiKeyMethod {
  readonly type: string
  readonly label: string
  readonly placeholder?: string | undefined
  readonly authorize?: undefined
}

export type AuthMethod = OAuthMethod | ApiKeyMethod

export interface JsonSchema {
  type?: string | readonly string[]
  enum?: unknown
  pattern?: string
  items?: JsonSchema | readonly JsonSchema[]
  additionalItems?: unknown
  properties?: Record<string, JsonSchema>
  patternProperties?: Record<string, JsonSchema>
  $defs?: Record<string, JsonSchema>
  definitions?: Record<string, JsonSchema>
  dependentSchemas?: Record<string, JsonSchema>
  anyOf?: readonly JsonSchema[]
  oneOf?: readonly JsonSchema[]
  allOf?: readonly JsonSchema[]
  prefixItems?: readonly JsonSchema[]
  additionalProperties?: boolean | JsonSchema
  unevaluatedProperties?: boolean | JsonSchema
  unevaluatedItems?: unknown
  contains?: JsonSchema
  not?: JsonSchema
  if?: JsonSchema
  then?: JsonSchema
  else?: JsonSchema
  propertyNames?: JsonSchema
  $ref?: string
  description?: string
  required?: readonly string[]
  [key: string]: unknown
}

export interface Thrown {
  readonly message?: string
  readonly code?: number | string
  readonly status?: number
  readonly said?: string
  readonly bare?: boolean
  readonly invalidToken?: boolean
  readonly unreadable?: boolean
  readonly name?: string
  readonly signIn?: string
  readonly known?: boolean
  readonly heldAt?: number
  readonly why?: string
}

export interface ErrorEnvelope {
  error?:
    | string
    | {
        message?: string
        code?: string | number
        internal_code?: string | number
        requestId?: string
        request_id?: string
        data?: { code?: string | number; msg?: string; requestId?: string; request_id?: string }
      }
  code?: string | number
  msg?: string
  message?: string
  internal_code?: string | number
  requestId?: string
  request_id?: string
  extError?: {
    code?: string | number
    message?: string
    param?: string | null
    type?: string
    StatusCode?: number
    Request?: unknown
    Response?: unknown
    [key: string]: unknown
  }
  data?: { code?: string | number; msg?: string; requestId?: string; request_id?: string }
  [key: string]: unknown
}

export interface LedgerRow {
  t?: string
  provider?: string
  providerAccount?: string
  model?: string
  status?: number | string
  in?: number
  cache_read?: number
  out?: number
  err?: string
  source?: string
  [key: string]: unknown
}
