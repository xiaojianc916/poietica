import { errorMessageOf } from '@poietica/foundation'
import { signal } from 'nsh'

export interface SettingOptionView {
  readonly value: string
  readonly label: string
  readonly description: string | null
}

export interface SettingDescriptorView {
  readonly path: string
  readonly group: string
  readonly groupLabel: string
  readonly label: string
  readonly description: string
  readonly type: 'boolean' | 'enum' | 'number' | 'string'
  readonly options: readonly SettingOptionView[] | null
  readonly value: unknown
  readonly defaultValue: unknown
  readonly warning: string | null
  readonly condition: string | null
  readonly owned: boolean
  readonly section: 'memory' | 'persona' | null
  readonly secret: boolean
  readonly hasValue: boolean
}

export interface SettingGroupView {
  readonly id: string
  readonly label: string
  readonly settings: readonly SettingDescriptorView[]
}

export interface CapabilitiesView {
  readonly computerUse: boolean
  readonly browserControl: boolean
}

export interface AgentSettingsCore {
  request<T>(method: string, params?: unknown): Promise<T>
  on?(method: string, listener: (params: unknown) => void): () => void
}

export class AgentSettingsSession {
  readonly groups = signal<readonly SettingGroupView[] | null>(null)
  readonly capabilities = signal<CapabilitiesView | null>(null)
  readonly error = signal<string | null>(null)
  readonly saving = signal<string | null>(null)
  readonly #core: AgentSettingsCore
  readonly #unsubscribes: (() => void)[] = []
  #closed = false

  constructor(core: AgentSettingsCore) {
    this.#core = core
    if (core.on !== undefined) this.#unsubscribes.push(core.on('agentSettings.changed', () => void this.loadCatalog()))
  }

  dispose(): void {
    this.#closed = true
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
  }

  async loadCatalog(): Promise<void> {
    try {
      const result = await this.#core.request<{ groups: readonly SettingGroupView[] }>('agentSettings.catalog')
      if (this.#closed) return
      this.groups.set(result.groups)
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(errorMessageOf(error))
    }
  }

  async set(path: string, value: unknown): Promise<void> {
    this.saving.set(path)
    try {
      await this.#core.request('agentSettings.set', { path, value })
      await this.loadCatalog()
    } catch (error) {
      if (!this.#closed) this.error.set(errorMessageOf(error))
    } finally {
      if (!this.#closed) this.saving.set(null)
    }
  }

  async loadCapabilities(): Promise<void> {
    try {
      const result = await this.#core.request<CapabilitiesView>('agentSettings.capabilities')
      if (this.#closed) return
      this.capabilities.set(result)
    } catch {}
  }

  async setCapability(name: keyof CapabilitiesView, enabled: boolean): Promise<void> {
    try {
      const result = await this.#core.request<CapabilitiesView>('agentSettings.setCapability', { name, enabled })
      if (this.#closed) return
      this.capabilities.set(result)
    } catch {}
  }
}
