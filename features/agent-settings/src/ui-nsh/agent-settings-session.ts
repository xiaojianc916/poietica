import { signal } from 'nsh'

/*
 * 记忆 / 个性化 / 电脑控制三页的会话：目录与两个能力开关。
 * 三页读同一份 `agentSettings.catalog`；写入后整份重读（`agentSettings.set` 只回一格最新描述，
 * 条件可见性要的是整份目录，所以不拿返回值就地替换）。
 *
 * 这里自持一份界面用的结构类型：nsh 侧不该把 zod 契约拉进打包产物，形状与 contract 的
 * `SettingDescriptor` / `SettingGroup` / `Capabilities` 一一对应。
 */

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

/** 分组顺序与标签来自引擎报的目录。 */
export interface SettingGroupView {
  readonly id: string
  readonly label: string
  readonly settings: readonly SettingDescriptorView[]
}

/** 电脑操控与浏览器控制两个能力开关。 */
export interface CapabilitiesView {
  readonly computerUse: boolean
  readonly browserControl: boolean
}

export interface AgentSettingsCore {
  request<T>(method: string, params?: unknown): Promise<T>
}

export class AgentSettingsSession {
  readonly groups = signal<readonly SettingGroupView[] | null>(null)
  readonly capabilities = signal<CapabilitiesView | null>(null)
  readonly error = signal<string | null>(null)
  readonly saving = signal<string | null>(null)
  readonly #core: AgentSettingsCore
  #closed = false

  constructor(core: AgentSettingsCore) {
    this.#core = core
  }

  dispose(): void {
    this.#closed = true
  }

  async loadCatalog(): Promise<void> {
    try {
      const result = await this.#core.request<{ groups: readonly SettingGroupView[] }>('agentSettings.catalog')
      if (this.#closed) return
      this.groups.set(result.groups)
      this.error.set(null)
    } catch (error) {
      if (this.#closed) return
      this.error.set(messageOf(error))
    }
  }

  async set(path: string, value: unknown): Promise<void> {
    this.saving.set(path)
    try {
      await this.#core.request('agentSettings.set', { path, value })
      await this.loadCatalog()
    } catch (error) {
      if (!this.#closed) this.error.set(messageOf(error))
    } finally {
      if (!this.#closed) this.saving.set(null)
    }
  }

  async loadCapabilities(): Promise<void> {
    try {
      const result = await this.#core.request<CapabilitiesView>('agentSettings.capabilities')
      if (this.#closed) return
      this.capabilities.set(result)
    } catch {
      /* 与原版一致：两个开关读不到就先只画行，不报错。 */
    }
  }

  async setCapability(name: keyof CapabilitiesView, enabled: boolean): Promise<void> {
    try {
      const result = await this.#core.request<CapabilitiesView>('agentSettings.setCapability', { name, enabled })
      if (this.#closed) return
      this.capabilities.set(result)
    } catch {
      /* 同上：开关写失败不抢这一页的错误位。 */
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
