export interface OmpModelRegistry {
  getAll(kind?: string): readonly OmpModel[]
  getAvailable(kind?: string): readonly OmpModel[]
  find(provider: string, modelId: string): OmpModel | undefined
  hasConfiguredAuth(model: OmpModel): boolean
  hydrateCredentialScopedModelCaches(): Promise<void>
  /**
   * 按 models.yml 的 mtime 决定要不要重读（omp 知识 #18：**没有** `reload()` 这个方法，
   * 旧代码的 `registry.reload?.()` 每次都静默落到 undefined，写完的 provider 要等下次启动才被认到）。
   */
  refreshIfStale(): Promise<boolean>
  refresh(strategy?: string): Promise<void>
  refreshInBackground(strategy?: string): void
  refreshProvider(providerId: string, strategy?: 'online' | 'offline'): Promise<void>
}

export interface OmpModel {
  readonly provider: string
  readonly id: string
  readonly name?: string
  readonly reasoning?: boolean
  readonly contextWindow?: number | null
  readonly input?: readonly string[]
  readonly thinking?: { readonly efforts?: readonly string[]; readonly defaultLevel?: string } | undefined
}

export interface OmpMcpManager {
  getAllServerNames?(): string[]
  getConnectionStatus?(name: string): string
  getConnection?(name: string): { tools?: readonly unknown[] } | undefined
}
