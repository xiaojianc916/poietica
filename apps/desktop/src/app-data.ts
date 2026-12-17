import { AgentSettingsSession } from '@poietica/feature-agent-settings/ui-nsh/session'
import {
  bytesToBase64,
  collectDraftAttachmentIds,
  type DraftAttachmentView,
  dropMissingDraftAttachments,
  fileUriToPath,
  hydrateDraftAttachmentPreviews,
  MAX_DRAFT_ATTACHMENT_BYTES,
  parseDraftAttachments,
  serializeDraftAttachments,
} from '@poietica/feature-attachments/ui-nsh'
import type { AutomationOpenRequest } from '@poietica/feature-automations/ui-nsh'
import { AutomationsSession } from '@poietica/feature-automations/ui-nsh/session'
import { DEFAULT_SCHEDULE, localTimeZone } from '@poietica/feature-automations/ui-nsh/view'
import { deliverPickedElement, type PickedElementView } from '@poietica/feature-browser/ui-nsh/pick'
import {
  type ComposerCommand,
  type ComposerPastedFile,
  type ControlsPayload,
  findCommand,
  GOAL_CONTROL_ID,
  GOAL_ENABLED,
  type PaletteMcpServer,
  type PaletteSkill,
  PLAN_CONTROL_ID,
  PLAN_ENABLED,
  postureOfControl,
  type SessionConfigControl,
  sessionConfigControlsOf,
} from '@poietica/feature-composer/ui-nsh'
import {
  availableCommands,
  type CommandContext,
  type CommandEffect,
  type CommandOutputTone,
  type CommandPlace,
  decideSlash,
  type NativeAction,
  pickChoice,
  planValueOf,
  SideSession,
  type SlashCommandWire,
  type StatusGitData,
  ThreadSession,
  type TurnChangesView,
  type TurnRewindPreview,
} from '@poietica/feature-conversation/ui-nsh'
import { ArchivedSession } from '@poietica/feature-conversation/ui-nsh/archived'
import { SkillsSession } from '@poietica/feature-extensions/ui-nsh'
import { McpSession } from '@poietica/feature-extensions/ui-nsh/mcp'
import { FilesSession } from '@poietica/feature-files/ui-nsh/session'
import {
  type CaptureRect,
  captureAreaOf,
  exportFileNameOf,
  type IntelligentUiState,
  type StandaloneInput,
  standaloneHtml,
} from '@poietica/feature-intelligent-ui/ui-nsh'
import { ModelRolesSession } from '@poietica/feature-models/ui-nsh/roles'
import { ModelsSession } from '@poietica/feature-models/ui-nsh/session'
import { StorageSession } from '@poietica/feature-platform/ui-nsh/storage'
import { PolicyGrantsSession } from '@poietica/feature-policy/ui-nsh'
import type { Preferences, PreferencesPatch } from '@poietica/feature-preferences/contract'
import { PythonSession } from '@poietica/feature-python/ui-nsh'
import { PrSession } from '@poietica/feature-review/ui-nsh/pr'
import { ReviewSession } from '@poietica/feature-review/ui-nsh/session'
import { UsageSession } from '@poietica/feature-usage/ui-nsh/session'
import { WorkBuddySession } from '@poietica/feature-workbuddy/ui-nsh'
import {
  deliverCurrentWorkspace,
  discardCurrentWorkspace,
  isolateCurrentWorkspace,
  type WorkspaceCommandHost,
} from '@poietica/feature-workspaces/ui-nsh/commands'
import { Clipboard, Picker, setColorScheme, signal } from 'nsh'
import { Window } from 'nsh/desktop'
import { NativeCapture, NativeDialog, NativeShell } from 'poietica-native'
import { commandNoticeOf } from './host/command-output'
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
export type SubagentPaneId = `subagent:${string}`
export type DockPaneId = 'auxiliary' | 'files' | 'review' | 'terminal' | 'browser' | 'files.viewer' | SubagentPaneId

/** 右坞「子代理」组里的一个标签：通道号、标题与类型名（脸的机身色只认类型名）。 */
export interface SubagentTab {
  readonly agentId: string
  readonly title: string
  readonly type: string
}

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
export type AppNoticeTone = 'success' | 'error' | 'warning' | 'info'

export interface AppNoticeAction {
  readonly label: string
  readonly run: () => void
}

export interface AppNotice {
  readonly id: number
  readonly text: string
  readonly tone?: AppNoticeTone
  readonly actions?: readonly AppNoticeAction[]
  readonly holdMs?: number
}

const NOTICE_HOLD_MS: Readonly<Record<AppNoticeTone, number>> = {
  info: 4_000,
  success: 4_000,
  warning: 5_000,
  error: 6_000,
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
  /** local = 用户自己的目录；isolated = 独立 worktree，可交付或丢弃。 */
  readonly mode?: 'local' | 'isolated'
}

/** 入口页草稿还没有线程号：附件先挂在这把固定键上，铸出线程并投递成功后清空。 */
export const HOME_ATTACHMENT_KEY = '@home'

/** 一条对话自己的右坞状态（原版 LayoutService 的 DockPaneSet）。 */
interface ThreadDock {
  readonly open: boolean
  readonly panes: readonly DockPaneId[]
  readonly panel: DockPaneId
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
  /** 设置「技能」页右坞的开合（按页分账；换页 / 退出再回来保留本页状态）。 */
  readonly skillsDockOpen = signal(false)
  /**
   * 坞里**已开**的格（与 DOM 的 paneSet.ids 同一份语义）：空数组 = 启动器。
   * 早先只有一个 dockPanel，所以「关掉最后一格」退不回启动器 —— 那正是坞该有的形状。
   */
  readonly dockPanes = signal<readonly DockPaneId[]>([])
  readonly dockPanel = signal<DockPaneId>('files')
  /** 右坞按对话分账（原版 LayoutService 的 panes.byOwner）：每条对话记自己的开合、格清单与选中格。 */
  readonly #dockByThread = new Map<string, ThreadDock>()
  /** 每条对话右坞里开着的子代理标签（原版 SubagentTabsStore 的按对话分账）。 */
  readonly subagentTabs = signal<ReadonlyMap<string, readonly SubagentTab[]>>(new Map())
  /** 右坞全屏（瞬时态，不落盘）：坞铺满主列，标签条右让位收回。 */
  readonly dockFullscreen = signal(false)
  readonly mascotAutoTour = signal(true)
  readonly mascotFollowPointer = signal(true)
  readonly keymap = signal<Readonly<Record<string, string | null>>>({})
  /** 入口页的命令目录（commands.catalog）：还没有对话时斜杠面板与命令清单读它。 */
  readonly commandCatalog = signal<readonly SlashCommandWire[]>([])
  /** `/context` 请求打开上下文用量面板的序号。 */
  readonly contextOpenRequest = signal(0)
  /** `/model`、`/effort` 请求打开模型选择器及其页签的序号。 */
  readonly controlsOpenRequest = signal<{ readonly seq: number; readonly pane: 'level' | 'model' } | null>(null)
  /** `/share` 的确认弹窗目标对话号。 */
  readonly pendingShareThreadId = signal<string | null>(null)
  /** 正在按对话内容生成标题的那条对话（不带标题的 `/rename`）。 */
  readonly titlingThreadId = signal<string | null>(null)
  readonly activeThreadId = signal<string | null>(null)
  readonly session = signal<ThreadSession | null>(null)
  /** 右坞「辅助对话」的账：按对话分账，跨对话切换保留；随 Core 重启原样保留、靠 reloadLoaded 重读。 */
  readonly side: SideSession
  /** 「聚焦输入框」的请求序号：入口页与对话页各有一只 Composer，谁挂着谁响应。 */
  readonly composerFocus = signal(0)
  /** 「重命名对话」的请求序号：对话页标题栏进入就地编辑态。 */
  readonly renameRequest = signal(0)
  /** `review.commit` 快捷键：打开审查坞的提交菜单并聚焦提交信息。 */
  readonly reviewCommitRequest = signal(0)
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
  readonly modelsPage = signal<ModelsSession | null>(null)
  readonly skills = signal<SkillsSession | null>(null)
  readonly mcp = signal<McpSession | null>(null)
  readonly workbuddy = signal<WorkBuddySession | null>(null)
  /** 入口页的控件表（还没有对话）：`controls.draft` 读一次，改选择走 `controls.setDraft`。 */
  readonly draftControls = signal<readonly SessionConfigControl[]>([])
  readonly draftControlsPending = signal(true)
  /** 批准方式的持久意图（uiState `conversation.permissionPosture`）：新对话与入口草稿的默认档。 */
  readonly postureIntent = signal<string | null>(null)
  /** 当前工作区的分支名（不是 git 仓库 / 读不到就 null，那枚 chip 整个不画）。 */
  readonly branch = signal<string | null>(null)
  /** 本地分支表（分支弹层的名单；打开弹层时再刷一次）。 */
  readonly branches = signal<readonly string[]>([])
  /** 状态条 Git 胶囊的事实（与审查面板同一份 git.review / git.status 读数；不是仓库为 null）。 */
  readonly gitFacts = signal<StatusGitData | null>(null)
  readonly gitBusy = signal(false)
  /** 当前对话每轮的文件改动账（review.turnChanges；撤销后刷新为 reverted）。 */
  readonly turnChanges = signal<readonly TurnChangesView[]>([])
  /** 加号面板的「技能」与「MCP」组（名册另存两份轻表，面板只读这两格）。 */
  readonly paletteSkills = signal<readonly PaletteSkill[]>([])
  readonly paletteMcp = signal<readonly PaletteMcpServer[]>([])
  /** 入口页正文草稿：浏览器拾取等外部写入口经修订号同步进输入框。 */
  readonly homeDraft = signal('')
  /** 外部改了当前输入卡正文（拾取写入 / 发送清空）时递增，Composer 据此重设编辑器内容。 */
  readonly draftRevision = signal(0)
  /* 每条线程的输入草稿：进程内保留，换回来时接着写（持久化随 M5 的 hostd）。 */
  readonly #drafts = signal<ReadonlyMap<string, string>>(new Map())
  /** 每条线程（以及入口页 HOME_ATTACHMENT_KEY）未发送的附件；键在发送成功后删除。 */
  readonly draftAttachments = signal<ReadonlyMap<string, readonly DraftAttachmentView[]>>(new Map())
  /** 子代理自己的时间线会话：按对话#通道号索引，关闭标签 / 切对话 / 移除对话时释放。 */
  readonly #subagentSessions = new Map<string, ThreadSession>()
  /** 草稿附件引用登记（Core setOwnerRefs）：请求串行，改动合并在链尾用最新名单整体替换。 */
  #draftRefChain: Promise<void> = Promise.resolve()
  #draftRefsQueued = false
  readonly #unsubscribes: (() => void)[] = []
  #noticeSeq = 0
  #automationRequestSeq = 0
  #startedAt = Date.now()
  #threadsLoaded = false
  #startupLogged = false
  #branchSeq = 0
  #gitSeq = 0
  #turnChangesSeq = 0
  #watchedWorkspaceId: string | null = null
  #draftControlsSeq = 0
  #commandCatalogSeq = 0
  #controlsOpenSeq = 0
  #titlingBaseTitle = ''
  #titlingTimer: ReturnType<typeof setTimeout> | null = null

