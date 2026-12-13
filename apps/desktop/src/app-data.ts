import { AgentSettingsSession } from '@poietica/feature-agent-settings/ui-nsh/session'
import { AutomationsSession } from '@poietica/feature-automations/ui-nsh/session'
import { ThreadSession } from '@poietica/feature-conversation/ui-nsh'
import { ArchivedSession } from '@poietica/feature-conversation/ui-nsh/archived'
import { SkillsSession } from '@poietica/feature-extensions/ui-nsh'
import { McpSession } from '@poietica/feature-extensions/ui-nsh/mcp'
import { FilesSession } from '@poietica/feature-files/ui-nsh/session'
import { ModelRolesSession } from '@poietica/feature-models/ui-nsh/roles'
import { StorageSession } from '@poietica/feature-platform/ui-nsh/storage'
import { PolicyGrantsSession } from '@poietica/feature-policy/ui-nsh'
import type { Preferences, PreferencesPatch } from '@poietica/feature-preferences/contract'
import { PythonSession } from '@poietica/feature-python/ui-nsh'
import { PrSession } from '@poietica/feature-review/ui-nsh/pr'
import { ReviewSession } from '@poietica/feature-review/ui-nsh/session'
import { UsageSession } from '@poietica/feature-usage/ui-nsh/session'
import { WorkBuddySession } from '@poietica/feature-workbuddy/ui-nsh'
import { setColorScheme, signal } from 'nsh'
import { CoreClient, type CoreStatus } from './host/core-client'
import { logger } from './host/log'

/*
 * 外壳数据：Core 状态 + 侧栏/首页/对话页要读的表（线程、服务商、工作区）。
 * 只放大写字号与界面需要的字段；Core 重启后整份重读（不依赖丢失的通知）。
 *
 * 对话路由只有一条：activeThreadId 为空就是入口页，否则是那一条对话的时间线。
 * 项目选择暂取第一个工作区（M4 换成真正的项目选择器，选择结果也由它持久化）。
 */

/** 右坞能开的格：与启动器清单同一份（辅助对话 / 文件 / 审查 / 终端 / 浏览器）。 */
/** 坞能画的格：启动器那五格，外加「文件预览」（offer: false 的标签组，点文件时开）。 */
export type DockPaneId = 'auxiliary' | 'files' | 'review' | 'terminal' | 'browser' | 'files.viewer'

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
  readonly authKind?: 'api_key' | 'none'
}

export interface WorkspaceRow {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly exists: boolean
  readonly lastOpenedAt: number
}

export interface ModelRow {
  readonly provider: string
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly contextWindow: number | null
  readonly reasoning: boolean
  readonly vision: boolean
}

/** 侧栏与主区停在哪个面：对话之外的页由外壳路由，功能自己的界面入口在各自包里。 */
export type Surface = 'home' | 'models' | 'review' | 'files' | 'usage' | 'browser' | 'automations' | 'settings'

export class AppData {
  readonly core: CoreClient
  readonly status: () => CoreStatus
  readonly version: () => string
  readonly threads = signal<readonly ThreadRow[]>([])
  readonly providers = signal<readonly ProviderRow[]>([])
  readonly workspaces = signal<readonly WorkspaceRow[]>([])
  readonly models = signal<readonly ModelRow[]>([])
  readonly defaultModel = signal<{ readonly provider: string; readonly id: string } | null>(null)
  readonly preferences = signal<Preferences | null>(null)
  readonly error = signal<string | null>(null)
  readonly surface = signal<Surface>('home')
  readonly activeWorkspaceId = signal<string | null>(null)
  readonly addWorkspaceOpen = signal(false)
  readonly settingsPage = signal('preferences.general')
  readonly dockOpen = signal(false)
  /**
   * 坞里**已开**的格（与 DOM 的 paneSet.ids 同一份语义）：空数组 = 启动器。
   * 早先只有一个 dockPanel，所以「关掉最后一格」退不回启动器 —— 那正是坞该有的形状。
   */
  readonly dockPanes = signal<readonly DockPaneId[]>([])
  readonly dockPanel = signal<DockPaneId>('files')
  /** 右坞全屏（瞬时态，不落盘）：坞铺满主列，标签条右让位收回。 */
  readonly dockFullscreen = signal(false)
  readonly mascotAutoTour = signal(true)
  readonly mascotFollowPointer = signal(true)
  readonly keymap = signal<Readonly<Record<string, string | null>>>({})
  readonly activeThreadId = signal<string | null>(null)
  readonly session = signal<ThreadSession | null>(null)
  readonly review = signal<ReviewSession | null>(null)
  readonly pr = signal<PrSession | null>(null)
  readonly automations = signal<AutomationsSession | null>(null)
  readonly files = signal<FilesSession | null>(null)
  readonly usage = signal<UsageSession | null>(null)
  readonly agentSettings = signal<AgentSettingsSession | null>(null)
  readonly archived = signal<ArchivedSession | null>(null)
  readonly policyGrants = signal<PolicyGrantsSession | null>(null)
  readonly storage = signal<StorageSession | null>(null)
  readonly python = signal<PythonSession | null>(null)
  readonly modelRoles = signal<ModelRolesSession | null>(null)
  readonly skills = signal<SkillsSession | null>(null)
  readonly mcp = signal<McpSession | null>(null)
  readonly workbuddy = signal<WorkBuddySession | null>(null)
  /* 每条线程的输入草稿：进程内保留，换回来时接着写（持久化随 M5 的 hostd）。 */
  readonly #drafts = signal<ReadonlyMap<string, string>>(new Map())
  readonly #unsubscribes: (() => void)[] = []

