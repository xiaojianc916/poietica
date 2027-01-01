import type { AutomationOpenRequest } from '@poietica/domain-automations/ui'
import { AutomationsSession } from '@poietica/domain-automations/ui/session'
import { DEFAULT_SCHEDULE, localTimeZone } from '@poietica/domain-automations/ui/view'
import { deliverPickedElement, type PickedElementView } from '@poietica/domain-browser/ui/pick'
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
  type WithdrawnMessage,
} from '@poietica/domain-conversation/ui'
import type { DraftAttachmentView } from '@poietica/domain-conversation/ui/attachment-draft'
import {
  type ComposerCommand,
  type ComposerDelivery,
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
} from '@poietica/domain-conversation/ui/composer'
import { SkillsSession } from '@poietica/domain-extensions/ui'
import {
  type CaptureRect,
  captureAreaOf,
  exportFileNameOf,
  type IntelligentUiState,
  type StandaloneInput,
  standaloneHtml,
} from '@poietica/domain-intelligent-ui/ui'
import { ReviewSession } from '@poietica/domain-review/ui/session'
import type { Preferences, PreferencesPatch } from '@poietica/domain-system/contract'
import { spawnLocalShell } from '@poietica/domain-terminal/ui'
import { TerminalRuntime } from '@poietica/domain-terminal/ui/runtime'
import { FilesSession } from '@poietica/domain-workspace/ui/session'
import { errorMessageOf, localRefOf } from '@poietica/foundation'
import type {
  WorktreeBases,
  WorktreeCleanup,
  WorktreeNameCheck,
  WorktreeUiCheckout,
  WorktreeUiState,
} from '@poietica/product-model/worktree'
import { type Accessor, announce, batch, Clipboard, setColorScheme, signal } from 'nsh'
import { FileDialog, openPath, revealPath, windowState } from 'nsh/desktop'
import path from 'path'
import { NativeCapture, NativeShell } from 'poietica-native'
import { CoreConnection, type CoreStatus } from './core/core-connection'
import { type DockPaneId, DockState, type SubagentPaneId } from './dock-state'
import { DraftStore, HOME_ATTACHMENT_KEY } from './draft-store'
import { GitFacts } from './git-facts'
import { commandNoticeOf } from './host/command-output'
import { logger } from './host/log'
import { WorkspaceController, type WorkspaceScope } from './workspaces/workspace-controller'

export type { DockPaneId, SubagentPaneId } from './dock-state'
export { HOME_ATTACHMENT_KEY } from './draft-store'

export interface SubagentTab {
  readonly agentId: string
  readonly title: string
  readonly type: string
}

export interface ThreadRow {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly sourceWorkspaceId: string
  readonly worktree: import('@poietica/product-model/worktree').SessionWorktree | null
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

export type AppNoticeTone = 'success' | 'error' | 'warning' | 'info'

export interface AppNoticeAction {
  readonly prefix?: string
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
  readonly mode: 'local' | 'worktree'
  readonly sourceWorkspaceId: string | null
  readonly repositoryRoot: string | null
  readonly from: string | null
  readonly baseCommit: string | null
  readonly branch: string | null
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

export type Surface = 'home' | 'models' | 'plugins' | 'files' | 'usage' | 'browser' | 'automations' | 'settings'

export class AppData {
  readonly core: CoreConnection
  readonly status: () => CoreStatus
  readonly version: () => string
  readonly threads = signal<readonly ThreadRow[]>([])
  readonly providers = signal<readonly ProviderRow[]>([])
  readonly providersLoaded = signal(false)
  readonly workspaces = signal<readonly WorkspaceRow[]>([])
  readonly worktreeInspect = signal<WorktreeUiCheckout>({ state: 'pending' })
  readonly worktreeRequest = signal<{ readonly from: string | null; readonly name: string | null } | null>(null)
  readonly worktreeNamePrefixed = signal(true)
  readonly threadWorktree = signal<WorktreeUiState | null>(null)
  readonly models = signal<readonly ModelRow[]>([])
  readonly preferences = signal<Preferences | null>(null)
  readonly error = signal<string | null>(null)
  readonly #notice = signal<AppNotice | null>(null)
  readonly notice = (): AppNotice | null => this.#notice()
  readonly doneUnread = signal<ReadonlySet<string>>(new Set())
  readonly #automationRequest = signal<AutomationOpenRequest | null>(null)
  readonly automationRequest = (): AutomationOpenRequest | null => this.#automationRequest()
  readonly surface = signal<Surface>('home')
  readonly activeWorkspaceId: Accessor<string | null>
  readonly addWorkspaceOpen = signal(false)
  readonly settingsPage = signal('preferences.general')
  readonly dockOpen: Accessor<boolean>
  readonly #skillsDockOpen = signal(false)
  readonly skillsDockOpen = (): boolean => this.#skillsDockOpen()
  readonly dockPanes: Accessor<readonly DockPaneId[]>
  readonly dockPanel: Accessor<DockPaneId>
  readonly subagentTabs = signal<ReadonlyMap<string, readonly SubagentTab[]>>(new Map())
  readonly dockFullscreen: Accessor<boolean>
  readonly terminals: TerminalRuntime
  readonly mascotAutoTour = signal(true)
  readonly mascotFollowPointer = signal(true)
  readonly keymap = signal<Readonly<Record<string, string | null>>>({})
  readonly commandCatalog = signal<readonly SlashCommandWire[]>([])
  readonly contextOpenRequest = signal(0)
  readonly controlsOpenRequest = signal<{ readonly seq: number; readonly pane: 'level' | 'model' } | null>(null)
  readonly #pendingShareThreadId = signal<string | null>(null)
  readonly pendingShareThreadId = (): string | null => this.#pendingShareThreadId()
  readonly titlingThreadId = signal<string | null>(null)
  readonly activeThreadId = signal<string | null>(null)
  readonly session = signal<ThreadSession | null>(null)
  readonly side: SideSession
  readonly composerFocus = signal(0)
  readonly renameRequest = signal(0)
  readonly reviewCommitRequest = signal(0)
  readonly review = signal<ReviewSession | null>(null)
  readonly automations = signal<AutomationsSession | null>(null)
  readonly files = signal<FilesSession | null>(null)
  readonly skills = signal<SkillsSession | null>(null)
  readonly draftControls = signal<readonly SessionConfigControl[]>([])
  readonly draftControlsPending = signal(true)
  readonly postureIntent = signal<string | null>(null)
  readonly gitFacts: Accessor<StatusGitData | null>
  readonly gitBusy: Accessor<boolean>
  readonly turnChanges = signal<readonly TurnChangesView[]>([])
  readonly paletteSkills = signal<readonly PaletteSkill[]>([])
  readonly paletteMcp = signal<readonly PaletteMcpServer[]>([])
  readonly homeDraft: Accessor<string>
  readonly draftRevision: Accessor<number>
  readonly draftAttachments: Accessor<ReadonlyMap<string, readonly DraftAttachmentView[]>>
  readonly #subagentSessions = new Map<string, ThreadSession>()
  readonly #dock: DockState
  readonly #draftStore: DraftStore
  readonly #workspace: WorkspaceController
  readonly #git: GitFacts
  readonly #unsubscribes: (() => void)[] = []
  #noticeSeq = 0
  #automationRequestSeq = 0
  #starting: Promise<void> | null = null
  #startedAt = Date.now()
  #threadsLoaded = false
  #startupLogged = false
  readonly #refreshSeqs = new Map<string, number>()
  #disposed = false
  #controlsOpenSeq = 0
  #titlingBaseTitle = ''
  #titlingTimer: ReturnType<typeof setTimeout> | null = null