  constructor(dataRoot?: string) {
    this.core = new CoreClient({ dataRoot, log: logger })
    this.status = this.core.status
    this.version = this.core.version
    this.side = new SideSession(this.core)
  }

  get dataRoot(): string {
    return this.core.dataRoot
  }

  async start(): Promise<void> {
    this.#unsubscribes.push(
      this.core.on('core.ready', () => {
        /* Core 重启后 git.watch 的引用计数清零：重发一次 watch，再整份重读事实。 */
        this.#watchedWorkspaceId = null
        void this.refresh()
        if (this.activeThreadId() !== null) void this.refreshTurnChanges()
      }),
      this.core.on('review.turnChangesChanged', (params) => {
        const changed = params as { threadId?: string }
        if (changed.threadId !== undefined && changed.threadId === this.activeThreadId()) {
          void this.refreshTurnChanges(changed.threadId)
        }
      }),
      this.core.on('git.changed', (params) => {
        const changed = params as { workspaceId?: string }
        if (changed.workspaceId !== undefined && changed.workspaceId === this.currentWorkspace()?.id) {
          void this.refreshGitFacts()
        }
      }),
      this.core.on('threads.updated', () => void this.refreshThreads()),
      this.core.on('threads.removed', (params) => {
        const removed = params as { threadId?: string }
        if (removed.threadId !== undefined) this.side.forget(removed.threadId)
        if (removed.threadId !== undefined && removed.threadId === this.activeThreadId()) this.closeThread()
        void this.refreshThreads()
      }),
      this.core.on('workspaces.changed', () => void this.refreshWorkspaces()),
      this.core.on('skills.changed', () => void this.refreshPaletteToolkit()),
      this.core.on('mcp.statusChanged', () => void this.refreshPaletteToolkit()),
      this.core.on('models.changed', () => void Promise.allSettled([this.refreshProviders(), this.refreshModels()])),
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
    this.endTitling()
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    this.#disposeSubagentSessions()
    this.#disposeSession()
    this.side.dispose()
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
    this.modelsPage()?.dispose()
    this.skills()?.dispose()
    this.mcp()?.dispose()
    this.workbuddy()?.dispose()
    this.core.dispose()
  }

  async refresh(): Promise<void> {
    /* 自动化目录常驻读（侧栏「自动化」启用数徽标与对话里的工具卡都要它，不等打开设置那一面）。 */
    if (this.automations() === null) this.#ensureAutomations()
    else void this.automations()?.refresh()
    await Promise.allSettled([
      this.refreshThreads(),
      this.refreshProviders(),
      this.refreshWorkspaces(),
      this.refreshModels(),
      this.refreshPreferences(),
      this.refreshDrafts(),
      this.refreshDraftAttachments(),
      this.refreshMascot(),
      this.refreshKeymap(),
      this.refreshPostureIntent().then(() => this.refreshDraftControls()),
      this.refreshPaletteToolkit(),
    ])
  }

  /**
   * 入口页的控件表：`controls.draft` 读一次（不开会话）。读失败保留上一份 —— 表是「最近一次真值」。
   * 表变了（`controls.draftChanged`）由订阅再读一次。
   */
  async refreshPostureIntent(): Promise<void> {
    try {
      const result = await this.core.request<{ value: unknown }>('uiState.get', {
        key: 'conversation.permissionPosture',
      })
      if (typeof result.value === 'string' && result.value !== '') this.postureIntent.set(result.value)
    } catch (error) {
      logger.warn('permission posture restore failed', { error: stringify(error) })
    }
  }