  constructor(dataRoot?: string) {
    this.core = new CoreClient({ dataRoot, log: logger })
    this.status = this.core.status
    this.version = this.core.version
  }

  get dataRoot(): string {
    return this.core.dataRoot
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
      this.core.on('prefs.changed', (params) => this.applyPreferences(params as Preferences)),
      this.core.on('keymap.changed', (params) => {
        const overrides = (params as { overrides?: Record<string, string | null> }).overrides
        if (overrides !== undefined) this.keymap.set(overrides)
      }),
      this.core.on('theme.changed', (params) => {
        const theme = (params as { resolved?: 'light' | 'dark' }).resolved
        if (theme !== undefined) setColorScheme(theme)
      }),
      this.core.on('agentSettings.changed', () => void this.agentSettings()?.loadCatalog()),
      this.core.on('workbuddy.changed', () => void this.workbuddy()?.load()),
      this.core.on('workbuddy.loginEvent', (params) => {
        this.workbuddy()?.applyLoginEvent(
          params as { loginId: string; state: 'waiting' | 'done' | 'failed'; message: string | null },
        )
      }),
    )
    await this.core.start()
  }

  dispose(): void {
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    this.#disposeSession()
    this.review()?.dispose()
    this.pr()?.dispose()
    this.automations()?.dispose()
    this.files()?.dispose()
    this.usage()?.dispose()
    this.agentSettings()?.dispose()
    this.archived()?.dispose()
    this.policyGrants()?.dispose()
    this.storage()?.dispose()
    this.python()?.dispose()
    this.modelRoles()?.dispose()
    this.skills()?.dispose()
    this.mcp()?.dispose()
    this.workbuddy()?.dispose()
    this.core.dispose()
  }

  async refresh(): Promise<void> {
    await Promise.allSettled([
      this.refreshThreads(),
      this.refreshProviders(),
      this.refreshWorkspaces(),
      this.refreshModels(),
      this.refreshPreferences(),
      this.refreshDrafts(),
      this.refreshMascot(),
      this.refreshKeymap(),
    ])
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

  async refreshModels(): Promise<void> {
    try {
      const result = await this.core.request<{ models: ModelRow[] }>('models.catalog')
      this.models.set(result.models)
    } catch (error) {
      this.error.set(`models: ${stringify(error)}`)
    }
    try {
      const defaults = await this.core.request<{ model: { provider: string; id: string } | null }>('models.defaults')
      this.defaultModel.set(defaults.model)
    } catch (error) {
      this.error.set(`models: ${stringify(error)}`)
    }
  }

  async setDefaultModel(provider: string, id: string): Promise<void> {
    try {
      await this.core.request('models.setDefaults', { model: { provider, id } })
      await this.refreshModels()
    } catch (error) {
      this.error.set(`默认模型保存失败：${stringify(error)}`)
    }
  }

  /** 草稿住在 Host 的 uiState 里（Electron 的 conversation.drafts 同一个键）。 */
  async refreshKeymap(): Promise<void> {
    try {
      const result = await this.core.request<{ overrides: Record<string, string | null> }>('keymap.get')
      this.keymap.set(result.overrides)
    } catch (error) {
      logger.warn('keymap restore failed', { error: stringify(error) })
    }
  }

  async setKeymap(commandId: string, key: string | null): Promise<void> {
    try {
      const result = await this.core.request<{ overrides: Record<string, string | null> }>('keymap.set', {
        commandId,
        key,
      })
      this.keymap.set(result.overrides)
    } catch (error) {
      this.error.set(`按键保存失败：${stringify(error)}`)
    }
  }

  async resetKeymap(): Promise<void> {
    try {
      const result = await this.core.request<{ overrides: Record<string, string | null> }>('keymap.reset')
      this.keymap.set(result.overrides)
    } catch (error) {
      this.error.set(`按键重置失败：${stringify(error)}`)
    }
  }

  async refreshMascot(): Promise<void> {
    try {
      const autoTour = await this.core.request<{ value: unknown }>('uiState.get', { key: 'mascot.autoTour' })
      if (typeof autoTour.value === 'boolean') this.mascotAutoTour.set(autoTour.value)
      const follow = await this.core.request<{ value: unknown }>('uiState.get', { key: 'mascot.followPointer' })
      if (typeof follow.value === 'boolean') this.mascotFollowPointer.set(follow.value)
    } catch (error) {
      logger.warn('mascot prefs restore failed', { error: stringify(error) })
    }
  }

  setMascotUiState = (key: 'mascot.autoTour' | 'mascot.followPointer', value: boolean): void => {
    if (key === 'mascot.autoTour') this.mascotAutoTour.set(value)
    else this.mascotFollowPointer.set(value)
    void this.core
      .request('uiState.set', { key, value })
      .catch((error: unknown) => logger.warn('mascot pref save failed', { error: stringify(error) }))
  }

  async refreshDrafts(): Promise<void> {
    try {
      const result = await this.core.request<{ value: unknown }>('uiState.get', { key: 'conversation.drafts' })
      const value = result.value
      if (value === null || typeof value !== 'object') return
      const drafts = new Map<string, string>()
      for (const [threadId, text] of Object.entries(value)) {
        if (typeof text === 'string' && text !== '') drafts.set(threadId, text)
      }
      this.#drafts.set(drafts)
    } catch (error) {
      logger.warn('draft restore failed', { error: stringify(error) })
    }
  }

  async refreshPreferences(): Promise<void> {
    try {
      this.applyPreferences(await this.core.request<Preferences>('prefs.get'))
    } catch (error) {
      this.error.set(`preferences: ${stringify(error)}`)
    }
  }

  applyPreferences(preferences: Preferences): void {
    this.preferences.set(preferences)
    setColorScheme(preferences.theme)
  }

  /** 写偏好：主题立刻生效，其余交给宿主（nsh host 目前只在内存里保留）。 */
  async updatePreferences(patch: PreferencesPatch): Promise<void> {
    try {
      this.applyPreferences(await this.core.request<Preferences>('prefs.update', { patch }))
    } catch (error) {
      this.error.set(`偏好保存失败：${stringify(error)}`)
    }
  }

  async setApiKey(provider: string, apiKey: string): Promise<void> {
    try {
      await this.core.request('models.setApiKey', { provider, apiKey })
      await Promise.allSettled([this.refreshProviders(), this.refreshModels()])
      this.error.set(null)
    } catch (error) {
      this.error.set(`保存失败：${stringify(error)}`)
    }
  }

  async clearApiKey(provider: string): Promise<void> {
    try {
      await this.core.request('models.clearApiKey', { provider })
      await Promise.allSettled([this.refreshProviders(), this.refreshModels()])
    } catch (error) {
      this.error.set(`清除失败：${stringify(error)}`)
    }
  }

  async logout(provider: string): Promise<void> {
    try {
      await this.core.request('models.logout', { provider })
      await this.refreshProviders()
    } catch (error) {
      this.error.set(`退出失败：${stringify(error)}`)
    }
  }

  /** 模型在输入框里显不显示：写 preferences.modelPicker.hiddenModels，与 models.setEnabled 不是一件事。 */
  async setModelVisibility(alias: string, visible: boolean): Promise<void> {
    const hidden = new Set(this.preferences()?.modelPicker.hiddenModels ?? [])
    if (visible) hidden.delete(alias)
    else hidden.add(alias)
    await this.updatePreferences({ modelPicker: { hiddenModels: [...hidden].sort() } })
  }

  async setModelEnabled(provider: string, model: string, enabled: boolean): Promise<void> {
    try {
      await this.core.request('models.setEnabled', { model: { provider, id: model }, enabled })
      await this.refreshModels()
    } catch (error) {
      this.error.set(`模型开关失败：${stringify(error)}`)
    }
  }

  /** 切到哪个面；对话打开时优先显示对话（会话本身就是那一面）。 */
  navigate(surface: Surface): void {
    this.surface.set(surface)
    if (surface !== 'home' && this.activeThreadId() !== null) {
      this.#disposeSession()
      this.activeThreadId.set(null)
      this.session.set(null)
    }
    if (surface === 'review') this.#ensureReview()
    if (surface === 'automations') this.#ensureAutomations()
    if (surface === 'files') this.#ensureFiles()
    if (surface === 'usage') this.ensureUsage()
  }

  ensureUsage(): void {
    if (this.usage() !== null) return
    const session = new UsageSession(this.core)
    this.usage.set(session)
    void session.start()
  }

  /** 代码审查整页（GitHub PR）：按工作区换一份，选中项与标签页由页面自己持有。 */
  ensurePr(workspaceId: string): PrSession {
    const held = this.pr()
    if (held !== null) {
      held.setWorkspace(workspaceId)
      return held
    }
    const session = new PrSession(this.core)
    session.setWorkspace(workspaceId)
    this.pr.set(session)
    return session
  }

  ensureArchived(): ArchivedSession {
    const held = this.archived()
    if (held !== null) return held
    const session = new ArchivedSession(this.core)
    this.archived.set(session)
    return session
  }

  ensurePolicyGrants(): PolicyGrantsSession {
    const held = this.policyGrants()
    if (held !== null) return held
    const session = new PolicyGrantsSession(this.core)
    this.policyGrants.set(session)
    return session
  }

  ensureWorkBuddy(): WorkBuddySession {
    const held = this.workbuddy()
    if (held !== null) return held
    const session = new WorkBuddySession(this.core)
    this.workbuddy.set(session)
    return session
  }

  ensureMcp(): McpSession {
    const held = this.mcp()
    if (held !== null) return held
    const session = new McpSession(this.core)
    this.mcp.set(session)
    return session
  }

  ensureSkills(): SkillsSession {
    const held = this.skills()
    if (held !== null) return held
    const session = new SkillsSession(this.core)
    this.skills.set(session)
    return session
  }

  ensureModelRoles(): ModelRolesSession {
    const held = this.modelRoles()
    if (held !== null) return held
    const session = new ModelRolesSession(this.core)
    this.modelRoles.set(session)
    return session
  }

  ensurePython(): PythonSession {
    const held = this.python()
    if (held !== null) return held
    const session = new PythonSession(this.core)
    this.python.set(session)
    return session
  }

  ensureStorage(): StorageSession {
    const held = this.storage()
    if (held !== null) return held
    const session = new StorageSession(this.core)
    this.storage.set(session)
    return session
  }

  /** 记忆 / 个性化 / 电脑控制三页共用一个会话；目录由页面挂载时自己拉。 */
  ensureAgentSettings(): AgentSettingsSession {
    const held = this.agentSettings()
    if (held !== null) return held
    const session = new AgentSettingsSession(this.core)
    this.agentSettings.set(session)
    return session
  }

  toggleDock = (): void => {
    const next = !this.dockOpen()
    this.dockOpen.set(next)
    if (next) {
      /* 再打开时回到上次那一格；一格格都没开过就落在启动器上，让用户自己挑。 */
      if (this.dockPanes().length > 0) this.openDockPanel(this.dockPanel())
    } else this.dockFullscreen.set(false)
  }

  /** 全屏：坞铺满主列那一格（标签条右让位同时收回）。收起时作废。 */
  toggleDockFullscreen = (): void => {
    if (!this.dockOpen()) return
    this.dockFullscreen.update((full) => !full)
  }

  openDockPanel = (panel: DockPaneId): void => {
    this.dockPanel.set(panel)
    this.dockPanes.update((held) => (held.includes(panel) ? held : [...held, panel]))
    this.dockOpen.set(true)
    if (panel === 'files') this.#ensureFiles()
    if (panel === 'review') this.#ensureReview()
  }

  /**
   * 在树里点了一个文件：预览是**另一个格**（DOM 的 files.viewer，`offer: false` 的标签组），
   * 开成「文件预览」标签并选中它 —— 目录树那一格保持原样，两个标签并排。
   */
  openFilePreview = (path: string): void => {
    void this.files()?.openFile(path)
    this.dockPanel.set('files.viewer')
    this.dockPanes.update((held) => (held.includes('files.viewer') ? held : [...held, 'files.viewer']))
    this.dockOpen.set(true)
    this.#ensureFiles()
  }

  /** 关一格：关掉最后一格就退回启动器（坞本身还开着）。 */
  closeDockPane = (panel: DockPaneId): void => {
    const held = this.dockPanes().filter((id) => id !== panel)
    this.dockPanes.set(held)
    if (held.length === 0) {
      this.dockFullscreen.set(false)
      return
    }
    if (this.dockPanel() === panel) this.dockPanel.set(held[held.length - 1] ?? 'files')
  }

  #ensureFiles(): void {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    const held = this.files()
    if (held !== null) {
      held.setWorkspace(workspace.id)
      return
    }
    const session = new FilesSession(this.core, workspace.id)
    this.files.set(session)
    void session.start()
  }

  #ensureAutomations(): void {
    if (this.automations() !== null) return
    const session = new AutomationsSession(this.core)
    this.automations.set(session)
    void session.start()
  }

  #ensureReview(): void {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    const held = this.review()
    if (held !== null) {
      held.setWorkspace(workspace.id)
      return
    }
    const session = new ReviewSession(this.core, workspace.id)
    this.review.set(session)
    void session.start()
  }

  currentWorkspace = (): WorkspaceRow | null => {
    const active = this.activeWorkspaceId()
    if (active !== null) {
      const found = this.workspaces().find((workspace) => workspace.id === active)
      if (found !== undefined) return found
    }
    return this.workspaces()[0] ?? null
  }

  selectWorkspace = (workspaceId: string): void => {
    this.activeWorkspaceId.set(workspaceId)
    this.review()?.setWorkspace(workspaceId)
    this.files()?.setWorkspace(workspaceId)
  }

  openAddWorkspace = (): void => this.addWorkspaceOpen.set(true)

  closeAddWorkspace = (): void => this.addWorkspaceOpen.set(false)

  /** 添加项目：Core 判存在与去重；成功后切到它。 */
  async addWorkspace(path: string): Promise<void> {
    try {
      const workspace = await this.core.request<WorkspaceRow>('workspaces.add', { path })
      this.addWorkspaceOpen.set(false)
      await this.refreshWorkspaces()
      this.selectWorkspace(workspace.id)
      this.error.set(null)
    } catch (error) {
      this.error.set(`添加项目失败：${stringify(error)}`)
    }
  }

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

  async renameThread(threadId: string, title: string): Promise<void> {
    try {
      await this.core.request('threads.rename', { threadId, title })
      await this.refreshThreads()
    } catch (error) {
      this.error.set(`重命名失败：${stringify(error)}`)
    }
  }

  async setThreadPinned(threadId: string, pinned: boolean): Promise<void> {
    try {
      await this.core.request('threads.setPinned', { threadId, pinned })
      await this.refreshThreads()
    } catch (error) {
      this.error.set(`置顶失败：${stringify(error)}`)
    }
  }

  async archiveThread(threadId: string): Promise<void> {
    try {
      await this.core.request('threads.setArchived', { threadId, archived: true })
      if (this.activeThreadId() === threadId) await this.closeThread()
      await this.refreshThreads()
    } catch (error) {
      this.error.set(`归档失败：${stringify(error)}`)
    }
  }

  async deleteThread(threadId: string): Promise<void> {
    try {
      await this.core.request('threads.delete', { threadId })
      if (this.activeThreadId() === threadId) await this.closeThread()
      await this.refreshThreads()
    } catch (error) {
      this.error.set(`删除失败：${stringify(error)}`)
    }
  }

  async openThread(threadId: string): Promise<void> {
    if (this.activeThreadId() === threadId) return
    this.#disposeSession()
    this.activeThreadId.set(threadId)
    const thread = this.threads().find((row) => row.id === threadId)
    if (thread !== undefined) this.activeWorkspaceId.set(thread.workspaceId)
    const session = new ThreadSession(this.core, threadId, logger)
    this.session.set(session)
    await session.start()
  }

  async closeThread(): Promise<void> {
    this.#disposeSession()
    this.activeThreadId.set(null)
    this.session.set(null)
    this.surface.set('home')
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
    void this.core
      .request('uiState.set', { key: 'conversation.drafts', value: Object.fromEntries(next) })
      .catch((error: unknown) => logger.warn('draft save failed', { error: stringify(error) }))
  }

  #disposeSession(): void {
    this.session()?.dispose()
  }
}

function stringify(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
