import { AgentSettingsSession } from '@poietica/feature-agent-settings/ui-nsh/session'
import type { AutomationOpenRequest } from '@poietica/feature-automations/ui-nsh'
import { AutomationsSession } from '@poietica/feature-automations/ui-nsh/session'
import { DEFAULT_SCHEDULE, localTimeZone } from '@poietica/feature-automations/ui-nsh/view'
import {
  type ControlsPayload,
  type PaletteMcpServer,
  type PaletteSkill,
  postureOfControl,
  type SessionConfigControl,
  sessionConfigControlsOf,
} from '@poietica/feature-composer/ui-nsh'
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
import { Clipboard, setColorScheme, signal } from 'nsh'
import { NativeDialog } from 'poietica-native'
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
  readonly pendingInteraction?: string | null
  readonly origin?: string
  readonly posture?: string
  readonly sessionId?: string | null
  readonly hasSession: boolean
}

/** 页面级一句话提示（原版 banners 的轻形状）：成功/失败各有语气，自己走。 */
export interface AppNotice {
  readonly id: number
  readonly text: string
  readonly tone?: 'success' | 'error'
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
  /** 第一次 `models.providers` 成功回来之前，UI 不能把「空表」当成「没有配置服务商」。 */
  readonly providersLoaded = signal(false)
  readonly workspaces = signal<readonly WorkspaceRow[]>([])
  readonly models = signal<readonly ModelRow[]>([])
  readonly defaultModel = signal<{ readonly provider: string; readonly id: string } | null>(null)
  readonly preferences = signal<Preferences | null>(null)
  readonly error = signal<string | null>(null)
  readonly notice = signal<AppNotice | null>(null)
  /** 跑完但还没点开看的对话（侧栏绿点）；打开即消，Core 重启后重新积累。 */
  readonly doneUnread = signal<ReadonlySet<string>>(new Set())
  /** 对话页头「创建定时任务」交给自动化页的一次预填打开请求。 */
  readonly automationRequest = signal<AutomationOpenRequest | null>(null)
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
  /** 入口页的控件表（还没有对话）：`controls.draft` 读一次，改选择走 `controls.setDraft`。 */
  readonly draftControls = signal<readonly SessionConfigControl[]>([])
  readonly draftControlsPending = signal(true)
  /** 当前工作区的分支名（不是 git 仓库 / 读不到就 null，那枚 chip 整个不画）。 */
  readonly branch = signal<string | null>(null)
  /** 本地分支表（分支弹层的名单；打开弹层时再刷一次）。 */
  readonly branches = signal<readonly string[]>([])
  /** 加号面板的「技能」与「MCP」组（名册另存两份轻表，面板只读这两格）。 */
  readonly paletteSkills = signal<readonly PaletteSkill[]>([])
  readonly paletteMcp = signal<readonly PaletteMcpServer[]>([])
  /* 每条线程的输入草稿：进程内保留，换回来时接着写（持久化随 M5 的 hostd）。 */
  readonly #drafts = signal<ReadonlyMap<string, string>>(new Map())
  readonly #unsubscribes: (() => void)[] = []
  #noticeSeq = 0
  #automationRequestSeq = 0
  #startedAt = Date.now()
  #threadsLoaded = false
  #startupLogged = false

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
      /* 模型目录或默认意图变了：入口页的控件表重读一次。 */
      this.core.on('controls.draftChanged', () => void this.refreshDraftControls()),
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
      this.refreshDraftControls(),
      this.refreshBranch(),
      this.refreshPaletteToolkit(),
    ])
  }

  /**
   * 入口页的控件表：`controls.draft` 读一次（不开会话）。读失败保留上一份 —— 表是「最近一次真值」。
   * 表变了（`controls.draftChanged`）由订阅再读一次。
   */
  async refreshDraftControls(): Promise<void> {
    try {
      const controls = await this.core.request<ControlsPayload>('controls.draft', {
        model: null,
        thinking: null,
        posture: null,
      })
      this.draftControls.set(sessionConfigControlsOf(controls))
      this.draftControlsPending.set(false)
    } catch (error) {
      this.draftControlsPending.set(false)
      logger.warn('draft controls read failed', { error: stringify(error) })
    }
  }

  /**
   * 加号面板的技能与 MCP 名册：读 `skills.list` 与 `mcp.list` / `mcp.status`，换成面板要的轻形状。
   * 名册按工作区分层（技能有项目级），所以跟着工作区切换重读。
   */
  async refreshPaletteToolkit(): Promise<void> {
    try {
      const [skills, servers, statuses] = await Promise.all([
        this.core.request<{ skills: readonly { name: string; description: string; enabled: boolean }[] }>(
          'skills.list',
          {},
        ),
        this.core.request<{ servers: readonly { name: string }[] }>('mcp.list'),
        this.core.request<{
          servers: readonly { name: string; state: string; toolCount: number; error: string | null }[]
        }>('mcp.status'),
      ])
      this.paletteSkills.set(
        skills.skills
          .filter((skill) => skill.enabled)
          .map((skill) => ({ name: skill.name, description: skill.description })),
      )
      const byName = new Map(statuses.servers.map((status) => [status.name, status]))
      this.paletteMcp.set(
        servers.servers.map((server) => ({
          name: server.name,
          detail: mcpDetailOf(byName.get(server.name)),
        })),
      )
    } catch (error) {
      logger.warn('palette toolkit read failed', { error: stringify(error) })
    }
  }

  /** 当前工作区的分支名：不是 git 仓库 / 读不到就 null（那枚 chip 整个不画）。 */
  async refreshBranch(): Promise<void> {
    const workspace = this.currentWorkspace()
    if (workspace === null) {
      this.branch.set(null)
      this.branches.set([])
      return
    }
    try {
      const [status, listing] = await Promise.all([
        this.core.request<{ isRepo: boolean; branch: string | null }>('git.status', { workspaceId: workspace.id }),
        this.core.request<{ current: string | null; branches: readonly { name: string }[] }>('git.branches', {
          workspaceId: workspace.id,
        }),
      ])
      this.branch.set(status.isRepo ? status.branch : null)
      this.branches.set(status.isRepo ? listing.branches.map((branch) => branch.name) : [])
    } catch (error) {
      this.branch.set(null)
      this.branches.set([])
      logger.warn('git status read failed', { error: stringify(error) })
    }
  }

  /** 切分支：git 成功才算数，成功后重读状态（失败交给应用级错误条）。 */
  async switchBranch(branch: string): Promise<void> {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    try {
      await this.core.request('git.switchBranch', { workspaceId: workspace.id, branch })
      await this.refreshBranch()
    } catch (error) {
      this.error.set(`切换分支失败：${stringify(error)}`)
    }
  }

  /** 新建并检出：同名 git 会拒（branch_exists），失败交给错误条。 */
  async createBranch(branch: string): Promise<void> {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    try {
      await this.core.request('git.createBranch', { workspaceId: workspace.id, branch })
      await this.refreshBranch()
    } catch (error) {
      this.error.set(`新建分支失败：${stringify(error)}`)
    }
  }

  /**
   * 入口页点了模型 / 档位 / 批准方式 / 计划 / 目标：把改动写成「新对话默认」意图（`controls.setDraft`），
   * 再把表读回来。模型 / 思考 / 批准方式跨会话持久；计划与目标只落这一份草稿表（发送时由 ThreadInit 带）。
   */
  async selectDraftControl(controlId: string, value: string): Promise<void> {
    try {
      if (controlId === 'model') {
        const at = value.indexOf('/')
        if (at > 0) {
          await this.core.request('controls.setDraft', {
            model: { provider: value.slice(0, at), id: value.slice(at + 1) },
          })
        }
        await this.refreshDraftControls()
        return
      }
      if (controlId === 'thought') {
        await this.core.request('controls.setDraft', { model: null, thinking: value })
        await this.refreshDraftControls()
        return
      }
      if (controlId === 'permission') {
        /* 胶囊给的是产品值（manual / yolo / auto）；入口页把它当默认意图记在本地，发送时随 ThreadInit 带。 */
        const posture = postureOfControl(value)
        if (posture !== undefined) {
          this.draftControls.update((held) =>
            held.map((control) => (control.id === 'permission' ? { ...control, current: value } : control)),
          )
        }
        return
      }
      /* 计划 / 目标：只改这一份草稿表（下一句发送时生效）。 */
      this.draftControls.update((held) =>
        held.map((control) => (control.id === controlId ? { ...control, current: value } : control)),
      )
    } catch (error) {
      this.error.set(`控件更新失败：${stringify(error)}`)
    }
  }

  async refreshThreads(): Promise<void> {
    try {
      /* 侧栏的「隐藏 / 全部 / 只看已归档」在本地切换，一次拿全才能切档不掉行（原版按档换查询）。 */
      const result = await this.core.request<{ threads: ThreadRow[] }>('threads.list', { includeArchived: true })
      const before = new Map(this.threads().map((thread) => [thread.id, thread.state]))
      const finished = result.threads
        .filter((thread) => {
          const was = before.get(thread.id)
          return (
            thread.id !== this.activeThreadId() && (was === 'running' || was === 'awaiting') && thread.state === 'idle'
          )
        })
        .map((thread) => thread.id)
      this.threads.set(result.threads)
      this.#threadsLoaded = true
      if (finished.length > 0) this.doneUnread.update((held) => new Set([...held, ...finished]))
      this.error.set(null)
      this.#logStartupReady()
    } catch (error) {
      this.error.set(`threads: ${stringify(error)}`)
    }
  }

  async refreshProviders(): Promise<void> {
    try {
      const result = await this.core.request<{ providers: ProviderRow[] }>('models.providers')
      this.providers.set(result.providers)
      this.providersLoaded.set(true)
      this.#logStartupReady()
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
    void this.refreshBranch()
    void this.refreshPaletteToolkit()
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

  /** 组头「新建对话」：先切到那个项目，再回入口页；不预先铸一条空线程（同原版 newThread）。 */
  newThreadIn = (workspaceId: string): void => {
    this.selectWorkspace(workspaceId)
    void this.closeThread()
  }

  /** 删除项目：移除记录与其中对话，不动磁盘文件夹；当前页属于它就先回入口页。 */
  async removeWorkspace(workspaceId: string): Promise<void> {
    const current = this.activeThread()
    if (current?.workspaceId === workspaceId || this.activeWorkspaceId() === workspaceId) {
      await this.closeThread()
    }
    try {
      await this.core.request('workspaces.remove', { workspaceId })
      if (this.activeWorkspaceId() === workspaceId) this.activeWorkspaceId.set(null)
      await Promise.all([this.refreshWorkspaces(), this.refreshThreads()])
      this.error.set(null)
    } catch (error) {
      this.error.set(`删除项目失败：${stringify(error)}`)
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

  /** 一句话提示：同一时刻只挂一条，新的顶掉旧的就从 Banner 自己走。 */
  notify(text: string, tone?: 'success' | 'error'): void {
    this.#noticeSeq += 1
    this.notice.set({ id: this.#noticeSeq, text, ...(tone === undefined ? {} : { tone }) })
  }

  /** 分享这一条：Core 用 omp /share 生成加密快照链接，生成后进剪贴板。 */
  async shareThread(threadId: string): Promise<void> {
    const thread = this.threads().find((row) => row.id === threadId)
    if (thread === undefined) return
    if (thread.hasSession !== true) {
      this.notify('对话还没有内容，先把第一句话说出去')
      return
    }
    try {
      const result = await this.core.request<{ url: string; truncated: boolean }>('threads.share', { threadId })
      await Clipboard.writeText(result.url)
      this.notify(result.truncated ? '会话链接已复制（内容较大，分享时已裁掉部分内容）' : '会话链接已复制', 'success')
    } catch (error) {
      logger.warn('thread share failed', { threadId, error: stringify(error) })
      this.notify(`分享会话失败：${stringify(error)}`, 'error')
    }
  }

  /** 导出会话为 Markdown：系统保存框（TSX 没有保存路径 API，走 poietica-native 的一行转发），写文件交 Core。 */
  async exportThread(threadId: string): Promise<void> {
    const thread = this.threads().find((row) => row.id === threadId)
    if (thread === undefined) return
    let targetPath: string | null
    try {
      targetPath = await NativeDialog.pickMarkdownPath('导出会话', markdownFileName(thread.title))
    } catch (error) {
      logger.warn('export thread: save dialog failed', { threadId, error: stringify(error) })
      this.notify(`打开保存对话框失败：${stringify(error)}`, 'error')
      return
    }
    if (targetPath === null) return
    try {
      await this.core.request('threads.export', { threadId, format: 'markdown', targetPath })
      this.notify('已导出', 'success')
    } catch (error) {
      logger.warn('export thread failed', { threadId, error: stringify(error) })
      this.notify(`导出会话失败：${stringify(error)}`, 'error')
    }
  }

  /** 复制 omp 签发的 Session ID（omp --resume <id> 认它）。 */
  async copySessionId(threadId: string): Promise<void> {
    const thread = this.threads().find((row) => row.id === threadId)
    const sessionId = thread?.sessionId ?? null
    if (sessionId === null || sessionId === '') {
      this.notify('这条对话还没有 Session ID，先发一句话')
      return
    }
    try {
      await Clipboard.writeText(sessionId)
      this.notify('Session ID 已复制', 'success')
    } catch (error) {
      logger.warn('session id copy failed', { threadId, error: stringify(error) })
      this.notify('复制失败，请重试', 'error')
    }
  }

  /** 从这条对话派生一个定时任务草稿（照原版 prefillFromThread），再切到自动化页的编辑器。 */
  async createAutomationFromThread(threadId: string): Promise<void> {
    const thread = this.threads().find((row) => row.id === threadId)
    if (thread === undefined) return
    const prompt = await this.#firstUserPrompt(threadId)
    this.#automationRequestSeq += 1
    this.automationRequest.set({
      id: this.#automationRequestSeq,
      draft: {
        title: thread.title === '' ? '未命名定时任务' : thread.title.slice(0, 80),
        prompt: prompt ?? '',
        schedule: { cron: DEFAULT_SCHEDULE, at: null, timeZone: localTimeZone() },
        workspaceId: thread.workspaceId,
        posture: postureOf(thread.posture),
        model: null,
        thinking: null,
        threadMode: 'new',
        threadId: null,
        notify: 'attention',
        catchUp: true,
      },
    })
    this.navigate('automations')
  }

  /** 读首条用户消息：最多往前翻 10 页，读不到就写空串（预填失败不挡编辑器打开）。 */
  async #firstUserPrompt(threadId: string): Promise<string | null> {
    const args = { threadId, agentId: 'main' }
    let subscribed = false
    try {
      const first = await this.core.request<{ page: TimelinePageLike }>('timeline.subscribe', args)
      subscribed = true
      let page = first.page
      for (let turn = 0; turn < 10; turn += 1) {
        const prompt = promptIn(page.items)
        if (prompt !== null || page.hasMoreOlder !== true) return prompt
        const beforeTurnId = firstTurnIdOf(page.items)
        if (beforeTurnId === undefined) return null
        const older = await this.core.request<{ page: TimelinePageLike }>('timeline.page', {
          ...args,
          beforeTurnId,
        })
        page = older.page
      }
    } catch (error) {
      logger.warn('automation prefill: first user prompt failed', { threadId, error: stringify(error) })
    } finally {
      if (subscribed) {
        try {
          await this.core.request('timeline.unsubscribe', args)
        } catch (error) {
          logger.warn('automation prefill: timeline unsubscribe failed', { threadId, error: stringify(error) })
        }
      }
    }
    return null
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
    this.doneUnread.update((held) => {
      if (!held.has(threadId)) return held
      return new Set([...held].filter((id) => id !== threadId))
    })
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

  /** 启动后首次同时拿到线程表与服务商表时记一行，给启动性能对比留一份现场（只记一次）。 */
  #logStartupReady(): void {
    if (this.#startupLogged || !this.#threadsLoaded || !this.providersLoaded()) return
    this.#startupLogged = true
    logger.info('startup data ready', {
      durationMs: Date.now() - this.#startedAt,
      threads: this.threads().length,
      providers: this.providers().length,
    })
  }

  #disposeSession(): void {
    this.session()?.dispose()
  }
}

interface TimelinePageLike {
  readonly items: readonly unknown[]
  readonly hasMoreOlder?: boolean
}

function promptIn(items: readonly unknown[]): string | null {
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as { kind?: unknown; origin?: unknown; prompt?: unknown }
    if (record.kind !== 'turn') continue
    const origin = record.origin
    const kind = typeof origin === 'object' && origin !== null ? (origin as { kind?: unknown }).kind : undefined
    if ((kind === undefined || kind === 'user') && typeof record.prompt === 'string' && record.prompt.trim() !== '') {
      return record.prompt
    }
  }
  return null
}

function firstTurnIdOf(items: readonly unknown[]): string | undefined {
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as { kind?: unknown; turnId?: unknown }
    if (record.kind === 'turn' && typeof record.turnId === 'string') return record.turnId
  }
  return undefined
}

function postureOf(value: string | undefined): 'ask' | 'auto-edit' | 'full-access' {
  return value === 'ask' || value === 'full-access' ? value : 'auto-edit'
}

/** 保存框的默认文件名：Windows 文件名里不能出现的字符换成下划线，空标题退「对话」。 */
function markdownFileName(title: string): string {
  const base =
    title
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim()
      .slice(0, 80) || '对话'
  return `${base}.md`
}

function stringify(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** MCP 状态说人话：连没连上与有几个工具是两格话，不让人从数字反推状态（照 DOM 版 mcpDetail）。 */
function mcpDetailOf(status: { state: string; toolCount: number; error: string | null } | undefined): string {
  if (status === undefined) return '未连接'
  switch (status.state) {
    case 'connected':
      return status.toolCount === 0 ? '已连接 · 暂无工具' : `已连接 · ${status.toolCount} 个工具`
    case 'connecting':
      return '连接中'
    case 'failed':
      return status.error === null ? '起不来' : `起不来：${status.error}`
    default:
      return '未连接'
  }
}
