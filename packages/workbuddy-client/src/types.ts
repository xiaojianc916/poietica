export type WorkBuddyAuthType = 'oauth' | 'api'

export interface WorkBuddyCredentials {
  readonly type: WorkBuddyAuthType
  readonly access: string
  readonly refresh: string
  readonly expires: number
  readonly refreshExpiresAt: number
  readonly uid: string
  readonly accountId: string
  readonly domain: string
  readonly tokenType: string
  readonly enterpriseId: string
  readonly key: string
}

export interface WorkBuddyUsageWindow {
  readonly name: string
  readonly used: number | null
  readonly amount: number | null
  readonly limit: number | null
  readonly balance: number | null
  readonly unit: string | null
  readonly display: string | null
  readonly resetsAt: string | null
  readonly runsOutAt: string | null
  readonly span: number | null
  readonly models: readonly string[] | null
  readonly refused: boolean
  readonly aside: boolean
  readonly runsOut: number | null
  readonly notModels: readonly string[] | null
}

export interface WorkBuddyUsage {
  readonly plan: string | null
  readonly windows: readonly WorkBuddyUsageWindow[]
  readonly signIn: string | null
  readonly error: string | null
}

export type WorkBuddyCheckinOutcome = 'done' | 'claimed' | 'ineligible' | 'inactive' | 'failed'

export interface WorkBuddyCheckin {
  readonly outcome: WorkBuddyCheckinOutcome
  readonly credit: number | null
  readonly streak: number | null
  readonly message: string | null
}

export interface WorkBuddyModel {
  readonly id: string
  readonly name: string
  readonly contextWindow: number | null
  readonly reasoning: boolean
  readonly vision: boolean
  readonly api: 'chat' | 'messages'
}

export interface WorkBuddySession {
  fetch(request: Request): Promise<Response>
  usage(): Promise<WorkBuddyUsage>
  checkin(): Promise<WorkBuddyCheckin>
  validate(): Promise<void>
}

export interface WorkBuddySignIn {
  readonly url: string
  readonly instructions: string
  callback(signal?: AbortSignal): Promise<WorkBuddyCredentials>
}

export interface WorkBuddySessionHooks {
  onUpdate(credentials: WorkBuddyCredentials): Promise<void> | void
  onLog?(entry: { readonly service: string; readonly level: string; readonly message: string }): void
}
