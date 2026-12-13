import { ThreadSession } from '@poietica/feature-conversation/ui-nsh'
import { signal } from 'nsh'
import { CoreClient, type CoreStatus } from './host/core-client'
import { logger } from './host/log'

/*
 * 外壳数据：Core 状态 + 侧栏/首页/对话页要读的表（线程、服务商、工作区）。
 * 只放大写字号与界面需要的字段；Core 重启后整份重读（不依赖丢失的通知）。
 *
 * 对话路由只有一条：activeThreadId 为空就是入口页，否则是那一条对话的时间线。
 * 项目选择暂取第一个工作区（M4 换成真正的项目选择器，选择结果也由它持久化）。
 */

export interface ThreadRow {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly pinned: boolean
  readonly archived: boolean
  readonly updatedAt: number
  readonly state: string
  readonly hasSession: boolean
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
  readonly activeThreadId = signal<string | null>(null)
  readonly session = signal<ThreadSession | null>(null)
  /* 每条线程的输入草稿：进程内保留，换回来时接着写（持久化随 M5 的 hostd）。 */
  readonly #drafts = signal<ReadonlyMap<string, string>>(new Map())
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
      this.core.on('threads.removed', (params) => {
        const removed = params as { threadId?: string }
        if (removed.threadId !== undefined && removed.threadId === this.activeThreadId()) this.closeThread()
        void this.refreshThreads()
      }),
      this.core.on('models.changed', () => void this.refreshProviders()),
    )
    await this.core.start()
  }

  dispose(): void {
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    this.#disposeSession()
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

  currentWorkspace = (): WorkspaceRow | null => this.workspaces()[0] ?? null

  activeThread = (): ThreadRow | null => {
    const id = this.activeThreadId()
    return id === null ? null : (this.threads().find((thread) => thread.id === id) ?? null)
  }

  /** 入口页发话：先铸一条线程，再挂时间线，最后把这一句投出去。 */
  async startThread(prompt: string): Promise<void> {
    const workspace = this.currentWorkspace()
    if (workspace === null) {
      this.error.set('先选择或新建一个项目，才能发送消息')
      return
    }
    try {
      const thread = await this.core.request<ThreadRow>('threads.create', { workspaceId: workspace.id })
      await this.openThread(thread.id)
      await this.session()?.send(prompt)
    } catch (error) {
      this.error.set(`提交失败：${stringify(error)}`)
    }
  }

  async openThread(threadId: string): Promise<void> {
    if (this.activeThreadId() === threadId) return
    this.#disposeSession()
    this.activeThreadId.set(threadId)
    const session = new ThreadSession(this.core, threadId, logger)
    this.session.set(session)
    await session.start()
  }

  async closeThread(): Promise<void> {
    this.#disposeSession()
    this.activeThreadId.set(null)
    this.session.set(null)
  }

  /** 当前线程的草稿（入口页没有草稿归属，返回空串）。 */
  draft = (): string => {
    const id = this.activeThreadId()
    return id === null ? '' : (this.#drafts().get(id) ?? '')
  }

  setDraft = (text: string): void => {
    const id = this.activeThreadId()
    if (id === null) return
    const current = this.#drafts()
    if ((current.get(id) ?? '') === text) return
    const next = new Map(current)
    if (text === '') next.delete(id)
    else next.set(id, text)
    this.#drafts.set(next)
  }

  #disposeSession(): void {
    this.session()?.dispose()
  }
}

function stringify(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
