import { signal } from 'nsh'
import {
  catalogDataOf,
  type LoginEventView,
  type LoginProviderView,
  type ModelCatalogData,
  type ModelInfoView,
  type ProviderModelInput,
  type ProviderView,
  toCustomProviderDef,
} from './models-view'

/*
 * 模型页的会话（照 Electron 的 ModelCatalogStore + ModelsApi + ProviderAuthSlot）：
 * 一张快照（已配置的服务商/模型 + 未配置的目录）、登录名单、写入动作与账号登录事件。
 * 契约写入成功后重读快照（models.changed 也会触发）；写失败把错抛给调用方显示在页面上。
 */

export interface ModelsCore {
  request<T>(method: string, params?: unknown): Promise<T>
  on?(event: string, listener: (params: unknown) => void): () => void
}

export interface LoginPrompt {
  readonly loginId: string
  readonly event: Extract<LoginEventView, { kind: 'prompt' | 'auth' | 'progress' | 'done' | 'failed' }>
}

export class ModelsSession {
  readonly snapshot = signal<ModelCatalogData | null>(null)
  readonly loading = signal(false)
  readonly mutating = signal(false)
  readonly error = signal<string | null>(null)
  readonly logins = signal<readonly LoginProviderView[]>([])
  readonly #core: ModelsCore
  readonly #unsubscribes: (() => void)[] = []
  readonly #loginListeners = new Set<(payload: { loginId: string; event: LoginEventView }) => void>()
  #generation = 0
  #closed = false
  #started = false

  constructor(core: ModelsCore) {
    this.#core = core
  }

  start(): void {
    if (this.#closed) return
    if (this.#started) return
    this.#started = true
    if (this.#core.on !== undefined) {
      this.#unsubscribes.push(
        this.#core.on('models.changed', () => {
          void this.load()
          void this.loadLogins()
        }),
        this.#core.on('models.loginEvent', (params) => {
          const payload = params as { loginId?: string; event?: LoginEventView }
          if (typeof payload.loginId !== 'string' || payload.event === undefined) return
          for (const listener of [...this.#loginListeners]) {
            listener({ loginId: payload.loginId, event: payload.event })
          }
        }),
      )
    }
    void this.load()
    void this.loadLogins()
  }

  dispose(): void {
    this.#closed = true
    this.#generation += 1
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    this.#loginListeners.clear()
  }

  async load(): Promise<void> {
    if (this.#closed) return
    const generation = ++this.#generation
    this.loading.set(true)
    try {
      await this.#reload(generation)
      if (generation === this.#generation && !this.#closed) this.error.set(null)
    } catch (error) {
      if (generation === this.#generation && !this.#closed) this.error.set(messageOf(error))
    } finally {
      if (generation === this.#generation && !this.#closed) this.loading.set(false)
    }
  }

  async loadLogins(): Promise<void> {
    if (this.#closed) return
    try {
      const result = await this.#core.request<{ providers: readonly LoginProviderView[] }>('models.loginProviders')
      if (!this.#closed) this.logins.set(result.providers)
    } catch {
      /* 登录名单只是「这家能不能账号登录」的判据：读不到沿用上一份，不拖垮模型页。 */
    }
  }

  onLoginEvent(listener: (payload: { loginId: string; event: LoginEventView }) => void): () => void {
    this.#loginListeners.add(listener)
    return () => {
      this.#loginListeners.delete(listener)
    }
  }

  async refreshFromSources(): Promise<void> {
    await this.#mutate(async () => undefined)
  }

  async setApiKey(provider: string, apiKey: string): Promise<void> {
    await this.#mutate(async () => {
      await this.#core.request('models.setApiKey', { provider, apiKey })
    })
    void this.loadLogins()
  }

  async clearApiKey(provider: string): Promise<void> {
    await this.#mutate(async () => {
      await this.#core.request('models.clearApiKey', { provider })
    })
    void this.loadLogins()
  }

  async logout(provider: string): Promise<void> {
    await this.#mutate(async () => {
      await this.#core.request('models.logout', { provider })
    })
    void this.loadLogins()
  }

  async deleteProvider(providerId: string): Promise<void> {
    await this.#mutate(async () => {
      const provider = this.snapshot()?.providers.find((item) => item.id === providerId)
      if (provider?.providerType === 'custom') {
        await this.#core.request('models.removeCustomProvider', { providerId })
        return
      }
      await this.#core.request('models.clearApiKey', { provider: providerId })
      if (this.logins().some((login) => login.provider === providerId && login.authenticated)) {
        await this.#core.request('models.logout', { provider: providerId })
      }
    })
    void this.loadLogins()
  }

  async saveCustomProvider(args: {
    readonly currentId: string | undefined
    readonly providerId: string
    readonly providerType: string
    readonly baseUrl: string | undefined
    readonly models: readonly ProviderModelInput[]
    readonly apiKey: string
  }): Promise<void> {
    const def = toCustomProviderDef(args.providerId, args.providerType, args.baseUrl, args.models)
    await this.#mutate(async () => {
      await this.#core.request('models.upsertCustomProvider', def)
      if (args.currentId !== undefined && args.currentId !== args.providerId) {
        await this.#core.request('models.removeCustomProvider', { providerId: args.currentId })
      }
      if (args.apiKey !== '') {
        await this.#core.request('models.setApiKey', { provider: args.providerId, apiKey: args.apiKey })
      }
    })
  }

  async startLogin(providerId: string): Promise<string> {
    const result = await this.#core.request<{ loginId: string }>('models.startLogin', { providerId })
    return result.loginId
  }

  async answerLogin(loginId: string, promptId: string, value: string): Promise<void> {
    await this.#core.request('models.answerLogin', { loginId, promptId, value })
  }

  async cancelLogin(loginId: string): Promise<void> {
    await this.#core.request('models.cancelLogin', { loginId })
  }

  async #mutate(action: () => Promise<void>): Promise<void> {
    if (this.#closed) return
    const generation = ++this.#generation
    this.mutating.set(true)
    try {
      await action()
      await this.#reload(generation)
      if (generation === this.#generation && !this.#closed) this.error.set(null)
    } catch (error) {
      if (generation === this.#generation && !this.#closed) this.error.set(messageOf(error))
      throw error
    } finally {
      if (!this.#closed) this.mutating.set(false)
    }
  }

  async #reload(generation: number): Promise<void> {
    const [providers, models] = await Promise.all([
      this.#core.request<{ providers: readonly ProviderView[] }>('models.providers'),
      this.#core.request<{ models: readonly ModelInfoView[] }>('models.catalog'),
    ])
    if (this.#closed || generation !== this.#generation) return
    this.snapshot.set(catalogDataOf(providers.providers, models.models))
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
