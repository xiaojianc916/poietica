import { signal } from 'nsh'
import { CoreClient, type CoreStatus } from './core-client'
import { logger } from './log'

/*
 * 外壳数据：Core 状态 + 侧栏/首页要读的三张表（线程、服务商、工作区）。
 * 只放大写字号与界面需要的字段；Core 重启后整份重读（不依赖丢失的通知）。
 */

export interface ThreadRow {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly pinned: boolean
  readonly archived: boolean
  readonly updatedAt: number
  readonly state: string
}

export interface ProviderRow {
  readonly id: string
  readonly name: string
  readonly configured: boolean
  readonly custom: boolean
}

export interface WorkspaceRow {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly exists: boolean
  readonly lastOpenedAt: number
}

export class AppData {
  readonly core: CoreClient
  readonly status: () => CoreStatus
  readonly version: () => string
  readonly threads = signal<readonly ThreadRow[]>([])
  readonly providers = signal<readonly ProviderRow[]>([])
  readonly workspaces = signal<readonly WorkspaceRow[]>([])
  readonly error = signal<string | null>(null)
  readonly #unsubscribes: (() => void)[] = []

  constructor(dataRoot?: string) {
    this.core = new CoreClient({ dataRoot, log: logger })
    this.status = this.core.status
    this.version = this.core.version
  }

  async start(): Promise<void> {
    this.#unsubscribes.push(
      this.core.on('core.ready', () => void this.refresh()),
      this.core.on('threads.updated', () => void this.refreshThreads()),
      this.core.on('threads.removed', () => void this.refreshThreads()),
      this.core.on('models.changed', () => void this.refreshProviders()),
    )
    await this.core.start()
  }

  dispose(): void {
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    this.core.dispose()
  }

  async refresh(): Promise<void> {
    await Promise.allSettled([this.refreshThreads(), this.refreshProviders(), this.refreshWorkspaces()])
  }

  async refreshThreads(): Promise<void> {
    try {
      const result = await this.core.request<{ threads: ThreadRow[] }>('threads.list', { includeArchived: false })
      this.threads.set(result.threads)
      this.error.set(null)
    } catch (error) {
      this.error.set(`threads: ${stringify(error)}`)
    }
  }

  async refreshProviders(): Promise<void> {
    try {
      const result = await this.core.request<{ providers: ProviderRow[] }>('models.providers')
      this.providers.set(result.providers)
    } catch (error) {
      this.error.set(`providers: ${stringify(error)}`)
    }
  }

  async refreshWorkspaces(): Promise<void> {
    try {
      const result = await this.core.request<{ workspaces: WorkspaceRow[] }>('workspaces.list')
      this.workspaces.set(result.workspaces)
    } catch (error) {
      this.error.set(`workspaces: ${stringify(error)}`)
    }
  }
}

function stringify(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