  async refreshDraftControls(): Promise<void> {
    const seq = ++this.#draftControlsSeq
    try {
      const controls = await this.core.request<ControlsPayload>('controls.draft', {
        model: null,
        thinking: null,
        posture: postureOfControl(this.postureIntent() ?? '') ?? null,
      })
      if (seq !== this.#draftControlsSeq) return
      this.draftControls.set(sessionConfigControlsOf(controls))
      this.draftControlsPending.set(false)
    } catch (error) {
      if (seq !== this.#draftControlsSeq) return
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
    const seq = ++this.#branchSeq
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
      /* 连撕两次（换项目、名单刷新）时只认最后发出的那一次，旧应答晚到不许把新分支盖回去。 */
      if (seq !== this.#branchSeq || this.currentWorkspace()?.id !== workspace.id) return
      this.branch.set(status.isRepo ? status.branch : null)
      this.branches.set(status.isRepo ? listing.branches.map((branch) => branch.name) : [])
    } catch (error) {
      if (seq !== this.#branchSeq) return
      this.branch.set(null)
      this.branches.set([])
      logger.warn('git status read failed', { error: stringify(error) })
    }
  }

  /** 当前工作区的 Git 状态 + 改动清单 + 分支表：状态条 Git 胶囊与卡读这一份。 */
  async refreshGitFacts(): Promise<void> {
    const seq = ++this.#gitSeq
    const workspace = this.currentWorkspace()
    if (workspace === null) {
      this.gitFacts.set(null)
      return
    }
    try {
      const status = await this.core.request<{
        isRepo: boolean
        branch: string | null
        detachedAt: string | null
        upstream: string | null
        upstreamStat: { added: number; removed: number } | null
        staged: readonly unknown[]
        unstaged: readonly unknown[]
      }>('git.status', { workspaceId: workspace.id })
      if (seq !== this.#gitSeq || this.currentWorkspace()?.id !== workspace.id) return
      if (!status.isRepo) {
        this.gitFacts.set(null)
        return
      }
      const [review, listing] = await Promise.all([
        this.core.request<{ files: readonly { path: string; additions: number; deletions: number }[] }>('git.review', {
          workspaceId: workspace.id,
          base: 'HEAD',
        }),
        this.core.request<{ current: string | null; branches: readonly { name: string }[] }>('git.branches', {
          workspaceId: workspace.id,
        }),
      ])
      if (seq !== this.#gitSeq || this.currentWorkspace()?.id !== workspace.id) return
      const files = review.files.map((file) => ({
        path: file.path,
        added: file.additions,
        removed: file.deletions,
      }))
      const added = files.reduce((sum, file) => sum + file.added, 0)
      const removed = files.reduce((sum, file) => sum + file.removed, 0)
      this.gitFacts.set({
        status: {
          branch: status.branch,
          detachedAt: status.detachedAt,
          upstream: status.upstream,
          upstreamStat: status.upstreamStat,
          added,
          removed,
          dirtyFileCount: files.length,
          stagedCount: status.staged.length,
        },
        files,
        branches: listing.branches.map((branch) => branch.name),
      })
    } catch (error) {
      if (seq !== this.#gitSeq) return
      logger.warn('git facts read failed', { error: stringify(error) })
    }
  }

  #watchGit(workspaceId: string | null): void {
    if (this.#watchedWorkspaceId === workspaceId) return
    const previous = this.#watchedWorkspaceId
    this.#watchedWorkspaceId = workspaceId
    if (previous !== null) {
      void this.core.request('git.unwatch', { workspaceId: previous }).catch((error: unknown) => {
        logger.warn('git unwatch failed', { error: stringify(error) })
      })
    }
    if (workspaceId !== null) {
      void this.core.request('git.watch', { workspaceId }).catch((error: unknown) => {
        logger.warn('git watch failed', { error: stringify(error) })
      })
    }
  }

  #reconcileGit(): void {
    const workspace = this.currentWorkspace()
    this.#watchGit(workspace?.id ?? null)
    void this.refreshGitFacts()
  }

  switchGitBranch = async (branch: string): Promise<boolean> => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return false
    this.gitBusy.set(true)
    try {
      await this.core.request('git.switchBranch', { workspaceId: workspace.id, branch })
      await Promise.all([this.refreshBranch(), this.refreshGitFacts()])
      return true
    } catch (error) {
      this.notify(`切换分支失败：${stringify(error)}`, 'error')
      return false
    } finally {
      this.gitBusy.set(false)
    }
  }

  createGitBranch = async (branch: string): Promise<boolean> => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return false
    this.gitBusy.set(true)
    try {
      await this.core.request('git.createBranch', { workspaceId: workspace.id, branch })
      await Promise.all([this.refreshBranch(), this.refreshGitFacts()])
      return true
    } catch (error) {
      this.notify(`新建分支失败：${stringify(error)}`, 'error')
      return false
    } finally {
      this.gitBusy.set(false)
    }
  }

  commitGit = async (message: string, stageAll: boolean, push: boolean): Promise<void> => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    this.gitBusy.set(true)
    try {
      await this.core.request('git.commit', { workspaceId: workspace.id, message, stageAll })
      if (push) await this.core.request('git.push', { workspaceId: workspace.id })
      await Promise.all([this.refreshBranch(), this.refreshGitFacts()])
    } catch (error) {
      this.notify(`提交失败：${stringify(error)}`, 'error')
    } finally {
      this.gitBusy.set(false)
    }
  }

  pushGit = async (): Promise<void> => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    this.gitBusy.set(true)
    try {
      await this.core.request('git.push', { workspaceId: workspace.id })
      await Promise.all([this.refreshBranch(), this.refreshGitFacts()])
    } catch (error) {
      this.notify(`推送失败：${stringify(error)}`, 'error')
    } finally {
      this.gitBusy.set(false)
    }
  }

  /** 状态条 Git 卡点一个文件：在右坞审查面板打开它（先确保审查会话与这一格在场）。 */
  openReviewFile = (path: string): void => {
    if (this.currentWorkspace() === null) return
    this.openDockPanel('review')
    void this.review()?.openFile(path)
  }

  openReviewPane = (): void => {
    if (this.activeThreadId() !== null) this.openDockPanel('review')
  }

  /** 读当前（或指定）对话每轮的文件改动账；切对话后旧应答不许盖回来。 */
  refreshTurnChanges = async (threadId?: string | null): Promise<void> => {
    const target = threadId === undefined ? this.activeThreadId() : threadId
    const seq = ++this.#turnChangesSeq
    if (target === null) {
      this.turnChanges.set([])
      return
    }
    try {
      const result = await this.core.request<{ readonly turns: readonly TurnChangesView[] }>('review.turnChanges', {
        threadId: target,
      })
      if (seq !== this.#turnChangesSeq || this.activeThreadId() !== target) return
      this.turnChanges.set(result.turns)
    } catch (error) {
      if (seq !== this.#turnChangesSeq) return
      logger.warn('turn changes read failed', { threadId: target, error: stringify(error) })
    }
  }

  /** 撤销前先向 review 问清哪些文件能回、哪些不能（失败报到横幅并交回 null，不开确认框）。 */
  previewTurnRewind = async (turn: number): Promise<TurnRewindPreview | null> => {
    const threadId = this.activeThreadId()
    if (threadId === null) return null
    try {
      return await this.core.request<TurnRewindPreview>('review.previewTurnRewind', { threadId, turn })
    } catch (error) {
      this.notify(`撤销检查失败：${stringify(error)}`, 'error')
      return null
    }
  }

  /** 确认后回退这一轮的工作区文件（聊天历史不动），办完重读改动账。 */
  applyTurnRewind = async (turn: number): Promise<void> => {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    try {
      await this.core.request('review.applyTurnRewind', { threadId, turn })
      await this.refreshTurnChanges(threadId)
    } catch (error) {
      this.notify(`撤销失败：${stringify(error)}`, 'error')
    }
  }

  /** 回合改动条里点一个文件：向 review 取这一轮改前/改后的正文，开进右坞的文件预览格做 diff。 */
  openTurnDiff = async (turn: number, path: string): Promise<void> => {
    const threadId = this.activeThreadId()
    if (threadId === null || this.currentWorkspace() === null) return
    try {
      const patch = await this.core.request<{
        readonly before: string | null
        readonly after: string | null
        readonly binary: boolean
      }>('review.turnFilePatch', { threadId, turn, path })
      if (this.activeThreadId() !== threadId) return
      this.#ensureFiles()
      const files = this.files()
      if (files === null) return
      files.setTurnDiff({ turn, path, before: patch.before, after: patch.after, binary: patch.binary })
      this.dockPanel.set('files.viewer')
      this.dockPanes.update((held) => (held.includes('files.viewer') ? held : [...held, 'files.viewer']))
      this.dockOpen.set(true)
      this.#rememberDock(threadId)
    } catch (error) {
      this.notify(`打开改动失败：${stringify(error)}`, 'error')
    }
  }

  /** 切分支：git 成功才算数，成功后重读状态（失败交给应用级错误条）。 */
  async switchBranch(branch: string): Promise<void> {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    try {
      await this.core.request('git.switchBranch', { workspaceId: workspace.id, branch })
      await Promise.all([this.refreshBranch(), this.refreshGitFacts()])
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
      await Promise.all([this.refreshBranch(), this.refreshGitFacts()])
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
          /* 作废在飞的旧草稿表读（它的默认档不许回来盖掉刚点的新档）。 */
          this.#draftControlsSeq += 1
          this.draftControls.update((held) =>
            held.map((control) => (control.id === 'permission' ? { ...control, current: value } : control)),
          )
          /* 和原版一样写进 uiState：重启/下次冷启动还按这一档，不只活在这次进程的草稿表里。 */
          this.postureIntent.set(value)
          void this.core
            .request('uiState.set', { key: 'conversation.permissionPosture', value })
            .catch((error: unknown) => logger.warn('permission posture save failed', { error: stringify(error) }))
          void this.refreshDraftControls()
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
      /* 已不存在的对话不再留着自己的右坞账（删对话/删项目后 Map 只减不增）。 */
      const alive = new Set(result.threads.map((thread) => thread.id))
      for (const id of [...this.#dockByThread.keys()]) {
        if (!alive.has(id)) this.#dockByThread.delete(id)
      }
      if (finished.length > 0) this.doneUnread.update((held) => new Set([...held, ...finished]))
      const titling = this.titlingThreadId()
      if (titling !== null) {
        const titled = result.threads.find((thread) => thread.id === titling)
        if (titled === undefined || titled.title !== this.#titlingBaseTitle) this.endTitling()
      }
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
      /* 名单到了才知道当前项目是谁：在这里补读分支与 Git 事实（放在 refresh() 的并行列表里会先读到空名单，芯片整截丢）。 */
      void this.refreshBranch()
      this.#reconcileGit()
      void this.refreshCommandCatalog()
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

  /** 附件草稿回读：与正文草稿同住 Host uiState，但只取元数据（previewData 是输入卡的本地预览，不持久化）。 */
  async refreshDraftAttachments(): Promise<void> {
    try {
      const result = await this.core.request<{ value: unknown }>('uiState.get', {
        key: 'conversation.draftAttachments',
      })
      this.draftAttachments.set(parseDraftAttachments(result.value))
      /* 回读后（含空草稿）立即向 Core 重登记：清掉上次进程留下、现已不存在的附件引用。 */
      this.#scheduleDraftRefs()
      /* 重启后的草稿图片没带 previewData：有 sha256 的按附件库 blob 重建缩略图（读取失败保持图标）。 */
      const restored = this.draftAttachments()
      const hydrated = await hydrateDraftAttachmentPreviews(restored, (attachment) =>
        this.#attachmentPreviewOf(attachment),
      )
      if (this.draftAttachments() === restored && hydrated !== restored) this.draftAttachments.set(hydrated)
    } catch (error) {
      logger.warn('draft attachments restore failed', { error: stringify(error) })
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
      this.#rememberDock()
      this.#restoreDock(null)
      this.#disposeSubagentSessions()
      this.#disposeSession()
      this.activeThreadId.set(null)
      this.session.set(null)
      this.#syncSubagentPanes(null)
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

  ensureModels(): ModelsSession {
    const held = this.modelsPage()
    if (held !== null) return held
    const session = new ModelsSession(this.core)
    this.modelsPage.set(session)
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

  /** 把当前右坞开合/格清单记到当前对话名下（原版 byOwner 的一份）。 */
  #rememberDock(threadId: string | null = this.activeThreadId()): void {
    if (threadId === null) return
    this.#dockByThread.set(threadId, {
      open: this.dockOpen(),
      panes: this.dockPanes(),
      panel: this.dockPanel(),
    })
  }

  /** 切对话/回入口页：换上那位归属自己的坞；入口页（null）没有右坞，收起整列。 */
  #restoreDock(threadId: string | null): void {
    const held = threadId === null ? undefined : this.#dockByThread.get(threadId)
    this.dockOpen.set(held?.open ?? false)
    this.dockPanes.set(held?.panes ?? [])
    this.dockPanel.set(held?.panel ?? 'files')
    this.dockFullscreen.set(false)
  }

  toggleDock = (): void => {
    if (this.activeThreadId() === null) return
    const next = !this.dockOpen()
    this.dockOpen.set(next)
    if (next) {
      /* 再打开时回到上次那一格；一格格都没开过就落在启动器上，让用户自己挑。 */
      if (this.dockPanes().length > 0) this.openDockPanel(this.dockPanel())
    } else this.dockFullscreen.set(false)
    this.#rememberDock()
  }

  closeDock = (): void => {
    this.dockOpen.set(false)
    this.dockFullscreen.set(false)
    this.#rememberDock()
  }

  closeSkillsDock = (): void => {
    this.skillsDockOpen.set(false)
  }

  /** 全屏：坞铺满主列那一格（标签条右让位同时收回）。收起时作废。 */
  toggleDockFullscreen = (): void => {
    if (!this.dockOpen()) return
    this.dockFullscreen.update((full) => !full)
    this.#rememberDock()
  }

  openDockPanel = (panel: DockPaneId): void => {
    if (this.activeThreadId() === null) return
    this.dockPanel.set(panel)
    this.dockPanes.update((held) => (held.includes(panel) ? held : [...held, panel]))
    this.dockOpen.set(true)
    if (panel === 'files') this.#ensureFiles()
    if (panel === 'review') this.#ensureReview()
    this.#rememberDock()
  }

  /**
   * 在树里点了一个文件：预览是**另一个格**（DOM 的 files.viewer，`offer: false` 的标签组），
   * 开成「文件预览」标签并选中它 —— 目录树那一格保持原样，两个标签并排。
   */
  openFilePreview = (path: string): void => {
    if (this.activeThreadId() === null) return
    void this.files()?.openFile(path)
    this.dockPanel.set('files.viewer')
    this.dockPanes.update((held) => (held.includes('files.viewer') ? held : [...held, 'files.viewer']))
    this.dockOpen.set(true)
    this.#ensureFiles()
    this.#rememberDock()
  }

  /** 关一格：关掉最后一格就退回启动器（坞本身还开着）。 */
  closeDockPane = (panel: DockPaneId): void => {
    const held = this.dockPanes().filter((id) => id !== panel)
    this.dockPanes.set(held)
    if (held.length === 0) {
      this.dockFullscreen.set(false)
      this.#rememberDock()
      return
    }
    if (this.dockPanel() === panel) this.dockPanel.set(held[held.length - 1] ?? 'files')
    this.#rememberDock()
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
    this.#reconcileGit()
    void this.refreshPaletteToolkit()
    void this.refreshCommandCatalog()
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

  /* 隔离副本三项：界面命令与快捷键共走这一组方法；没有当前项目或模式不对时是空操作（原版 enabled 同理）。 */
  async isolateWorkspace(): Promise<void> {
    await isolateCurrentWorkspace(this.#workspaceCommands())
  }

  async deliverWorkspace(): Promise<void> {
    await deliverCurrentWorkspace(this.#workspaceCommands())
  }

  async discardWorkspace(): Promise<void> {
    await discardCurrentWorkspace(this.#workspaceCommands())
  }

  #workspaceCommands(): WorkspaceCommandHost {
    return {
      current: () => this.currentWorkspace(),
      request: <T>(method: string, params: Record<string, unknown>) => this.core.request<T>(method, params),
      refresh: () => this.refreshWorkspaces(),
      select: (workspaceId) => this.selectWorkspace(workspaceId),
      clearSelection: () => {
        this.activeWorkspaceId.set(null)
        void this.refreshBranch()
        void this.refreshPaletteToolkit()
        void this.refreshCommandCatalog()
      },
      report: (message) => this.error.set(message),
    }
  }

  activeThread = (): ThreadRow | null => {
    const id = this.activeThreadId()
    return id === null ? null : (this.threads().find((thread) => thread.id === id) ?? null)
  }

  /** 入口页发话：先铸一条线程，再挂时间线，最后把这一句投出去。 */
  async startThread(prompt: string, skills: readonly string[] = []): Promise<void> {
    const session = await this.#openDraftThread()
    if (session === null) return
    const goalOn = this.draftControls().some(
      (control) => control.id === GOAL_CONTROL_ID && control.current === GOAL_ENABLED,
    )
    const attachments = this.attachmentsFor(HOME_ATTACHMENT_KEY)
    try {
      /* 目标走 session 的「发送时生效」（arming）—— send 时拿这一句正文设 goal。 */
      if (goalOn) await session.selectControl(GOAL_CONTROL_ID, GOAL_ENABLED)
      await session.send(
        prompt,
        'turn',
        attachments.map((attachment) => attachment.id),
        attachmentPreviewsOf(attachments),
        skills,
      )
      this.#setAttachments(HOME_ATTACHMENT_KEY, [])
      this.homeDraft.set('')
    } catch (error) {
      this.error.set(`提交失败：${stringify(error)}`)
    }
  }

  /** 按入口页草稿表铸一条新线程并打开；计划模式在打开后先按下去。 */
  async #openDraftThread(): Promise<ThreadSession | null> {
    const workspace = this.currentWorkspace()
    if (workspace === null) {
      this.error.set('先选择或新建一个项目，才能发送消息')
      return null
    }
    const draftControls = this.draftControls()
    const modelAlias = draftControls.find((control) => control.id === 'model')?.current ?? ''
    const modelAt = modelAlias.indexOf('/')
    const model =
      modelAt > 0 ? { provider: modelAlias.slice(0, modelAt), id: modelAlias.slice(modelAt + 1) } : undefined
    const thinking = draftControls.find((control) => control.id === 'thought')?.current ?? ''
    const postureValue = draftControls.find((control) => control.id === 'permission')?.current
    const posture = postureValue === undefined ? undefined : postureOfControl(postureValue)
    const planOn = draftControls.some((control) => control.id === PLAN_CONTROL_ID && control.current === PLAN_ENABLED)
    try {
      /* 入口页那张草稿表就是这个新线程的初始化（原版 entryThreadInitOf）：模型 / 档位 / 批准方式随 ThreadInit 带过去。 */
      const thread = await this.core.request<ThreadRow>('threads.create', {
        workspaceId: workspace.id,
        ...(posture === undefined ? {} : { posture }),
        ...(model === undefined ? {} : { model }),
        ...(thinking === '' ? {} : { thinking }),
      })
      await this.openThread(thread.id)
      const session = this.session()
      if (session === null) {
        this.error.set('提交失败：会话没有打开')
        return null
      }
      if (planOn) await session.selectControl(PLAN_CONTROL_ID, PLAN_ENABLED)
      return session
    } catch (error) {
      this.error.set(`提交失败：${stringify(error)}`)
      return null
    }
  }

  /** 入口页命令目录：还没有对话，按当前工作区读 commands.catalog。 */
  async refreshCommandCatalog(): Promise<void> {
    const seq = ++this.#commandCatalogSeq
    const workspaceId = this.currentWorkspace()?.id
    try {
      const result = await this.core.request<{ readonly commands: readonly SlashCommandWire[] }>(
        'commands.catalog',
        workspaceId === undefined ? {} : { workspaceId },
      )
      if (seq !== this.#commandCatalogSeq) return
      this.commandCatalog.set(result.commands)
    } catch (error) {
      if (seq !== this.#commandCatalogSeq) return
      this.commandCatalog.set([])
      logger.warn('command catalog read failed', { error: stringify(error) })
    }
  }

  homeSlashCommands = (): readonly ComposerCommand[] => availableCommands(this.#commandContext('draft'))

  threadSlashCommands = (): readonly ComposerCommand[] => {
    const session = this.session()
    return session === null ? [] : availableCommands(this.#threadCommandContext(session))
  }

  submitHome = (text: string, skills: readonly string[] = []): void => {
    if (this.#routeSlash(text, 'draft', skills)) return
    void this.startThread(text, skills)
  }

  submitActive = (text: string, skills: readonly string[] = []): void => {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    if (this.#routeSlash(text, 'thread', skills)) return
    void this.sendToActiveThread(text, skills)
  }

  #commandContext(place: CommandPlace): CommandContext {
    return {
      place,
      engine: this.commandCatalog(),
      controls: this.draftControls(),
      status: 'idle',
      can: { rename: false, export: false, share: false, context: false },
    }
  }

  #threadCommandContext(session: ThreadSession, place?: CommandPlace): CommandContext {
    const thread = this.activeThread()
    const currentPlace = place ?? (session.running() ? 'busy' : 'idle')
    return {
      place: currentPlace,
      engine: session.commands(),
      controls: session.controls(),
      status: session.commandStatus(),
      can: {
        rename: thread !== null,
        export: thread !== null,
        share: thread !== null,
        context: (session.usage()?.size ?? 0) > 0,
      },
    }
  }

  #routeSlash(text: string, place: 'draft' | 'thread', skills: readonly string[]): boolean {
    const threadId = this.activeThreadId()
    const attachments =
      place === 'draft'
        ? this.attachmentsFor(HOME_ATTACHMENT_KEY)
        : threadId === null
          ? []
          : this.attachmentsFor(threadId)
    const session = this.session()
    const context =
      place === 'draft' ? this.#commandContext('draft') : session === null ? null : this.#threadCommandContext(session)
    if (context === null) return false
    const decision = decideSlash({
      text,
      hasAttachments: attachments.length > 0,
      hasSkills: skills.length > 0,
      context,
    })
    if (decision.kind === 'none') return false
    if (decision.kind === 'reject') {
      this.#rejectCommand(decision.message, text, place)
      return true
    }
    this.#dispatchCommand(decision.command.effect, decision.args, text, place)
    return true
  }

  #rejectCommand(message: string, text: string, place: 'draft' | 'thread'): void {
    this.notify(message, 'warning')
    if (place === 'draft') this.homeDraft.set(text)
    else this.setDraft(text)
    this.draftRevision.update((value) => value + 1)
  }

  #dispatchCommand(effect: CommandEffect, args: string, text: string, place: 'draft' | 'thread'): void {
    if (effect.kind === 'engine' || effect.kind === 'prompt') {
      this.#runCommandText(text, place)
      return
    }
    if (effect.kind === 'openSettings') {
      this.openSettingsPage(effect.page)
      return
    }
    this.#runNativeAction(effect.action, args, place)
  }

  #runCommandText(text: string, place: 'draft' | 'thread'): void {
    if (place === 'draft') {
      void this.#runCommandFromHome(text)
      return
    }
    const session = this.session()
    if (session !== null) void session.runCommand(text.trim())
  }

  async #runCommandFromHome(text: string): Promise<void> {
    const session = await this.#openDraftThread()
    if (session === null) return
    await session.runCommand(text.trim())
    this.homeDraft.set('')
  }

  #runNativeAction(action: NativeAction, args: string, place: 'draft' | 'thread'): void {
    const inThread = place === 'thread'
    switch (action) {
      case 'new':
        if (inThread) void this.closeThread()
        return
      case 'fork':
        if (inThread) void this.forkThread()
        return
      case 'rename':
        this.#renameByCommand(args)
        return
      case 'context':
        this.contextOpenRequest.update((value) => value + 1)
        return
      case 'export':
        this.#runThreadAction((threadId) => void this.exportThread(threadId))
        return
      case 'share':
        this.#runThreadAction((threadId) => this.pendingShareThreadId.set(threadId))
        return
      case 'plan':
        this.#applyPlanArg(args, place)
        return
      case 'model':
        this.#chooseControl('model', args, '模型', place)
        return
      case 'effort':
        this.#chooseControl('thought', args, '推理强度', place)
        return
      case 'settings':
        this.navigate('settings')
    }
  }

  #runThreadAction(run: (threadId: string) => void): void {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    run(threadId)
  }

  #renameByCommand(args: string): void {
    const thread = this.activeThread()
    if (thread === null) return
    if (args !== '') {
      void this.renameThread(thread.id, args)
      return
    }
    const session = this.session()
    const busy = session?.running() === true
    if (busy || session === null || findCommand(session.commands(), 'rename') === null) {
      this.requestRenameThread()
      return
    }
    this.beginTitling(thread.id)
    void session.runCommand('/rename')
  }

  #applyPlanArg(args: string, place: 'draft' | 'thread'): void {
    const controls = place === 'draft' ? this.draftControls() : (this.session()?.controls() ?? [])
    const control = controls.find((entry) => entry.id === PLAN_CONTROL_ID)
    const value = planValueOf(args, control)
    if (value === null) {
      this.notify('/plan 只接受「开启」或「关闭」', 'warning')
      return
    }
    if (place === 'draft') void this.selectDraftControl(PLAN_CONTROL_ID, value)
    else void this.session()?.selectControl(PLAN_CONTROL_ID, value)
  }

  #chooseControl(
    purpose: SessionConfigControl['purpose'],
    args: string,
    what: string,
    place: 'draft' | 'thread',
  ): void {
    const pane = purpose === 'model' ? 'model' : 'level'
    if (args === '') {
      this.#openControls(pane)
      return
    }
    const controls = place === 'draft' ? this.draftControls() : (this.session()?.controls() ?? [])
    const control = controls.find((entry) => entry.purpose === purpose)
    const value = pickChoice(control, args)
    if (control === undefined || value === null) {
      this.notify(`没有唯一匹配「${args}」的${what}，从列表里选一个`, 'warning')
      this.#openControls(pane)
      return
    }
    if (value === control.current) return
    if (place === 'draft') void this.selectDraftControl(control.id, value)
    else void this.session()?.selectControl(control.id, value)
  }

  #openControls(pane: 'level' | 'model'): void {
    this.#controlsOpenSeq += 1
    this.controlsOpenRequest.set({ seq: this.#controlsOpenSeq, pane })
  }

  beginTitling(threadId: string): void {
    if (this.#titlingTimer !== null) clearTimeout(this.#titlingTimer)
    this.#titlingBaseTitle = this.threads().find((thread) => thread.id === threadId)?.title ?? ''
    this.titlingThreadId.set(threadId)
    this.#titlingTimer = setTimeout(() => {
      this.#titlingTimer = null
      this.titlingThreadId.set(null)
    }, 30_000)
  }

  endTitling(): void {
    if (this.#titlingTimer !== null) clearTimeout(this.#titlingTimer)
    this.#titlingTimer = null
    this.#titlingBaseTitle = ''
    if (this.titlingThreadId() !== null) this.titlingThreadId.set(null)
  }

  /** 命令输出 → 顶部横幅：多行只放第一行，附上补救动作。 */
  announceCommandOutput(output: {
    readonly command: string
    readonly text: string
    readonly tone: CommandOutputTone
  }): void {
    if (output.command.startsWith('/rename')) this.endTitling()
    const notice = commandNoticeOf(output, {
      openRename: () => this.requestRenameThread(),
      copyOutput: (text) => {
        void Clipboard.writeText(text).catch((error: unknown) =>
          logger.warn('command output copy failed', { error: stringify(error) }),
        )
      },
    })
    this.notify(notice.text, notice.tone, {
      ...(notice.actions === undefined ? {} : { actions: notice.actions }),
      ...(notice.holdMs === undefined ? {} : { holdMs: notice.holdMs }),
    })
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
  notify(
    text: string,
    tone?: AppNoticeTone,
    extra?: { readonly actions?: readonly AppNoticeAction[]; readonly holdMs?: number },
  ): void {
    this.#noticeSeq += 1
    const holdMs = extra?.holdMs ?? (tone === undefined ? undefined : NOTICE_HOLD_MS[tone])
    this.notice.set({
      id: this.#noticeSeq,
      text,
      ...(tone === undefined ? {} : { tone }),
      ...(extra?.actions === undefined ? {} : { actions: extra.actions }),
      ...(holdMs === undefined ? {} : { holdMs }),
    })
  }

  /** 打开设置页：先把该页的会话挂起来（各页只在自己被打开时读数据）。 */
  openSettingsPage = (pageId: string): void => {
    this.settingsPage.set(pageId)
    this.navigate('settings')
    if (pageId === 'usage.overview') this.ensureUsage()
    if (pageId.startsWith('agent-settings.')) this.ensureAgentSettings()
    if (pageId === 'conversation.archived') this.ensureArchived()
    if (pageId === 'extensions.skills') this.ensureSkills()
    if (pageId === 'extensions.mcp') this.ensureMcp()
    if (pageId === 'workbuddy.accounts') this.ensureWorkBuddy()
    if (pageId === 'policy.grants') this.ensurePolicyGrants()
    if (pageId === 'platform.storage') this.ensureStorage()
  }

  /** 智能界面状态：契约在 Core（intelligentUi_states），这里只是薄转发；读失败按没有。 */
  async intelligentUiLoadState(threadId: string, callId: string): Promise<IntelligentUiState | null> {
    try {
      const result = await this.core.request<{ state: IntelligentUiState | null }>('intelligentUi.getState', {
        threadId,
        callId,
      })
      return result.state ?? null
    } catch (error) {
      logger.warn('intelligent-ui state read failed', { threadId, callId, error: stringify(error) })
      return null
    }
  }

  async intelligentUiSaveState(
    threadId: string,
    callId: string,
    title: string,
    state: IntelligentUiState,
  ): Promise<void> {
    await this.core.request('intelligentUi.setState', { threadId, callId, title, ...state })
  }

  /** 导出智能界面为独立 HTML：系统保存框选路径，正文由 poietica-native 写盘（与导出会话同一套）。 */
  async intelligentUiExport(input: StandaloneInput): Promise<string | null> {
    const targetPath = await NativeDialog.pickHtmlPath('导出界面', exportFileNameOf(input.title))
    if (targetPath === null) return null
    NativeShell.writeText(targetPath, standaloneHtml(input))
    return targetPath
  }

  /** 把主窗口里界面所在的矩形截下来放进剪贴板（原 Electron Host capturePage 的 nsh 版）。 */
  async intelligentUiCopyImage(rect: CaptureRect): Promise<void> {
    const state = Window.get('main')?.state()
    if (state === null || state === undefined) {
      throw new Error('界面不在窗口的可见区域里')
    }
    const area = captureAreaOf(rect, state.scaleFactor, state.contentBounds.size)
    if (area === null) {
      throw new Error('界面不在窗口的可见区域里')
    }
    let dataUrl: string
    try {
      dataUrl = await NativeCapture.captureRect(area.rect.x, area.rect.y, area.rect.width, area.rect.height)
    } catch (error) {
      logger.warn('intelligent ui capture failed', { error: stringify(error) })
      throw new Error('界面不在窗口的可见区域里')
    }
    if (!dataUrl.startsWith('data:image/png;base64,')) {
      throw new Error('截到的是空图')
    }
    try {
      await Clipboard.writeImage(dataUrl)
    } catch (cause) {
      logger.warn('intelligent ui clipboard write failed', { error: stringify(cause) })
      throw new Error('没能把图片写进剪贴板')
    }
  }

  intelligentUiShowInFolder(path: string): void {
    try {
      NativeShell.showInFolder(path)
    } catch (error) {
      logger.warn('intelligent-ui show in folder failed', { error: stringify(error) })
      this.notify('打开文件夹失败', 'error')
    }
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

  /** 工具卡「打开任务」：切到自动化页并打开那一条的编辑面（不存在则由编辑器按新建/缺失流程处理）。 */
  openAutomation(automationId: string): void {
    this.#automationRequestSeq += 1
    this.automationRequest.set({ id: this.#automationRequestSeq, draft: null, automationId })
    this.navigate('automations')
  }

  /** 工具卡「立即运行」：复用自动化会话的同一套回执与错误处理。 */
  runAutomation(automationId: string): void {
    this.#ensureAutomations()
    void this.automations()?.runNow(automationId)
  }

  /** 工具卡判断任务还在不在（已删除的任务显示「已删除」）。 */
  automationExists = (automationId: string): boolean =>
    this.automations()
      ?.items()
      .some((row) => row.id === automationId) ?? false

  /** 侧栏「自动化」行尾的启用数（原版只画大于 0 的）。 */
  automationEnabledCount = (): number =>
    this.automations()
      ?.items()
      .filter((row) => row.enabled).length ?? 0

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

  /** 一点某条对话里开过的子代理标签（app 层画坞标签与面板内容都用这一份）。 */
  subagentTabsOf = (threadId: string | null = this.activeThreadId()): readonly SubagentTab[] =>
    threadId === null ? [] : (this.subagentTabs().get(threadId) ?? [])

  /** 某条对话下一个子代理标签自己的时间线会话（没开过 / 已关闭就是 null）。 */
  subagentSession = (threadId: string | null, agentId: string): ThreadSession | null =>
    threadId === null ? null : (this.#subagentSessions.get(`${threadId}#${agentId}`) ?? null)

  #ensureSubagentSession(threadId: string, agentId: string): ThreadSession {
    const key = `${threadId}#${agentId}`
    const held = this.#subagentSessions.get(key)
    if (held !== undefined) return held
    const session = new ThreadSession(this.core, threadId, logger, this.#attachmentPreviewOf, agentId)
    this.#subagentSessions.set(key, session)
    void session.start()
    return session
  }

  #disposeSubagentSessions(): void {
    for (const session of this.#subagentSessions.values()) session.dispose()
    this.#subagentSessions.clear()
  }

  /** 开一个子代理通道进右坞：记标签（已有就更新标题/类型并聚焦）→ 确保它的时间线会话 → 选中并开坞。 */
  openSubagent = (subagent: { readonly agentId: string; readonly title: string; readonly type: string }): void => {
    const threadId = this.activeThreadId()
    if (threadId === null || subagent.agentId === '') return
    const before = this.subagentTabs().get(threadId) ?? []
    const tab: SubagentTab = { agentId: subagent.agentId, title: subagent.title, type: subagent.type }
    const at = before.findIndex((one) => one.agentId === subagent.agentId)
    const next = at === -1 ? [...before, tab] : before.map((one, index) => (index === at ? tab : one))
    this.subagentTabs.update((held) => new Map(held).set(threadId, next))
    this.#ensureSubagentSession(threadId, subagent.agentId)
    const pane: SubagentPaneId = `subagent:${subagent.agentId}`
    this.dockPanel.set(pane)
    this.dockPanes.update((held) => (held.includes(pane) ? held : [...held, pane]))
    this.dockOpen.set(true)
    this.#rememberDock(threadId)
  }

  /** 关掉一个子代理标签：删掉这一条、释放它自己的会话、关坞格；最后一格关掉照常退回启动器。 */
  closeSubagentTab = (agentId: string): void => {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    const before = this.subagentTabs().get(threadId) ?? []
    if (before.some((one) => one.agentId === agentId)) {
      const next = before.filter((one) => one.agentId !== agentId)
      this.subagentTabs.update((held) => {
        const copy = new Map(held)
        if (next.length === 0) copy.delete(threadId)
        else copy.set(threadId, next)
        return copy
      })
    }
    const key = `${threadId}#${agentId}`
    const session = this.#subagentSessions.get(key)
    if (session !== undefined) {
      session.dispose()
      this.#subagentSessions.delete(key)
    }
    this.closeDockPane(`subagent:${agentId}`)
  }

  /** 给一个运行中的子代理插一句话（经它所属会话的 Core 后端转发）。 */
  async steerSubagent(agentId: string, text: string): Promise<void> {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    await this.core.request('subagents.steer', { threadId, agentId, text })
  }

  /** 停掉一个子代理；已经不在运行时 Core 回 cancelled=false。 */
  async cancelSubagent(agentId: string): Promise<boolean> {
    const threadId = this.activeThreadId()
    if (threadId === null) return false
    const result = await this.core.request<{ readonly cancelled: boolean }>('subagents.cancel', { threadId, agentId })
    return result.cancelled
  }

  async cancelBackgroundTask(taskId: string): Promise<boolean> {
    const threadId = this.activeThreadId()
    if (threadId === null) return false
    try {
      const result = await this.core.request<{ readonly cancelled: boolean }>('backgroundTasks.cancel', {
        threadId,
        taskId,
      })
      return result.cancelled
    } catch (error) {
      this.notify(`停止后台任务失败：${stringify(error)}`, 'error')
      return false
    }
  }

  #syncSubagentPanes(threadId: string | null): void {
    const tabs = this.subagentTabsOf(threadId)
    const paneIds = tabs.map((tab): SubagentPaneId => `subagent:${tab.agentId}`)
    const wanted = new Set<string>(paneIds)
    this.dockPanes.update((held) => [
      ...held.filter((id): id is Exclude<DockPaneId, SubagentPaneId> => !id.startsWith('subagent:')),
      ...paneIds,
    ])
    if (this.dockPanel().startsWith('subagent:') && !wanted.has(this.dockPanel())) {
      const rest = this.dockPanes().filter((id) => !id.startsWith('subagent:'))
      this.dockPanel.set(rest[rest.length - 1] ?? 'files')
    }
    if (threadId !== null) {
      this.#rememberDock(threadId)
      for (const tab of tabs) this.#ensureSubagentSession(threadId, tab.agentId)
    }
  }

  async openThread(threadId: string): Promise<void> {
    if (this.activeThreadId() === threadId) return
    this.#rememberDock()
    this.doneUnread.update((held) => {
      if (!held.has(threadId)) return held
      return new Set([...held].filter((id) => id !== threadId))
    })
    this.#disposeSubagentSessions()
    this.#disposeSession()
    this.#restoreDock(threadId)
    this.activeThreadId.set(threadId)
    const thread = this.threads().find((row) => row.id === threadId)
    if (thread !== undefined) this.activeWorkspaceId.set(thread.workspaceId)
    const session = new ThreadSession(this.core, threadId, logger, this.#attachmentPreviewOf)
    this.session.set(session)
    this.turnChanges.set([])
    void this.refreshTurnChanges(threadId)
    this.#syncSubagentPanes(threadId)
    this.#rememberDock(threadId)
    this.#reconcileGit()
    await session.start()
  }

  async closeThread(): Promise<void> {
    this.#rememberDock()
    this.#restoreDock(null)
    this.#disposeSubagentSessions()
    this.#disposeSession()
    this.#turnChangesSeq += 1
    this.turnChanges.set([])
    this.activeThreadId.set(null)
    this.session.set(null)
    this.#syncSubagentPanes(null)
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

  setHomeDraft = (text: string): void => {
    this.homeDraft.set(text)
  }

  /** 辅助对话的「放进输入框」：往那条线程的草稿末尾追加，并让输入卡重设正文（与浏览器拾取同一修订号）。 */
  insertDraft = (threadId: string, text: string): void => {
    const incoming = text.trim()
    if (incoming === '') return
    const current = threadId === this.activeThreadId() ? this.draft() : (this.#drafts().get(threadId) ?? '')
    const next = current.trim().length === 0 ? incoming : `${current}\n\n${incoming}`
    if (threadId === this.activeThreadId()) this.setDraft(next)
    else {
      const drafts = this.#drafts()
      if ((drafts.get(threadId) ?? '') === next) return
      const updated = new Map(drafts).set(threadId, next)
      this.#drafts.set(updated)
      void this.core
        .request('uiState.set', { key: 'conversation.drafts', value: Object.fromEntries(updated) })
        .catch((error: unknown) => logger.warn('draft save failed', { error: stringify(error) }))
      return
    }
    this.draftRevision.update((value) => value + 1)
  }

  /**
   * 浏览器拾取结果交付：报告入库为当前草稿的附件，评论写进正文；submission=send 直接发送。
   * 没有活动对话时先回入口页，落到入口草稿。
   */
  async deliverPickedElement(picked: PickedElementView): Promise<void> {
    if (this.activeThreadId() === null && this.surface() !== 'home') this.navigate('home')
    const threadId = this.activeThreadId()
    const key = threadId ?? HOME_ATTACHMENT_KEY
    const bumpDraft = (): void => {
      this.draftRevision.update((value) => value + 1)
    }
    await deliverPickedElement(picked, {
      addReport: async (name, mime, bytes) => {
        await this.#importAttachments(key, [{ name, mime, bytes }])
      },
      currentDraft: () => (threadId === null ? this.homeDraft() : this.draft()),
      setDraft: (text) => {
        if (threadId === null) {
          this.homeDraft.set(text)
          bumpDraft()
          return
        }
        this.setDraft(text)
        bumpDraft()
      },
      send: async (text) => {
        if (threadId === null) {
          await this.startThread(text)
          return
        }
        await this.sendToActiveThread(text)
      },
      reportError: (message, cause) => {
        logger.warn(message, cause === undefined ? {} : { error: stringify(cause) })
        this.notify(message, 'error')
      },
    })
  }

  /* 附件草稿：入口页用 HOME_ATTACHMENT_KEY，对话页用线程号；名单按 key 独立，切线程/回入口都不串。 */
  attachmentsFor = (key: string): readonly DraftAttachmentView[] => this.draftAttachments().get(key) ?? []

  homeAttachments = (): readonly DraftAttachmentView[] => this.attachmentsFor(HOME_ATTACHMENT_KEY)

  activeAttachments = (): readonly DraftAttachmentView[] => {
    const id = this.activeThreadId()
    return id === null ? [] : this.attachmentsFor(id)
  }

  #setAttachments = (key: string, attachments: readonly DraftAttachmentView[]): void => {
    const current = this.draftAttachments()
    if ((current.get(key)?.length ?? 0) === 0 && attachments.length === 0) return
    const next = new Map(current)
    if (attachments.length === 0) next.delete(key)
    else next.set(key, attachments)
    this.draftAttachments.set(next)
    this.#persistAttachments(next)
    this.#scheduleDraftRefs()
  }

  #persistAttachments = (drafts: ReadonlyMap<string, readonly DraftAttachmentView[]>): void => {
    void this.core
      .request('uiState.set', { key: 'conversation.draftAttachments', value: serializeDraftAttachments(drafts) })
      .catch((error: unknown) => logger.warn('draft attachments save failed', { error: stringify(error) }))
  }

  /** 历史气泡图的本地预览：Core 附件库把文件内容存在 <dataRoot>/attachments/<sha 前2位>/<sha>；只给小图做 data URL。 */
  #attachmentPreviewOf = async (attachment: {
    readonly kind: 'image' | 'file'
    readonly mime: string
    readonly sha256?: string
  }): Promise<string | undefined> => {
    const sha = attachment.sha256
    if (attachment.kind !== 'image' || sha === undefined || sha.length < 2) return undefined
    try {
      const bytes = await this.core.readAttachmentBytes(sha)
      if (bytes.length > 1_500_000) return undefined
      return `data:${attachment.mime};base64,${bytesToBase64(bytes)}`
    } catch (error) {
      logger.warn('attachment preview read failed', { sha256: sha, error: stringify(error) })
      return undefined
    }
  }

  #scheduleDraftRefs = (): void => {
    if (this.#draftRefsQueued) return
    this.#draftRefsQueued = true
    this.#draftRefChain = this.#draftRefChain.then(async () => {
      this.#draftRefsQueued = false
      const current = this.draftAttachments()
      const ids = collectDraftAttachmentIds(current)
      try {
        const result = await this.core.request<{ readonly missing: readonly string[] }>('attachments.setOwnerRefs', {
          ownerKey: 'ui:conversation.drafts',
          attachmentIds: ids,
        })
        if (result.missing.length === 0) return
        const rows = [...current].map(([key, attachments]) => ({ key, attachments }))
        const pruned = dropMissingDraftAttachments(rows, result.missing)
        const removed = ids.length - collectDraftAttachmentIds(pruned).length
        if (removed === 0) return
        this.draftAttachments.set(pruned)
        this.#persistAttachments(pruned)
        this.notify(`草稿中有 ${String(removed)} 个附件已不存在，已移除`)
        this.#scheduleDraftRefs()
      } catch (error) {
        logger.warn('draft attachment refs sync failed', { error: stringify(error) })
      }
    })
  }

  /** 已有字节的附件（选择器、粘贴）：逐枚 importData，入库成功后追加到该草稿；失败逐条提示。 */
  async #importAttachments(
    key: string,
    entries: readonly { readonly name: string; readonly mime: string; readonly bytes: Uint8Array }[],
  ): Promise<void> {
    const added: DraftAttachmentView[] = []
    for (const entry of entries) {
      try {
        const base64 = bytesToBase64(entry.bytes)
        const attachment = await this.core.request<DraftAttachmentView>('attachments.importData', {
          name: entry.name,
          mime: entry.mime === '' ? 'application/octet-stream' : entry.mime,
          base64,
        })
        /* 托盘缩略图只在本地小图（≤1.5 MB 原字节约 2 MB base64）时生成，不把大图副本长期挂进内存。 */
        added.push(
          attachment.kind === 'image' && entry.bytes.length <= 1_500_000
            ? { ...attachment, previewData: `data:${attachment.mime};base64,${base64}` }
            : attachment,
        )
      } catch (error) {
        this.notify(`添加附件失败：${stringify(error)}`, 'error')
      }
    }
    if (added.length > 0) this.#setAttachments(key, [...this.attachmentsFor(key), ...added])
  }

  /** 系统文件选择器（字节已读入）→ attachments.importData 逐枚入库 → 挂到该草稿。取消静默。 */
  async addAttachments(key: string): Promise<void> {
    let picked: Awaited<ReturnType<typeof Picker.pickFiles>>
    try {
      picked = await Picker.pickFiles({ multiple: true, maxSize: MAX_DRAFT_ATTACHMENT_BYTES })
    } catch (error) {
      this.notify(`选择附件失败：${stringify(error)}`, 'error')
      return
    }
    const entries: { readonly name: string; readonly mime: string; readonly bytes: Uint8Array }[] = []
    for (const pickedFile of picked) {
      if (pickedFile.status !== 'read' || pickedFile.file === null) {
        this.notify(`${pickedFile.name} 超过 50 MB，未添加`, 'error')
        continue
      }
      entries.push({
        name: pickedFile.name,
        mime: pickedFile.type,
        bytes: new Uint8Array(await pickedFile.file.arrayBuffer()),
      })
    }
    await this.#importAttachments(key, entries)
  }

  /** 粘贴进编辑器的文件（图片/截图等）：RichEditor 已读入字节，走与选择器相同的入库流程。 */
  async addPastedAttachments(
    key: string,
    files: readonly ComposerPastedFile[],
    tooLarge: readonly string[],
  ): Promise<void> {
    for (const name of tooLarge) this.notify(`${name} 超过 50 MB，未添加`, 'error')
    await this.#importAttachments(
      key,
      files.map((file) => ({ name: file.name, mime: file.mime, bytes: file.data })),
    )
  }

  addHomePastedAttachments = async (
    files: readonly ComposerPastedFile[],
    tooLarge: readonly string[],
  ): Promise<void> => {
    await this.addPastedAttachments(HOME_ATTACHMENT_KEY, files, tooLarge)
  }

  addActivePastedAttachments = async (
    files: readonly ComposerPastedFile[],
    tooLarge: readonly string[],
  ): Promise<void> => {
    const id = this.activeThreadId()
    if (id !== null) await this.addPastedAttachments(id, files, tooLarge)
  }

  /** 文件管理器拖入：Windows 走 file: URI，由 Core 的 importPaths 读盘入库（与界面进程的 fs 权限无关）。 */
  async addDroppedAttachments(key: string, uris: readonly string[]): Promise<void> {
    const paths = uris.map(fileUriToPath).filter((path): path is string => path !== null)
    if (paths.length === 0) return
    try {
      const result = await this.core.request<{ readonly attachments: readonly DraftAttachmentView[] }>(
        'attachments.importPaths',
        { paths },
      )
      if (result.attachments.length > 0) {
        /* 拖入的图片 Core 只回 previewUrl（asset 协议 NSH 未接）：有 sha256 的本地读 blob 生成小图缩略图。 */
        const hydrated = await hydrateDraftAttachmentPreviews(new Map([[key, result.attachments]]), (attachment) =>
          this.#attachmentPreviewOf(attachment),
        )
        this.#setAttachments(key, [...this.attachmentsFor(key), ...(hydrated.get(key) ?? result.attachments)])
      }
    } catch (error) {
      this.notify(`添加文件失败：${stringify(error)}`, 'error')
    }
  }

  addHomeDroppedAttachments = async (uris: readonly string[]): Promise<void> => {
    await this.addDroppedAttachments(HOME_ATTACHMENT_KEY, uris)
  }

  addActiveDroppedAttachments = async (uris: readonly string[]): Promise<void> => {
    const id = this.activeThreadId()
    if (id !== null) await this.addDroppedAttachments(id, uris)
  }

  removeAttachment = (key: string, attachmentId: string): void => {
    this.#setAttachments(
      key,
      this.attachmentsFor(key).filter((attachment) => attachment.id !== attachmentId),
    )
  }

  addHomeAttachments = async (): Promise<void> => this.addAttachments(HOME_ATTACHMENT_KEY)

  addActiveAttachments = async (): Promise<void> => {
    const id = this.activeThreadId()
    if (id !== null) await this.addAttachments(id)
  }

  /** 对话页发送：把这条线程当前草稿的附件号一起交给 turns.submit，成功后只清空附件（正文由 Composer 清）。 */
  async sendToActiveThread(text: string, skills: readonly string[] = []): Promise<void> {
    const id = this.activeThreadId()
    const session = this.session()
    if (id === null || session === null) return
    const attachments = this.attachmentsFor(id)
    try {
      await session.send(
        text,
        'turn',
        attachments.map((attachment) => attachment.id),
        attachmentPreviewsOf(attachments),
        skills,
      )
      this.#setAttachments(id, [])
      this.error.set(null)
    } catch (error) {
      this.error.set(`提交失败：${stringify(error)}`)
    }
  }

  /** 快捷键 conversation.focusComposer：递增请求，当前挂着的输入器把光标放进去。 */
  focusComposer = (): void => {
    this.composerFocus.update((value) => value + 1)
  }

  /** 快捷键 conversation.renameThread：只有对话页有标题可改。 */
  requestRenameThread = (): void => {
    if (this.activeThreadId() !== null) this.renameRequest.update((value) => value + 1)
  }

  requestReviewCommit = (): void => {
    if (this.activeThreadId() === null) return
    this.openDockPanel('review')
    this.reviewCommitRequest.update((value) => value + 1)
  }

  /** 原版 workspaces.open：先弹系统文件夹选择框，再交给 workspaces.add；取消不报错。 */
  async openWorkspaceFromDialog(): Promise<void> {
    try {
      const path = await NativeDialog.pickFolder('选择工作文件夹')
      if (path !== null) await this.addWorkspace(path)
    } catch (error) {
      this.error.set(`选择文件夹失败：${stringify(error)}`)
    }
  }

  /** 原版技能安装命令：系统选择器取绝对路径（目录或 zip）→ skills.install → 成功/失败横幅。 */
  async installSkillFrom(kind: 'directory' | 'zip'): Promise<void> {
    let path: string | null
    try {
      path =
        kind === 'directory'
          ? await NativeDialog.pickFolder('选择技能文件夹')
          : await NativeDialog.pickZip('选择技能包')
    } catch (error) {
      this.notify(`选择技能${kind === 'directory' ? '文件夹' : '包'}失败：${stringify(error)}`, 'error')
      return
    }
    if (path === null) return
    const session = this.ensureSkills()
    await session.install(kind, path)
    const failure = session.failure()
    if (failure === null) this.notify('技能已安装', 'success')
    else this.notify(`技能安装失败：${failure}`, 'error')
  }

  /** 快捷键 conversation.forkThread：整条复制成新线程，刷新名单后打开分支。 */
  async forkThread(): Promise<void> {
    await this.forkThreadAt()
  }

  /** 从某一轮分叉：keepTurns = 这一轮的轮号（缺省整条复制）。 */
  async forkThreadAt(keepTurns?: number): Promise<void> {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    try {
      const forked = await this.core.request<{ readonly id: string }>('threads.fork', {
        threadId,
        ...(keepTurns === undefined ? {} : { keepTurns }),
      })
      await this.refreshThreads()
      await this.openThread(forked.id)
      this.error.set(null)
    } catch (error) {
      this.error.set(`分支对话失败：${stringify(error)}`)
    }
  }

  /** 从某一轮重写：留下这一轮之前的历史另开一条，并把这一轮那句话放回输入框（原对话不动）。 */
  async rewriteThread(turn: number): Promise<void> {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    const text = this.session()?.promptOfTurn(turn) ?? ''
    try {
      const forked = await this.core.request<{ readonly id: string }>('threads.fork', {
        threadId,
        keepTurns: Math.max(0, turn - 1),
      })
      await this.refreshThreads()
      if (text !== '') {
        this.#drafts.update((held) => new Map(held).set(forked.id, text))
        this.turnChanges.set([])
      }
      await this.openThread(forked.id)
      this.error.set(null)
    } catch (error) {
      this.error.set(`重写对话失败：${stringify(error)}`)
    }
  }

  /** 末轮报错后的「重试这一轮」：走会话的 omp `/retry` 命令。 */
  retryActiveThread = (): void => {
    const session = this.session()
    if (session === null) return
    void session.runRetry().catch((error: unknown) => {
      this.notify(`重试失败：${stringify(error)}`, 'error')
    })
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

/** 草稿附件里带本地预览的小图 → 提交时带进内存 SubmissionJSON，pending 气泡当场可看缩略图。 */
function attachmentPreviewsOf(attachments: readonly DraftAttachmentView[]): ReadonlyMap<string, string> {
  return new Map(
    attachments.flatMap((attachment) =>
      attachment.previewData === undefined ? [] : [[attachment.id, attachment.previewData] as const],
    ),
  )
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
