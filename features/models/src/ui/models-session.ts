import { errorMessageOf } from '@poietica/foundation'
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
  #loadSeq = 0
  #loginsSeq = 0
  #pendingLoads = 0
  #pendingMutations = 0
  #queue: Promise<void> = Promise.resolve()
  #closed = false
  #started = false

  constructor(core: ModelsCore) {
    this.#core = core
  }

  start(): void {
    if (this.#closed || this.#started) return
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
    this.#loadSeq += 1
    this.#loginsSeq += 1
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    this.#loginListeners.clear()
  }

  async load(): Promise<void> {
    if (this.#closed) return
    const seq = ++this.#loadSeq
    this.#beginLoad()
    try {
      const data = await this.#fetchCatalog()
      if (this.#closed || seq !== this.#loadSeq) return
      this.snapshot.set(data)
      this.error.set(null)
    } catch (error) {
      if (this.#closed || seq !== this.#loadSeq) return
      this.error.set(errorMessageOf(error))
    } finally {
      this.#endLoad()
    }
  }

  async loadLogins(): Promise<void> {
    if (this.#closed) return
    const seq = ++this.#loginsSeq
    try {
      const result = await this.#core.request<{ providers: readonly LoginProviderView[] }>('models.loginProviders')
      if (this.#closed || seq !== this.#loginsSeq) return
      this.logins.set(result.providers)
    } catch {}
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

  #beginLoad(): void {
    this.#pendingLoads += 1
    this.loading.set(true)
  }

  #endLoad(): void {
    this.#pendingLoads -= 1
    if (this.#closed) return
    this.loading.set(this.#pendingLoads > 0)
  }

  async #mutate(action: () => Promise<void>): Promise<void> {
    if (this.#closed) return
    this.#pendingMutations += 1
    this.mutating.set(true)
    const task = this.#queue.then(async () => {
      try {
        if (this.#closed) return
        await action()
        const seq = ++this.#loadSeq
        const data = await this.#fetchCatalog()
        if (this.#closed || seq !== this.#loadSeq) return
        this.snapshot.set(data)
        this.error.set(null)
      } catch (error) {
        if (!this.#closed) this.error.set(errorMessageOf(error))
        throw error
      } finally {
        this.#pendingMutations -= 1
        if (!this.#closed) this.mutating.set(this.#pendingMutations > 0)
      }
    })
    this.#queue = task.catch(() => undefined)
    await task
  }

  async #fetchCatalog(): Promise<ModelCatalogData> {
    const [providers, models] = await Promise.all([
      this.#core.request<{ providers: readonly ProviderView[] }>('models.providers'),
      this.#core.request<{ models: readonly ModelInfoView[] }>('models.catalog'),
    ])
    return catalogDataOf(providers.providers, models.models)
  }
}