  constructor(dataRoot?: string) {
    this.core = new CoreConnection({ dataRoot, log: logger })
    this.status = this.core.status
    this.version = this.core.version
    this.side = new SideSession(this.core)
    this.#workspace = new WorkspaceController({
      onSelected: (scope) => this.#onWorkspaceSelected(scope),
      onCleared: () => this.#onWorkspaceCleared(),
    })
    this.activeWorkspaceId = this.#workspace.activeWorkspaceId
    this.#git = new GitFacts({
      request: (method, params) => this.core.request(method, params),
      currentWorkspace: () => this.currentWorkspace(),
      notify: (text, tone) => this.notify(text, tone),
    })
    this.gitFacts = this.#git.facts
    this.gitBusy = this.#git.busy
    this.#workspace.addScoped({ dispose: () => this.#git.resetWatch() })
    this.#dock = new DockState()
    this.dockOpen = this.#dock.isOpen
    this.dockPanes = this.#dock.panesOf
    this.dockPanel = this.#dock.panelOf
    this.dockFullscreen = this.#dock.isFullscreen
    this.terminals = new TerminalRuntime(spawnLocalShell, () => this.currentWorkspace()?.path ?? null)
    this.#draftStore = new DraftStore({
      request: (method, params) => this.core.request(method, params),
      readAttachmentBytes: (sha256) => this.core.readAttachmentBytes(sha256),
      activeThreadId: () => this.activeThreadId(),
      notify: (text, tone) => this.notify(text, tone),
    })
    this.homeDraft = this.#draftStore.homeDraft
    this.draftRevision = this.#draftStore.revision
    this.draftAttachments = this.#draftStore.draftAttachments
  }

  get dataRoot(): string {
    return this.core.dataRoot
  }

  #beginRefresh(key: string): number {
    const seq = (this.#refreshSeqs.get(key) ?? 0) + 1
    this.#refreshSeqs.set(key, seq)
    return seq
  }

  #isCurrentRefresh(key: string, seq: number): boolean {
    return !this.#disposed && this.#refreshSeqs.get(key) === seq
  }

  start(): Promise<void> {
    this.#starting ??= this.#start()
    return this.#starting
  }

  async #start(): Promise<void> {
    this.#unsubscribes.push(
      this.core.on('core.ready', () => {
        this.#git.resetWatch()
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
      this.core.on('threads.updated', (params) => this.#applyThreadUpdate(params as ThreadRow)),
      this.core.on('threads.worktreeChanged', (params) => {
        const changed = params as { threadId?: string; state?: WorktreeUiState }
        if (
          changed.threadId !== undefined &&
          changed.state !== undefined &&
          changed.threadId === this.activeThreadId()
        ) {
          this.threadWorktree.set(changed.state)
        }
      }),
      this.core.on('threads.worktreeCleanupChanged', (params) => {
        const changed = params as { threadId?: string; cleanup?: WorktreeCleanup }
        if (changed.cleanup?.status === 'failed') {
          this.notify('工作树清理失败，分支与提交已保留，请检查工作树', 'error')
        }
      }),
      this.core.on('threads.removed', (params) => {
        const removed = params as { threadId?: string }
        if (removed.threadId !== undefined) {
          this.side.forget(removed.threadId)
          this.#forgetThreadUi(removed.threadId)
          if (removed.threadId === this.activeThreadId()) void this.closeThread()
        }
        void this.refreshThreads()
      }),
      this.core.on('workspaces.changed', () => void this.refreshWorkspaces()),
      this.core.on('skills.changed', () => void this.refreshPaletteToolkit()),
      this.core.on('mcp.statusChanged', () => void this.refreshPaletteToolkit()),
      this.core.on('plugins.changed', () => void this.refreshCommandCatalog()),
      this.core.on('models.changed', () => void Promise.allSettled([this.refreshProviders(), this.refreshModels()])),
      this.core.on('controls.draftChanged', () => void this.refreshDraftControls()),
      this.core.on('prefs.changed', (params) => this.applyPreferences(params as Preferences)),
      this.core.on('keymap.changed', (params) => {
        const overrides = (params as { overrides?: Record<string, string | null> }).overrides
        if (overrides !== undefined) {
          this.#beginRefresh('keymap')
          this.keymap.set(overrides)
        }
      }),
    )
    await this.core.start()
  }

  dispose(): void {
    this.#disposed = true
    this.#refreshSeqs.clear()
    this.#workspace.dispose()
    this.endTitling()
    for (const unsubscribe of this.#unsubscribes.splice(0)) unsubscribe()
    this.#disposeSubagentSessions()
    this.#disposeSession()
    this.side.dispose()
    this.review()?.dispose()
    this.automations()?.dispose()
    this.files()?.dispose()
    this.skills()?.dispose()
    this.terminals.dispose()
    this.core.dispose()
  }

  async refresh(): Promise<void> {
    if (this.automations() === null) this.#ensureAutomations()
    else void this.automations()?.refresh()
    await Promise.allSettled([
      this.refreshThreads(),
      this.refreshProviders(),
      this.refreshWorkspaces().then(() => this.refreshPaletteToolkit()),
      this.refreshModels(),
      this.refreshPreferences(),
      this.refreshDrafts(),
      this.refreshDraftAttachments(),
      this.refreshMascot(),
      this.refreshHomeWorktreePrefs(),
      this.refreshKeymap(),
      this.refreshPostureIntent().then(() => this.refreshDraftControls()),
    ])
  }

  async refreshPostureIntent(): Promise<void> {
    const seq = this.#beginRefresh('postureIntent')
    try {
      const result = await this.core.request<{ value: unknown }>('uiState.get', {
        key: 'conversation.permissionPosture',
      })
      if (!this.#isCurrentRefresh('postureIntent', seq)) return
      if (typeof result.value === 'string' && result.value !== '') this.postureIntent.set(result.value)
    } catch (error) {
      logger.warn('permission posture restore failed', { error: errorMessageOf(error) })
    }
  }

  async refreshDraftControls(): Promise<void> {
    const seq = this.#beginRefresh('draftControls')
    try {
      const controls = await this.core.request<ControlsPayload>('controls.draft', {
        model: null,
        thinking: null,
        posture: postureOfControl(this.postureIntent() ?? '') ?? null,
      })
      if (!this.#isCurrentRefresh('draftControls', seq)) return
      batch(() => {
        this.draftControls.set(sessionConfigControlsOf(controls))
        this.draftControlsPending.set(false)
      })
    } catch (error) {
      if (!this.#isCurrentRefresh('draftControls', seq)) return
      this.draftControlsPending.set(false)
      logger.warn('draft controls read failed', { error: errorMessageOf(error) })
    }
  }

  async refreshPaletteToolkit(): Promise<void> {
    const generation = this.#workspace.generation
    const seq = this.#beginRefresh('paletteToolkit')
    try {
      const workspace = this.currentWorkspace()
      const [skills, servers, statuses] = await Promise.all([
        this.core.request<{ skills: readonly { name: string; description: string; enabled: boolean }[] }>(
          'skills.list',
          workspace === null ? {} : { workspaceId: workspace.id },
        ),
        this.core.request<{ servers: readonly { name: string }[] }>('mcp.list'),
        this.core.request<{
          servers: readonly { name: string; state: string; toolCount: number; error: string | null }[]
        }>('mcp.status'),
      ])
      if (!this.#isCurrentRefresh('paletteToolkit', seq) || !this.#workspace.isCurrent(generation)) return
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
      logger.warn('palette toolkit read failed', { error: errorMessageOf(error) })
    }
  }

  async refreshGitFacts(): Promise<void> {
    await this.#git.refresh()
    void this.refreshWorktreeInspect()
  }

  switchGitBranch = async (branch: string): Promise<boolean> => this.#git.switchBranch(branch)

  createGitBranch = async (branch: string): Promise<boolean> => this.#git.createBranch(branch)

  commitGit = async (message: string, stageAll: boolean, push: boolean): Promise<void> => {
    await this.#git.commit(message, stageAll, push)
  }

  pushGit = async (): Promise<void> => {
    await this.#git.push()
  }

  openReviewFile = (path: string): void => {
    if (this.currentWorkspace() === null) return
    this.openDockPanel('review')
    void this.review()?.openFile(path)
  }

  openReviewPane = (): void => {
    if (this.activeThreadId() !== null) this.openDockPanel('review')
  }

  refreshTurnChanges = async (threadId?: string | null): Promise<void> => {
    const target = threadId === undefined ? this.activeThreadId() : threadId
    const seq = this.#beginRefresh('turnChanges')
    if (target === null) {
      this.turnChanges.set([])
      return
    }
    try {
      const result = await this.core.request<{ readonly turns: readonly TurnChangesView[] }>('review.turnChanges', {
        threadId: target,
      })
      if (!this.#isCurrentRefresh('turnChanges', seq) || this.activeThreadId() !== target) return
      this.turnChanges.set(result.turns)
    } catch (error) {
      if (!this.#isCurrentRefresh('turnChanges', seq)) return
      logger.warn('turn changes read failed', { threadId: target, error: errorMessageOf(error) })
    }
  }

  previewTurnRewind = async (turn: number): Promise<TurnRewindPreview | null> => {
    const threadId = this.activeThreadId()
    if (threadId === null) return null
    try {
      return await this.core.request<TurnRewindPreview>('review.previewTurnRewind', { threadId, turn })
    } catch (error) {
      this.notify(`撤销检查失败：${errorMessageOf(error)}`, 'error')
      return null
    }
  }

  applyTurnRewind = async (turn: number): Promise<void> => {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    try {
      await this.core.request('review.applyTurnRewind', { threadId, turn })
      await this.refreshTurnChanges(threadId)
    } catch (error) {
      this.notify(`撤销失败：${errorMessageOf(error)}`, 'error')
    }
  }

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
      files.openTurnDiff({ turn, path, before: patch.before, after: patch.after, binary: patch.binary })
      this.#dock.show(threadId, 'files')
    } catch (error) {
      this.notify(`打开改动失败：${errorMessageOf(error)}`, 'error')
    }
  }

  async switchBranch(branch: string): Promise<void> {
    try {
      await this.#git.requestSwitchBranch(branch)
    } catch (error) {
      this.error.set(`切换分支失败：${errorMessageOf(error)}`)
    }
  }

  async createBranch(branch: string): Promise<void> {
    try {
      await this.#git.requestCreateBranch(branch)
    } catch (error) {
      this.error.set(`新建分支失败：${errorMessageOf(error)}`)
    }
  }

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
        const posture = postureOfControl(value)
        if (posture !== undefined) {
          this.#beginRefresh('draftControls')
          this.#beginRefresh('postureIntent')
          batch(() => {
            this.draftControls.update((held) =>
              held.map((control) => (control.id === 'permission' ? { ...control, current: value } : control)),
            )
            this.postureIntent.set(value)
          })
          void this.core
            .request('uiState.set', { key: 'conversation.permissionPosture', value })
            .catch((error: unknown) => logger.warn('permission posture save failed', { error: errorMessageOf(error) }))
          void this.refreshDraftControls()
        }
        return
      }
      this.draftControls.update((held) =>
        held.map((control) => (control.id === controlId ? { ...control, current: value } : control)),
      )
    } catch (error) {
      this.error.set(`控件更新失败：${errorMessageOf(error)}`)
    }
  }

  #applyThreadUpdate(thread: ThreadRow): void {
    const held = this.threads()
    const at = held.findIndex((row) => row.id === thread.id)
    if (at === -1) {
      this.threads.set([thread, ...held])
      return
    }
    const previous = held[at]
    if (previous === undefined) return
    const finished =
      thread.id !== this.activeThreadId() &&
      (previous.state === 'running' || previous.state === 'awaiting') &&
      thread.state === 'idle'
    const next = held.slice()
    next[at] = thread
    batch(() => {
      this.threads.set(next)
      if (finished) this.doneUnread.update((set) => new Set([...set, thread.id]))
    })
    if (thread.id === this.activeThreadId() && previous.workspaceId !== thread.workspaceId) {
      void this.#applyThreadWorkspace(thread.id, thread.workspaceId)
    }
    const titling = this.titlingThreadId()
    if (titling === thread.id && thread.title !== this.#titlingBaseTitle) this.endTitling()
  }

  async #applyThreadWorkspace(threadId: string, workspaceId: string): Promise<void> {
    await this.refreshWorkspaces()
    if (this.activeThreadId() !== threadId) return
    if (this.activeWorkspaceId() !== workspaceId) {
      this.#workspace.select(workspaceId)
      this.#git.reconcile()
      await this.refreshGitFacts()
    }
    void this.refreshThreadWorktree(threadId)
  }

  async refreshThreads(): Promise<void> {
    const seq = this.#beginRefresh('threads')
    try {
      const result = await this.core.request<{ threads: ThreadRow[] }>('threads.list', { includeArchived: true })
      if (!this.#isCurrentRefresh('threads', seq)) return
      const before = new Map(this.threads().map((thread) => [thread.id, thread.state]))
      const finished = result.threads
        .filter((thread) => {
          const was = before.get(thread.id)
          return (
            thread.id !== this.activeThreadId() && (was === 'running' || was === 'awaiting') && thread.state === 'idle'
          )
        })
        .map((thread) => thread.id)
      this.#threadsLoaded = true
      const alive = new Set(result.threads.map((thread) => thread.id))
      this.#dock.prune(alive)
      const subagents = this.subagentTabs()
      const keptSubagents = new Map([...subagents].filter(([id]) => alive.has(id)))
      batch(() => {
        this.threads.set(result.threads)
        if (keptSubagents.size !== subagents.size) this.subagentTabs.set(keptSubagents)
        this.doneUnread.update((held) => {
          const next = new Set([...held].filter((id) => alive.has(id)))
          for (const id of finished) next.add(id)
          if (next.size === held.size && [...next].every((id) => held.has(id))) return held
          return next
        })
        const titling = this.titlingThreadId()
        if (titling !== null) {
          const titled = result.threads.find((thread) => thread.id === titling)
          if (titled === undefined || titled.title !== this.#titlingBaseTitle) this.endTitling()
        }
      })
      this.error.set(null)
      this.#logStartupReady()
    } catch (error) {
      if (this.#isCurrentRefresh('threads', seq)) this.error.set(`threads: ${errorMessageOf(error)}`)
    }
  }

  async refreshProviders(): Promise<void> {
    const seq = this.#beginRefresh('providers')
    try {
      const result = await this.core.request<{ providers: ProviderRow[] }>('models.providers')
      if (!this.#isCurrentRefresh('providers', seq)) return
      this.providers.set(result.providers)
      this.providersLoaded.set(true)
      this.#logStartupReady()
    } catch (error) {
      if (!this.#isCurrentRefresh('providers', seq)) return
      this.error.set(`providers: ${errorMessageOf(error)}`)
    }
  }

  async refreshWorkspaces(): Promise<void> {
    const seq = this.#beginRefresh('workspaces')
    try {
      const result = await this.core.request<{ workspaces: WorkspaceRow[] }>('workspaces.list')
      if (!this.#isCurrentRefresh('workspaces', seq)) return
      this.workspaces.set(result.workspaces)
      this.#git.reconcile()
      void this.refreshCommandCatalog()
      void this.refreshWorktreeInspect()
    } catch (error) {
      if (!this.#isCurrentRefresh('workspaces', seq)) return
      this.error.set(`workspaces: ${errorMessageOf(error)}`)
    }
  }

  async refreshModels(): Promise<void> {
    const seq = this.#beginRefresh('models')
    try {
      const result = await this.core.request<{ models: ModelRow[] }>('models.catalog')
      if (!this.#isCurrentRefresh('models', seq)) return
      this.models.set(result.models)
    } catch (error) {
      if (!this.#isCurrentRefresh('models', seq)) return
      this.error.set(`models: ${errorMessageOf(error)}`)
    }
  }

  async refreshKeymap(): Promise<void> {
    const seq = this.#beginRefresh('keymap')
    try {
      const result = await this.core.request<{ overrides: Record<string, string | null> }>('keymap.get')
      if (!this.#isCurrentRefresh('keymap', seq)) return
      this.keymap.set(result.overrides)
    } catch (error) {
      logger.warn('keymap restore failed', { error: errorMessageOf(error) })
    }
  }

  async setKeymap(commandId: string, key: string | null): Promise<void> {
    const seq = this.#beginRefresh('keymap')
    try {
      const result = await this.core.request<{ overrides: Record<string, string | null> }>('keymap.set', {
        commandId,
        key,
      })
      if (!this.#isCurrentRefresh('keymap', seq)) return
      this.keymap.set(result.overrides)
    } catch (error) {
      this.error.set(`按键保存失败：${errorMessageOf(error)}`)
    }
  }

  async resetKeymap(): Promise<void> {
    const seq = this.#beginRefresh('keymap')
    try {
      const result = await this.core.request<{ overrides: Record<string, string | null> }>('keymap.reset')
      if (!this.#isCurrentRefresh('keymap', seq)) return
      this.keymap.set(result.overrides)
    } catch (error) {
      this.error.set(`按键重置失败：${errorMessageOf(error)}`)
    }
  }

  async refreshMascot(): Promise<void> {
    const seq = this.#beginRefresh('mascot')
    try {
      const autoTour = await this.core.request<{ value: unknown }>('uiState.get', { key: 'mascot.autoTour' })
      if (!this.#isCurrentRefresh('mascot', seq)) return
      if (typeof autoTour.value === 'boolean') this.mascotAutoTour.set(autoTour.value)
      const follow = await this.core.request<{ value: unknown }>('uiState.get', { key: 'mascot.followPointer' })
      if (!this.#isCurrentRefresh('mascot', seq)) return
      if (typeof follow.value === 'boolean') this.mascotFollowPointer.set(follow.value)
    } catch (error) {
      logger.warn('mascot prefs restore failed', { error: errorMessageOf(error) })
    }
  }

  setMascotUiState = (key: 'mascot.autoTour' | 'mascot.followPointer', value: boolean): void => {
    this.#beginRefresh('mascot')
    if (key === 'mascot.autoTour') this.mascotAutoTour.set(value)
    else this.mascotFollowPointer.set(value)
    void this.core
      .request('uiState.set', { key, value })
      .catch((error: unknown) => logger.warn('mascot pref save failed', { error: errorMessageOf(error) }))
  }

  async refreshDrafts(): Promise<void> {
    await this.#draftStore.refreshDrafts()
  }

  async refreshDraftAttachments(): Promise<void> {
    await this.#draftStore.refreshDraftAttachments()
  }

  async refreshPreferences(): Promise<void> {
    const seq = this.#beginRefresh('preferences')
    try {
      const preferences = await this.core.request<Preferences>('prefs.get')
      if (!this.#isCurrentRefresh('preferences', seq)) return
      this.applyPreferences(preferences)
    } catch (error) {
      if (!this.#isCurrentRefresh('preferences', seq)) return
      this.error.set(`preferences: ${errorMessageOf(error)}`)
    }
  }

  applyPreferences(preferences: Preferences): void {
    this.#beginRefresh('preferences')
    this.preferences.set(preferences)
    setColorScheme(preferences.theme)
  }

  async updatePreferences(patch: PreferencesPatch): Promise<void> {
    const seq = this.#beginRefresh('preferences')
    try {
      const preferences = await this.core.request<Preferences>('prefs.update', { patch })
      if (!this.#isCurrentRefresh('preferences', seq)) return
      this.applyPreferences(preferences)
    } catch (error) {
      this.error.set(`偏好保存失败：${errorMessageOf(error)}`)
    }
  }

  async setApiKey(provider: string, apiKey: string): Promise<void> {
    try {
      await this.core.request('models.setApiKey', { provider, apiKey })
      await Promise.allSettled([this.refreshProviders(), this.refreshModels()])
      this.error.set(null)
    } catch (error) {
      this.error.set(`保存失败：${errorMessageOf(error)}`)
    }
  }

  async clearApiKey(provider: string): Promise<void> {
    try {
      await this.core.request('models.clearApiKey', { provider })
      await Promise.allSettled([this.refreshProviders(), this.refreshModels()])
    } catch (error) {
      this.error.set(`清除失败：${errorMessageOf(error)}`)
    }
  }

  async logout(provider: string): Promise<void> {
    try {
      await this.core.request('models.logout', { provider })
      await this.refreshProviders()
    } catch (error) {
      this.error.set(`退出失败：${errorMessageOf(error)}`)
    }
  }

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
      this.error.set(`模型开关失败：${errorMessageOf(error)}`)
    }
  }

  navigate(surface: Surface): void {
    if (surface === 'automations') this.#ensureAutomations()
    if (surface === 'files') this.#ensureFiles()
    const threadId = this.activeThreadId()
    const closesThread = surface !== 'home' && threadId !== null
    if (closesThread) {
      this.#dock.remember(threadId)
      this.#disposeSubagentSessions()
      this.#disposeSession()
    }
    batch(() => {
      this.surface.set(surface)
      if (closesThread) {
        this.#dock.restore(null)
        this.activeThreadId.set(null)
        this.session.set(null)
      }
    })
    if (closesThread) this.#syncSubagentPanes(null)
  }

  ensureSkills(): SkillsSession {
    const held = this.skills()
    if (held !== null) return held
    const session = new SkillsSession(this.core)
    this.skills.set(session)
    return session
  }

  toggleDock = (): void => {
    const reopened = this.#dock.toggle(this.activeThreadId())
    if (reopened !== null) this.openDockPanel(reopened)
  }

  closeDock = (): void => {
    this.#dock.close(this.activeThreadId())
  }

  closeSkillsDock = (): void => {
    this.#skillsDockOpen.set(false)
  }

  setSkillsDockOpen = (open: boolean): void => {
    this.#skillsDockOpen.set(open)
  }

  toggleDockFullscreen = (): void => {
    this.#dock.toggleFullscreen(this.activeThreadId())
  }

  openDockPanel = (panel: DockPaneId): void => {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    this.#dock.show(threadId, panel)
    if (panel === 'files') this.#ensureFiles()
    if (panel === 'review') this.#ensureReview()
  }

  openFilePreview = (path: string): void => {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    this.#ensureFiles()
    void this.files()?.openFile(path)
    this.#dock.show(threadId, 'files')
  }

  openWorkspaceFile = (relativePath: string): void => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    void openPath(path.resolve(workspace.path, relativePath)).catch((error: unknown) => {
      logger.warn('open workspace file failed', { error: errorMessageOf(error), path: relativePath })
    })
  }

  openWorkspaceFolder = (): void => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    void openPath(workspace.path).catch((error: unknown) => {
      logger.warn('open workspace folder failed', { error: errorMessageOf(error) })
    })
  }

  closeDockPane = (panel: DockPaneId): void => {
    this.#dock.closePane(this.activeThreadId(), panel)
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
    return this.workspaces().find((workspace) => workspace.mode === 'local') ?? this.workspaces()[0] ?? null
  }

  localWorkspaces = (): readonly WorkspaceRow[] => this.workspaces().filter((workspace) => workspace.mode === 'local')

  activeLocalWorkspaceId = (): string | null => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return null
    return workspace.mode === 'worktree' ? workspace.sourceWorkspaceId : workspace.id
  }

  #onWorkspaceSelected(scope: WorkspaceScope): void {
    const workspaceId = scope.workspaceId
    if (workspaceId === null) return
    batch(() => {
      this.review()?.setWorkspace(workspaceId)
      this.files()?.setWorkspace(workspaceId)
      this.worktreeRequest.set(null)
    })
    void this.refreshPaletteToolkit()
    void this.refreshCommandCatalog()
    void this.refreshWorktreeInspect()
  }

  #onWorkspaceCleared(): void {
    this.#git.reconcile()
    this.worktreeRequest.set(null)
    this.worktreeInspect.set({ state: 'pending' })
    void this.refreshPaletteToolkit()
    void this.refreshCommandCatalog()
  }

  selectWorkspace = (workspaceId: string): void => {
    if (!this.#workspace.select(workspaceId)) return
    this.#git.reconcile()
  }

  openAddWorkspace = (): void => this.addWorkspaceOpen.set(true)

  closeAddWorkspace = (): void => this.addWorkspaceOpen.set(false)

  async addWorkspace(path: string, name?: string): Promise<void> {
    try {
      const workspace = await this.core.request<WorkspaceRow>(
        'workspaces.add',
        name === undefined || name === '' ? { path } : { path, name },
      )
      this.addWorkspaceOpen.set(false)
      await this.refreshWorkspaces()
      this.selectWorkspace(workspace.id)
      this.error.set(null)
    } catch (error) {
      this.error.set(`创建工作区失败：${errorMessageOf(error)}`)
    }
  }

  newThreadIn = (workspaceId: string): void => {
    this.selectWorkspace(workspaceId)
    void this.closeThread()
  }

  async removeWorkspace(workspaceId: string): Promise<void> {
    const current = this.activeThread()
    if (current?.workspaceId === workspaceId || this.activeWorkspaceId() === workspaceId) {
      await this.closeThread()
    }
    try {
      await this.core.request('workspaces.remove', { workspaceId })
      if (this.activeWorkspaceId() === workspaceId) this.#workspace.clear()
      await Promise.all([this.refreshWorkspaces(), this.refreshThreads()])
      this.error.set(null)
    } catch (error) {
      this.error.set(`删除工作区失败：${errorMessageOf(error)}`)
    }
  }

  async refreshWorktreeInspect(): Promise<void> {
    const workspace = this.currentWorkspace()
    const seq = this.#beginRefresh('worktreeInspect')
    if (workspace === null) {
      this.worktreeInspect.set({ state: 'none' })
      return
    }
    try {
      const checkout = await this.core.request<WorktreeUiCheckout>('worktrees.inspectCheckout', {
        workspaceId: workspace.id,
      })
      if (!this.#isCurrentRefresh('worktreeInspect', seq) || this.currentWorkspace()?.id !== workspace.id) return
      this.worktreeInspect.set(checkout)
    } catch (error) {
      if (!this.#isCurrentRefresh('worktreeInspect', seq)) return
      this.worktreeInspect.set({ state: 'failed', message: errorMessageOf(error) })
    }
  }

  toggleHomeWorktree = (checked: boolean): void => {
    if (!checked) {
      this.worktreeRequest.set(null)
      return
    }
    const branch = this.gitFacts()?.status.branch ?? null
    const from = branch === null ? null : localRefOf(branch)
    this.worktreeRequest.set({ from, name: null })
  }

  chooseHomeWorktreeBase = (ref: string): void => {
    const request = this.worktreeRequest()
    if (request === null) return
    this.worktreeRequest.set({ from: ref, name: request.name })
  }

  submitHomeWorktreeName = async (
    name: string | null,
  ): Promise<'accepted' | 'invalid-name' | 'branch-exists' | 'failed'> => {
    const request = this.worktreeRequest()
    const workspace = this.currentWorkspace()
    if (request === null || workspace === null) return 'failed'
    if (name !== null) {
      try {
        const checked = await this.core.request<WorktreeNameCheck>('worktrees.validateName', {
          workspaceId: workspace.id,
          name,
        })
        if (!checked.valid) return 'invalid-name'
        if (checked.exists) return 'branch-exists'
      } catch (error) {
        logger.warn('worktree name validation failed', { error: errorMessageOf(error) })
        return 'failed'
      }
    }
    this.worktreeRequest.set({ from: request.from, name })
    return 'accepted'
  }

  homeWorktreeBases = async (query: string, signal?: AbortSignal): Promise<WorktreeBases> => {
    const workspace = this.currentWorkspace()
    if (workspace === null) throw new Error('先选择一个工作区')
    const result = await this.core.request<WorktreeBases>('worktrees.bases', { workspaceId: workspace.id, query })
    if (signal?.aborted === true) throw new Error('已取消')
    return result
  }

  setWorktreeNamePrefixed = (prefixed: boolean): void => {
    this.worktreeNamePrefixed.set(prefixed)
    void this.core
      .request('uiState.set', { key: 'worktree.namePrefixed', value: prefixed })
      .catch((error: unknown) =>
        logger.warn('worktree prefix preference save failed', { error: errorMessageOf(error) }),
      )
  }

  async refreshHomeWorktreePrefs(): Promise<void> {
    try {
      const result = await this.core.request<{ value: unknown }>('uiState.get', { key: 'worktree.namePrefixed' })
      if (typeof result.value === 'boolean') this.worktreeNamePrefixed.set(result.value)
    } catch (error) {
      logger.warn('worktree prefix preference read failed', { error: errorMessageOf(error) })
    }
  }

  async refreshThreadWorktree(threadId?: string | null): Promise<void> {
    const target = threadId === undefined ? this.activeThreadId() : threadId
    if (target === null) {
      this.threadWorktree.set(null)
      return
    }
    const seq = this.#beginRefresh('threadWorktree')
    try {
      const state = await this.core.request<WorktreeUiState>('threads.worktreeState', { threadId: target })
      if (!this.#isCurrentRefresh('threadWorktree', seq) || this.activeThreadId() !== target) return
      this.threadWorktree.set(state)
    } catch (error) {
      if (!this.#isCurrentRefresh('threadWorktree', seq)) return
      logger.warn('thread worktree state read failed', { threadId: target, error: errorMessageOf(error) })
    }
  }

  async retryThreadWorktree(fetch: boolean): Promise<void> {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    try {
      await this.core.request('threads.retryWorktree', { threadId, fetch })
    } catch (error) {
      this.notify(`工作树重试失败：${errorMessageOf(error)}`, 'error')
    }
  }

  stopThreadWorktreeCreation = (): void => {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    void this.core.request('threads.stopWorktreeCreation', { threadId }).catch((error: unknown) => {
      this.notify(`无法停止工作树创建：${errorMessageOf(error)}`, 'error')
    })
  }

  withdrawThreadWorktree = (): void => {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    void this.core.request('threads.cancelWorktree', { threadId }).catch((error: unknown) => {
      this.notify(`无法撤回工作树请求：${errorMessageOf(error)}`, 'error')
    })
  }

  renameThreadWorktree = async (
    name: string | null,
  ): Promise<'accepted' | 'invalid-name' | 'branch-exists' | 'failed'> => {
    const threadId = this.activeThreadId()
    const thread = this.activeThread()
    if (threadId === null || thread === null) return 'failed'
    const from = this.threadWorktree()?.worktree.request?.from ?? null
    if (name !== null) {
      try {
        const checked = await this.core.request<WorktreeNameCheck>('worktrees.validateName', {
          workspaceId: thread.sourceWorkspaceId,
          name,
        })
        if (!checked.valid) return 'invalid-name'
        if (checked.exists) return 'branch-exists'
      } catch (error) {
        logger.warn('worktree rename validation failed', { error: errorMessageOf(error) })
        return 'failed'
      }
    }
    try {
      await this.core.request('threads.requestWorktree', { threadId, from, name })
      await this.core.request('threads.retryWorktree', { threadId, fetch: true })
      return 'accepted'
    } catch (error) {
      this.notify(`无法更改工作树分支：${errorMessageOf(error)}`, 'error')
      return 'failed'
    }
  }

  async restoreThreadWorktree(): Promise<string | undefined> {
    const threadId = this.activeThreadId()
    if (threadId === null) return '对话不存在'
    try {
      await this.core.request('threads.restoreWorktree', { threadId })
      this.notify('工作树已恢复', 'success')
      return undefined
    } catch (error) {
      return errorMessageOf(error)
    }
  }

  async continueInProject(): Promise<void> {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    try {
      await this.core.request('threads.continueInProject', { threadId })
      await this.refreshThreads()
      await this.refreshWorkspaces()
      const thread = this.threads().find((row) => row.id === threadId)
      if (thread !== undefined && this.activeThreadId() === threadId) {
        this.#workspace.select(thread.workspaceId)
        this.#git.reconcile()
        await this.refreshGitFacts()
      }
    } catch (error) {
      this.notify(`无法在源工作区继续：${errorMessageOf(error)}`, 'error')
    }
  }

  activeThread = (): ThreadRow | null => {
    const id = this.activeThreadId()
    return id === null ? null : (this.threads().find((thread) => thread.id === id) ?? null)
  }

  async startThread(prompt: string, skills: readonly string[] = []): Promise<void> {
    const session = await this.#openDraftThread()
    if (session === null) {
      this.#restoreFailedHomeSend(prompt)
      return
    }
    const goalOn = this.draftControls().some(
      (control) => control.id === GOAL_CONTROL_ID && control.current === GOAL_ENABLED,
    )
    const attachments = this.attachmentsFor(HOME_ATTACHMENT_KEY)
    try {
      if (goalOn) await session.selectControl(GOAL_CONTROL_ID, GOAL_ENABLED)
      await session.send(
        prompt,
        'turn',
        attachments.map((attachment) => attachment.id),
        attachmentPreviewsOf(attachments),
        skills,
      )
      this.#draftStore.setAttachments(HOME_ATTACHMENT_KEY, [])
      this.#draftStore.setHomeDraft('')
    } catch (error) {
      this.error.set(`提交失败：${errorMessageOf(error)}`)
      this.#restoreFailedHomeSend(prompt)
    }
  }

  #restoreFailedHomeSend(text: string): void {
    const threadId = this.activeThreadId()
    if (threadId === null) {
      this.#restoreHomeDraft(text)
      return
    }
    this.#draftStore.restoreDraft(threadId, text)
    const home = this.attachmentsFor(HOME_ATTACHMENT_KEY)
    if (home.length === 0) return
    this.#draftStore.setAttachments(threadId, [...this.attachmentsFor(threadId), ...home])
    this.#draftStore.setAttachments(HOME_ATTACHMENT_KEY, [])
  }

  #restoreHomeDraft(text: string): void {
    if (text.trim() === '' || this.homeDraft().trim() !== '') return
    this.#draftStore.setHomeDraft(text)
    this.#draftStore.bumpRevision()
  }

  async #openDraftThread(): Promise<ThreadSession | null> {
    const workspace = this.currentWorkspace()
    if (workspace === null) {
      this.error.set('先选择或新建一个工作区，才能发送消息')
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
    const worktree = this.worktreeRequest()
    try {
      const thread = await this.core.request<ThreadRow>('threads.create', {
        workspaceId: workspace.id,
        ...(posture === undefined ? {} : { posture }),
        ...(model === undefined ? {} : { model }),
        ...(thinking === '' ? {} : { thinking }),
        ...(worktree === null ? {} : { worktree: { from: worktree.from, name: worktree.name } }),
      })
      this.worktreeRequest.set(null)
      await this.openThread(thread.id)
      const session = this.session()
      if (session === null) {
        this.error.set('提交失败：会话没有打开')
        return null
      }
      if (planOn) await session.selectControl(PLAN_CONTROL_ID, PLAN_ENABLED)
      return session
    } catch (error) {
      this.error.set(`提交失败：${errorMessageOf(error)}`)
      return null
    }
  }

  async refreshCommandCatalog(): Promise<void> {
    const generation = this.#workspace.generation
    const seq = this.#beginRefresh('commandCatalog')
    const workspaceId = this.currentWorkspace()?.id
    try {
      const result = await this.core.request<{ readonly commands: readonly SlashCommandWire[] }>(
        'commands.catalog',
        workspaceId === undefined ? {} : { workspaceId },
      )
      if (!this.#isCurrentRefresh('commandCatalog', seq) || !this.#workspace.isCurrent(generation)) return
      this.commandCatalog.set(result.commands)
    } catch (error) {
      if (!this.#isCurrentRefresh('commandCatalog', seq)) return
      this.commandCatalog.set([])
      logger.warn('command catalog read failed', { error: errorMessageOf(error) })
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

  submitActive = (text: string, skills: readonly string[] = [], deliverAs: ComposerDelivery = 'turn'): void => {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    if (this.#routeSlash(text, 'thread', skills)) return
    void this.sendToActiveThread(text, skills, deliverAs)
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
    if (place === 'draft') this.#draftStore.setHomeDraft(text)
    else this.setDraft(text)
    this.#draftStore.bumpRevision()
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
    if (session === null) {
      this.#restoreFailedHomeSend(text)
      return
    }
    await session.runCommand(text.trim())
    this.#draftStore.setHomeDraft('')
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
        this.#runThreadAction((threadId) => this.requestShare(threadId))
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
          logger.warn('command output copy failed', { error: errorMessageOf(error) }),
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
      this.error.set(`重命名失败：${errorMessageOf(error)}`)
    }
  }

  async setThreadPinned(threadId: string, pinned: boolean): Promise<void> {
    try {
      await this.core.request('threads.setPinned', { threadId, pinned })
      await this.refreshThreads()
    } catch (error) {
      this.error.set(`置顶失败：${errorMessageOf(error)}`)
    }
  }

  notify(
    text: string,
    tone?: AppNoticeTone,
    extra?: { readonly actions?: readonly AppNoticeAction[]; readonly holdMs?: number },
  ): void {
    this.#noticeSeq += 1
    const holdMs = extra?.holdMs ?? (tone === undefined ? undefined : NOTICE_HOLD_MS[tone])
    this.#notice.set({
      id: this.#noticeSeq,
      text,
      ...(tone === undefined ? {} : { tone }),
      ...(extra?.actions === undefined ? {} : { actions: extra.actions }),
      ...(holdMs === undefined ? {} : { holdMs }),
    })
    announce(text)
  }

  dismissNotice(noticeId: number): void {
    if (this.#notice()?.id === noticeId) this.#notice.set(null)
  }

  openSettingsPage = (pageId: string): void => {
    this.#ensureSettingsPage(pageId)
    this.settingsPage.set(pageId)
    this.navigate('settings')
  }

  #ensureSettingsPage(pageId: string): void {
    if (pageId === 'extensions.skills') this.ensureSkills()
  }

  async intelligentUiLoadState(threadId: string, callId: string): Promise<IntelligentUiState | null> {
    try {
      const result = await this.core.request<{ state: IntelligentUiState | null }>('intelligentUi.getState', {
        threadId,
        callId,
      })
      return result.state ?? null
    } catch (error) {
      logger.warn('intelligent-ui state read failed', { threadId, callId, error: errorMessageOf(error) })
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

  async intelligentUiExport(input: StandaloneInput): Promise<string | null> {
    const targetPath = await FileDialog.saveFile({
      title: '导出界面',
      fileName: exportFileNameOf(input.title),
      filters: [{ name: 'HTML', extensions: ['html'] }],
    })
    if (targetPath === null) return null
    NativeShell.writeText(targetPath, standaloneHtml(input))
    return targetPath
  }

  async intelligentUiCopyImage(rect: CaptureRect): Promise<void> {
    const state = windowState()
    if (state === null) {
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
      logger.warn('intelligent ui capture failed', { error: errorMessageOf(error) })
      throw new Error('界面不在窗口的可见区域里')
    }
    if (!dataUrl.startsWith('data:image/png;base64,')) {
      throw new Error('截到的是空图')
    }
    try {
      await Clipboard.writeImage(dataUrl)
    } catch (cause) {
      logger.warn('intelligent ui clipboard write failed', { error: errorMessageOf(cause) })
      throw new Error('没能把图片写进剪贴板')
    }
  }

  intelligentUiShowInFolder(path: string): void {
    void revealPath(path).catch((error: unknown) => {
      logger.warn('intelligent-ui show in folder failed', { error: errorMessageOf(error) })
      this.notify('没能在文件夹中显示，文件可能已被移动', 'error')
    })
  }

  requestShare(threadId: string): void {
    this.#pendingShareThreadId.set(threadId)
  }

  cancelShare(): void {
    this.#pendingShareThreadId.set(null)
  }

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
      logger.warn('thread share failed', { threadId, error: errorMessageOf(error) })
      this.notify(`分享会话失败：${errorMessageOf(error)}`, 'error')
    }
  }

  async exportThread(threadId: string): Promise<void> {
    const thread = this.threads().find((row) => row.id === threadId)
    if (thread === undefined) return
    let targetPath: string | null
    try {
      targetPath = await FileDialog.saveFile({
        title: '导出会话',
        fileName: markdownFileName(thread.title),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      })
    } catch (error) {
      logger.warn('export thread: save dialog failed', { threadId, error: errorMessageOf(error) })
      this.notify(`打开保存对话框失败：${errorMessageOf(error)}`, 'error')
      return
    }
    if (targetPath === null) return
    try {
      await this.core.request('threads.export', { threadId, format: 'markdown', targetPath })
      this.notify('已导出', 'success')
    } catch (error) {
      logger.warn('export thread failed', { threadId, error: errorMessageOf(error) })
      this.notify(`导出会话失败：${errorMessageOf(error)}`, 'error')
    }
  }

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
      logger.warn('session id copy failed', { threadId, error: errorMessageOf(error) })
      this.notify('复制失败，请重试', 'error')
    }
  }

  async createAutomationFromThread(threadId: string): Promise<void> {
    const thread = this.threads().find((row) => row.id === threadId)
    if (thread === undefined) return
    const prompt = await this.#firstUserPrompt(threadId)
    this.#automationRequestSeq += 1
    this.#automationRequest.set({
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

  openAutomation(automationId: string): void {
    this.#automationRequestSeq += 1
    this.#automationRequest.set({ id: this.#automationRequestSeq, draft: null, automationId })
    this.navigate('automations')
  }

  consumeAutomationRequest(requestId: number): void {
    if (this.#automationRequest()?.id === requestId) this.#automationRequest.set(null)
  }

  runAutomation(automationId: string): void {
    this.#ensureAutomations()
    void this.automations()?.runNow(automationId)
  }

  automationExists = (automationId: string): boolean =>
    this.automations()
      ?.items()
      .some((row) => row.id === automationId) ?? false

  automationEnabledCount = (): number =>
    this.automations()
      ?.items()
      .filter((row) => row.enabled).length ?? 0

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
      logger.warn('automation prefill: first user prompt failed', { threadId, error: errorMessageOf(error) })
    } finally {
      if (subscribed) {
        try {
          await this.core.request('timeline.unsubscribe', args)
        } catch (error) {
          logger.warn('automation prefill: timeline unsubscribe failed', { threadId, error: errorMessageOf(error) })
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
      this.notify('会话已归档，可', 'success', {
        holdMs: 3000,
        actions: [
          { label: '撤销', run: () => void this.#unarchiveThread(threadId) },
          {
            label: '筛选已归档会话',
            prefix: '或',
            run: () => this.openSettingsPage('conversation.archived'),
          },
        ],
      })
    } catch (error) {
      this.error.set(`归档失败：${errorMessageOf(error)}`)
    }
  }

  async #unarchiveThread(threadId: string): Promise<void> {
    try {
      await this.core.request('threads.setArchived', { threadId, archived: false })
      await this.refreshThreads()
    } catch (error) {
      logger.warn('conversation action failed', { action: 'unarchive', threadId, error: errorMessageOf(error) })
    }
  }

  async deleteThread(threadId: string): Promise<void> {
    try {
      await this.core.request('threads.delete', { threadId })
      if (this.activeThreadId() === threadId) await this.closeThread()
      await this.refreshThreads()
    } catch (error) {
      this.error.set(`删除失败：${errorMessageOf(error)}`)
    }
  }

  subagentTabsOf = (threadId: string | null = this.activeThreadId()): readonly SubagentTab[] =>
    threadId === null ? [] : (this.subagentTabs().get(threadId) ?? [])

  subagentSession = (threadId: string | null, agentId: string): ThreadSession | null =>
    threadId === null ? null : (this.#subagentSessions.get(`${threadId}#${agentId}`) ?? null)

  #ensureSubagentSession(threadId: string, agentId: string): ThreadSession {
    const key = `${threadId}#${agentId}`
    const held = this.#subagentSessions.get(key)
    if (held !== undefined) return held
    const session = new ThreadSession(this.core, threadId, logger, this.#draftStore.attachmentPreviewOf, agentId)
    this.#subagentSessions.set(key, session)
    void session.start()
    return session
  }

  #disposeSubagentSessions(): void {
    for (const session of this.#subagentSessions.values()) session.dispose()
    this.#subagentSessions.clear()
  }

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
    this.#dock.show(threadId, pane)
  }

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

  async steerSubagent(agentId: string, text: string): Promise<void> {
    const threadId = this.activeThreadId()
    if (threadId === null) return
    await this.core.request('subagents.steer', { threadId, agentId, text })
  }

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
      this.notify(`停止后台任务失败：${errorMessageOf(error)}`, 'error')
      return false
    }
  }

  #forgetThreadUi(threadId: string): void {
    const prefix = `${threadId}#`
    for (const [key, session] of this.#subagentSessions) {
      if (!key.startsWith(prefix)) continue
      session.dispose()
      this.#subagentSessions.delete(key)
    }
    const tabs = this.subagentTabs()
    if (tabs.has(threadId)) {
      const next = new Map(tabs)
      next.delete(threadId)
      this.subagentTabs.set(next)
    }
    this.#draftStore.forget(threadId)
    const unread = this.doneUnread()
    if (unread.has(threadId)) {
      const next = new Set(unread)
      next.delete(threadId)
      this.doneUnread.set(next)
    }
  }

  #syncSubagentPanes(threadId: string | null): void {
    const tabs = this.subagentTabsOf(threadId)
    const paneIds = tabs.map((tab): SubagentPaneId => `subagent:${tab.agentId}`)
    this.#dock.setSubagentPanes(paneIds)
    if (threadId !== null) {
      this.#dock.remember(threadId)
      for (const tab of tabs) this.#ensureSubagentSession(threadId, tab.agentId)
    }
  }

  async openThread(threadId: string): Promise<void> {
    if (this.activeThreadId() === threadId) return
    this.#dock.remember(this.activeThreadId())
    this.doneUnread.update((held) => {
      if (!held.has(threadId)) return held
      return new Set([...held].filter((id) => id !== threadId))
    })
    this.#disposeSubagentSessions()
    this.#disposeSession()
    const thread = this.threads().find((row) => row.id === threadId)
    const workspaceChanged = thread !== undefined && this.activeWorkspaceId() !== thread.workspaceId
    if (workspaceChanged) {
      this.#workspace.select(thread.workspaceId)
    }
    const session = new ThreadSession(this.core, threadId, logger, this.#draftStore.attachmentPreviewOf)
    batch(() => {
      this.#dock.restore(threadId)
      this.activeThreadId.set(threadId)
      this.session.set(session)
      this.turnChanges.set([])
      this.threadWorktree.set(null)
      this.surface.set('home')
    })
    const started = session.start()
    this.#syncSubagentPanes(threadId)
    this.#dock.remember(threadId)
    if (workspaceChanged) this.#git.reconcile()
    void this.refreshThreadWorktree(threadId)
    await started
    if (this.activeThreadId() === threadId && this.session() === session) {
      void this.refreshTurnChanges(threadId)
    }
  }

  async closeThread(): Promise<void> {
    const threadId = this.activeThreadId()
    const workspace = this.currentWorkspace()
    this.#dock.remember(threadId)
    this.#disposeSubagentSessions()
    this.#disposeSession()
    this.#beginRefresh('turnChanges')
    batch(() => {
      this.#dock.restore(null)
      this.turnChanges.set([])
      this.activeThreadId.set(null)
      this.session.set(null)
      this.threadWorktree.set(null)
      this.surface.set('home')
    })
    this.#syncSubagentPanes(null)
    if (workspace !== null && workspace.mode === 'worktree' && workspace.sourceWorkspaceId !== null) {
      this.#workspace.select(workspace.sourceWorkspaceId)
      this.#git.reconcile()
    }
  }

  draft = (): string => this.#draftStore.draft()

  setDraft = (text: string): void => {
    this.#draftStore.setDraft(text)
  }

  setHomeDraft = (text: string): void => {
    this.#draftStore.setHomeDraft(text)
  }

  insertDraft = (threadId: string, text: string): void => {
    this.#draftStore.insertDraft(threadId, text)
  }

  async deliverPickedElement(picked: PickedElementView): Promise<void> {
    if (this.activeThreadId() === null && this.surface() !== 'home') this.navigate('home')
    const threadId = this.activeThreadId()
    const key = threadId ?? HOME_ATTACHMENT_KEY
    const bumpDraft = (): void => {
      this.#draftStore.bumpRevision()
    }
    await deliverPickedElement(picked, {
      addReport: async (name, mime, bytes) => {
        await this.#draftStore.importEntries(key, [{ name, mime, bytes }])
      },
      currentDraft: () => (threadId === null ? this.homeDraft() : this.draft()),
      setDraft: (text) => {
        if (threadId === null) {
          this.#draftStore.setHomeDraft(text)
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
        logger.warn(message, cause === undefined ? {} : { error: errorMessageOf(cause) })
        this.notify(message, 'error')
      },
    })
  }

  attachmentsFor = (key: string): readonly DraftAttachmentView[] => this.#draftStore.attachmentsFor(key)

  homeAttachments = (): readonly DraftAttachmentView[] => this.#draftStore.homeAttachments()

  activeAttachments = (): readonly DraftAttachmentView[] => this.#draftStore.activeAttachments()

  addAttachments = async (key: string): Promise<void> => {
    await this.#draftStore.addAttachments(key)
  }

  addPastedAttachments = async (
    key: string,
    files: readonly ComposerPastedFile[],
    tooLarge: readonly string[],
  ): Promise<void> => {
    await this.#draftStore.addPastedAttachments(key, files, tooLarge)
  }

  addHomePastedAttachments = async (
    files: readonly ComposerPastedFile[],
    tooLarge: readonly string[],
  ): Promise<void> => {
    await this.#draftStore.addHomePastedAttachments(files, tooLarge)
  }

  addActivePastedAttachments = async (
    files: readonly ComposerPastedFile[],
    tooLarge: readonly string[],
  ): Promise<void> => {
    await this.#draftStore.addActivePastedAttachments(files, tooLarge)
  }

  addDroppedAttachments = async (key: string, uris: readonly string[]): Promise<void> => {
    await this.#draftStore.addDroppedAttachments(key, uris)
  }

  addHomeDroppedAttachments = async (uris: readonly string[]): Promise<void> => {
    await this.#draftStore.addHomeDroppedAttachments(uris)
  }

  addActiveDroppedAttachments = async (uris: readonly string[]): Promise<void> => {
    await this.#draftStore.addActiveDroppedAttachments(uris)
  }

  removeAttachment = (key: string, attachmentId: string): void => {
    this.#draftStore.removeAttachment(key, attachmentId)
  }

  addHomeAttachments = async (): Promise<void> => this.#draftStore.addHomeAttachments()

  addActiveAttachments = async (): Promise<void> => {
    await this.#draftStore.addActiveAttachments()
  }

  async sendToActiveThread(
    text: string,
    skills: readonly string[] = [],
    deliverAs: ComposerDelivery = 'turn',
  ): Promise<void> {
    const id = this.activeThreadId()
    const session = this.session()
    if (id === null || session === null) return
    const attachments = this.attachmentsFor(id)
    try {
      await session.send(
        text,
        deliverAs,
        attachments.map((attachment) => attachment.id),
        attachmentPreviewsOf(attachments),
        skills,
      )
      this.#draftStore.setAttachments(id, [])
      this.error.set(null)
    } catch (error) {
      this.error.set(`提交失败：${errorMessageOf(error)}`)
      this.#draftStore.restoreDraft(id, text)
    }
  }

  restoreWithdrawn = (restored: WithdrawnMessage): void => {
    const id = this.activeThreadId()
    if (id === null) return
    this.setDraft(restored.text)
    const existing = this.attachmentsFor(id)
    const known = new Set(existing.map((attachment) => attachment.id))
    const incoming: DraftAttachmentView[] = restored.attachments.flatMap((attachment) => {
      if (known.has(attachment.id)) return []
      known.add(attachment.id)
      return [
        {
          id: attachment.id,
          name: attachment.name,
          mime: attachment.mime,
          size: attachment.size,
          kind: attachment.kind,
          previewUrl: attachment.previewUrl,
          ...(attachment.sha256 === undefined ? {} : { sha256: attachment.sha256 }),
          ...(attachment.previewData === undefined ? {} : { previewData: attachment.previewData }),
        },
      ]
    })
    if (incoming.length > 0) this.#draftStore.setAttachments(id, [...existing, ...incoming])
    this.#draftStore.bumpRevision()
    this.focusComposer()
  }

  focusComposer = (): void => {
    this.composerFocus.update((value) => value + 1)
  }

  requestRenameThread = (): void => {
    if (this.activeThreadId() !== null) this.renameRequest.update((value) => value + 1)
  }

  requestReviewCommit = (): void => {
    if (this.activeThreadId() === null) return
    this.openDockPanel('review')
    this.reviewCommitRequest.update((value) => value + 1)
  }

  async openWorkspaceFromDialog(): Promise<void> {
    try {
      const path = await FileDialog.openFolder({ title: '选择工作文件夹' })
      if (path !== null) await this.addWorkspace(path)
    } catch (error) {
      this.error.set(`选择文件夹失败：${errorMessageOf(error)}`)
    }
  }

  async pickWorkspaceFolder(): Promise<string | null> {
    try {
      return await FileDialog.openFolder({ title: '选择工作文件夹' })
    } catch (error) {
      this.error.set(`选择文件夹失败：${errorMessageOf(error)}`)
      return null
    }
  }

  async installSkillFrom(kind: 'directory' | 'zip'): Promise<void> {
    let path: string | null
    try {
      path =
        kind === 'directory'
          ? await FileDialog.openFolder({ title: '选择技能文件夹' })
          : await FileDialog.openFile({
              title: '选择技能包',
              filters: [{ name: 'Zip archive', extensions: ['zip'] }],
            })
    } catch (error) {
      this.notify(`选择技能${kind === 'directory' ? '文件夹' : '包'}失败：${errorMessageOf(error)}`, 'error')
      return
    }
    if (path === null) return
    const session = this.ensureSkills()
    await session.install(kind, path)
    const failure = session.failure()
    if (failure === null) this.notify('技能已安装', 'success')
    else this.notify(`技能安装失败：${failure}`, 'error')
  }

  async forkThread(): Promise<void> {
    await this.forkThreadAt()
  }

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
      this.error.set(`分支对话失败：${errorMessageOf(error)}`)
    }
  }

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
        this.#draftStore.seedDraft(forked.id, text)
        this.turnChanges.set([])
      }
      await this.openThread(forked.id)
      this.error.set(null)
    } catch (error) {
      this.error.set(`重写对话失败：${errorMessageOf(error)}`)
    }
  }

  retryActiveThread = (): void => {
    const session = this.session()
    if (session === null) return
    void session.runRetry().catch((error: unknown) => {
      this.notify(`重试失败：${errorMessageOf(error)}`, 'error')
    })
  }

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

function markdownFileName(title: string): string {
  const base =
    title
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim()
      .slice(0, 80) || '对话'
  return `${base}.md`
}

function attachmentPreviewsOf(attachments: readonly DraftAttachmentView[]): ReadonlyMap<string, string> {
  return new Map(
    attachments.flatMap((attachment) =>
      attachment.previewData === undefined ? [] : [[attachment.id, attachment.previewData] as const],
    ),
  )
}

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
