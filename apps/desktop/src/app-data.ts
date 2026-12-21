import { AgentSettingsSession } from '@poietica/feature-agent-settings/ui/session'
import {
  bytesToBase64,
  collectDraftAttachmentIds,
  type DraftAttachmentView,
  dropMissingDraftAttachments,
  fileUriToPath,
  hydrateDraftAttachmentPreviews,
  MAX_DRAFT_ATTACHMENT_BYTES,
  parseDraftAttachments,
  previewSrcOfBytes,
  serializeDraftAttachments,
} from '@poietica/feature-attachments/ui'
import type { AutomationOpenRequest } from '@poietica/feature-automations/ui'
import { AutomationsSession } from '@poietica/feature-automations/ui/session'
import { DEFAULT_SCHEDULE, localTimeZone } from '@poietica/feature-automations/ui/view'
import { deliverPickedElement, type PickedElementView } from '@poietica/feature-browser/ui/pick'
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
} from '@poietica/feature-composer/ui'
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
} from '@poietica/feature-conversation/ui'
import { ArchivedSession } from '@poietica/feature-conversation/ui/archived'
import { SkillsSession } from '@poietica/feature-extensions/ui'
import { McpSession } from '@poietica/feature-extensions/ui/mcp'
import { FilesSession } from '@poietica/feature-files/ui/session'
import {
  type CaptureRect,
  captureAreaOf,
  exportFileNameOf,
  type IntelligentUiState,
  type StandaloneInput,
  standaloneHtml,
} from '@poietica/feature-intelligent-ui/ui'
import { ModelRolesSession } from '@poietica/feature-models/ui/roles'
import { ModelsSession } from '@poietica/feature-models/ui/session'
import { StorageSession } from '@poietica/feature-platform/ui/storage'
import { PolicyGrantsSession } from '@poietica/feature-policy/ui'
import type { Preferences, PreferencesPatch } from '@poietica/feature-preferences/contract'
import { PythonSession } from '@poietica/feature-python/ui'
import { PrSession } from '@poietica/feature-review/ui/pr'
import { ReviewSession } from '@poietica/feature-review/ui/session'
import { UsageSession } from '@poietica/feature-usage/ui/session'
import {
  deliverCurrentWorkspace,
  discardCurrentWorkspace,
  isolateCurrentWorkspace,
  type WorkspaceCommandHost,
} from '@poietica/feature-workspaces/ui/commands'
import { announce, Clipboard, Picker, setColorScheme, signal } from 'nsh'
import { openPath, pickSavePath, revealPath, windowState } from 'nsh/desktop'
import path from 'path'
import { NativeCapture, NativeDialog, NativeShell } from 'poietica-native'
import { commandNoticeOf } from './host/command-output'
import { CoreClient, type CoreStatus } from './host/core-client'
import { logger } from './host/log'

export type SubagentPaneId = `subagent:${string}`
export type DockPaneId = 'auxiliary' | 'files' | 'review' | 'terminal' | 'browser' | SubagentPaneId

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
  readonly mode?: 'local' | 'isolated'
}

export const HOME_ATTACHMENT_KEY = '@home'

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

export type Surface = 'home' | 'models' | 'review' | 'files' | 'usage' | 'browser' | 'automations' | 'settings'

export class AppData {
  readonly core: CoreClient
  readonly status: () => CoreStatus
  readonly version: () => string
  readonly threads = signal<readonly ThreadRow[]>([])
  readonly providers = signal<readonly ProviderRow[]>([])
  readonly providersLoaded = signal(false)
  readonly workspaces = signal<readonly WorkspaceRow[]>([])
  readonly models = signal<readonly ModelRow[]>([])
  readonly defaultModel = signal<{ readonly provider: string; readonly id: string } | null>(null)
  readonly preferences = signal<Preferences | null>(null)
  readonly error = signal<string | null>(null)
  readonly notice = signal<AppNotice | null>(null)
  readonly doneUnread = signal<ReadonlySet<string>>(new Set())
  readonly automationRequest = signal<AutomationOpenRequest | null>(null)
  readonly surface = signal<Surface>('home')
  readonly activeWorkspaceId = signal<string | null>(null)
  readonly addWorkspaceOpen = signal(false)
  readonly settingsPage = signal('preferences.general')
  readonly dockOpen = signal(false)
  readonly skillsDockOpen = signal(false)
  readonly dockPanes = signal<readonly DockPaneId[]>([])
  readonly dockPanel = signal<DockPaneId>('files')
  readonly #dockByThread = new Map<string, ThreadDock>()
  readonly subagentTabs = signal<ReadonlyMap<string, readonly SubagentTab[]>>(new Map())
  readonly dockFullscreen = signal(false)
  readonly mascotAutoTour = signal(true)
  readonly mascotFollowPointer = signal(true)
  readonly keymap = signal<Readonly<Record<string, string | null>>>({})
  readonly commandCatalog = signal<readonly SlashCommandWire[]>([])
  readonly contextOpenRequest = signal(0)
  readonly controlsOpenRequest = signal<{ readonly seq: number; readonly pane: 'level' | 'model' } | null>(null)
  readonly pendingShareThreadId = signal<string | null>(null)
  readonly titlingThreadId = signal<string | null>(null)
  readonly activeThreadId = signal<string | null>(null)
  readonly session = signal<ThreadSession | null>(null)
  readonly side: SideSession
  readonly composerFocus = signal(0)
  readonly renameRequest = signal(0)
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
  readonly draftControls = signal<readonly SessionConfigControl[]>([])
  readonly draftControlsPending = signal(true)
  readonly postureIntent = signal<string | null>(null)
  readonly gitFacts = signal<StatusGitData | null>(null)
  readonly gitBusy = signal(false)
  readonly turnChanges = signal<readonly TurnChangesView[]>([])
  readonly paletteSkills = signal<readonly PaletteSkill[]>([])
  readonly paletteMcp = signal<readonly PaletteMcpServer[]>([])
  readonly homeDraft = signal('')
  readonly draftRevision = signal(0)
  readonly #drafts = signal<ReadonlyMap<string, string>>(new Map())
  readonly draftAttachments = signal<ReadonlyMap<string, readonly DraftAttachmentView[]>>(new Map())
  readonly #subagentSessions = new Map<string, ThreadSession>()
  #draftRefChain: Promise<void> = Promise.resolve()
  #draftRefsQueued = false
  readonly #unsubscribes: (() => void)[] = []
  #noticeSeq = 0
  #automationRequestSeq = 0
  #startedAt = Date.now()
  #threadsLoaded = false
  #startupLogged = false
  #gitSeq = 0
  #threadsSeq = 0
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
      this.core.on('threads.updated', (params) => this.#applyThreadUpdate(params as ThreadRow)),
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
      this.core.on('models.changed', () => void Promise.allSettled([this.refreshProviders(), this.refreshModels()])),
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
      this.refreshKeymap(),
      this.refreshPostureIntent().then(() => this.refreshDraftControls()),
    ])
  }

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

  async refreshPaletteToolkit(): Promise<void> {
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
    if (this.currentWorkspace() === null) return false
    this.gitBusy.set(true)
    try {
      await this.#requestSwitchBranch(branch)
      return true
    } catch (error) {
      this.notify(`切换分支失败：${stringify(error)}`, 'error')
      return false
    } finally {
      this.gitBusy.set(false)
    }
  }

  createGitBranch = async (branch: string): Promise<boolean> => {
    if (this.currentWorkspace() === null) return false
    this.gitBusy.set(true)
    try {
      await this.#requestCreateBranch(branch)
      return true
    } catch (error) {
      this.notify(`新建分支失败：${stringify(error)}`, 'error')
      return false
    } finally {
      this.gitBusy.set(false)
    }
  }

  async #requestSwitchBranch(branch: string): Promise<void> {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    await this.core.request('git.switchBranch', { workspaceId: workspace.id, branch })
    await this.refreshGitFacts()
  }

  async #requestCreateBranch(branch: string): Promise<void> {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    await this.core.request('git.createBranch', { workspaceId: workspace.id, branch })
    await this.refreshGitFacts()
  }

  commitGit = async (message: string, stageAll: boolean, push: boolean): Promise<void> => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    this.gitBusy.set(true)
    try {
      await this.core.request('git.commit', { workspaceId: workspace.id, message, stageAll })
      if (push) await this.core.request('git.push', { workspaceId: workspace.id })
      await this.refreshGitFacts()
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
      await this.refreshGitFacts()
    } catch (error) {
      this.notify(`推送失败：${stringify(error)}`, 'error')
    } finally {
      this.gitBusy.set(false)
    }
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
      this.dockPanel.set('files')
      this.dockPanes.update((held) => (held.includes('files') ? held : [...held, 'files']))
      this.dockOpen.set(true)
      this.#rememberDock(threadId)
    } catch (error) {
      this.notify(`打开改动失败：${stringify(error)}`, 'error')
    }
  }

  async switchBranch(branch: string): Promise<void> {
    try {
      await this.#requestSwitchBranch(branch)
    } catch (error) {
      this.error.set(`切换分支失败：${stringify(error)}`)
    }
  }

  async createBranch(branch: string): Promise<void> {
    try {
      await this.#requestCreateBranch(branch)
    } catch (error) {
      this.error.set(`新建分支失败：${stringify(error)}`)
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
          this.#draftControlsSeq += 1
          this.draftControls.update((held) =>
            held.map((control) => (control.id === 'permission' ? { ...control, current: value } : control)),
          )
          this.postureIntent.set(value)
          void this.core
            .request('uiState.set', { key: 'conversation.permissionPosture', value })
            .catch((error: unknown) => logger.warn('permission posture save failed', { error: stringify(error) }))
          void this.refreshDraftControls()
        }
        return
      }
      this.draftControls.update((held) =>
        held.map((control) => (control.id === controlId ? { ...control, current: value } : control)),
      )
    } catch (error) {
      this.error.set(`控件更新失败：${stringify(error)}`)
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
    this.threads.set(next)
    if (finished) this.doneUnread.update((set) => new Set([...set, thread.id]))
    const titling = this.titlingThreadId()
    if (titling === thread.id && thread.title !== this.#titlingBaseTitle) this.endTitling()
  }

  async refreshThreads(): Promise<void> {
    const seq = ++this.#threadsSeq
    try {
      const result = await this.core.request<{ threads: ThreadRow[] }>('threads.list', { includeArchived: true })
      if (seq !== this.#threadsSeq) return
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
      const alive = new Set(result.threads.map((thread) => thread.id))
      for (const id of [...this.#dockByThread.keys()]) {
        if (!alive.has(id)) this.#dockByThread.delete(id)
      }
      const subagents = this.subagentTabs()
      const keptSubagents = new Map([...subagents].filter(([id]) => alive.has(id)))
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
      this.error.set(null)
      this.#logStartupReady()
    } catch (error) {
      if (seq === this.#threadsSeq) this.error.set(`threads: ${stringify(error)}`)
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

  async refreshDraftAttachments(): Promise<void> {
    try {
      const result = await this.core.request<{ value: unknown }>('uiState.get', {
        key: 'conversation.draftAttachments',
      })
      this.draftAttachments.set(parseDraftAttachments(result.value))
      this.#scheduleDraftRefs()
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

  ensureAgentSettings(): AgentSettingsSession {
    const held = this.agentSettings()
    if (held !== null) return held
    const session = new AgentSettingsSession(this.core)
    this.agentSettings.set(session)
    return session
  }

  #rememberDock(threadId: string | null = this.activeThreadId()): void {
    if (threadId === null) return
    this.#dockByThread.set(threadId, {
      open: this.dockOpen(),
      panes: this.dockPanes(),
      panel: this.dockPanel(),
    })
  }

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

  openFilePreview = (path: string): void => {
    if (this.activeThreadId() === null) return
    this.#ensureFiles()
    void this.files()?.openFile(path)
    this.dockPanel.set('files')
    this.dockPanes.update((held) => (held.includes('files') ? held : [...held, 'files']))
    this.dockOpen.set(true)
    this.#rememberDock()
  }

  openWorkspaceFile = (relativePath: string): void => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    void openPath(path.resolve(workspace.path, relativePath)).catch((error: unknown) => {
      logger.warn('open workspace file failed', { error: stringify(error), path: relativePath })
    })
  }

  openWorkspaceFolder = (): void => {
    const workspace = this.currentWorkspace()
    if (workspace === null) return
    void openPath(workspace.path).catch((error: unknown) => {
      logger.warn('open workspace folder failed', { error: stringify(error) })
    })
  }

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

  #applyWorkspace(workspaceId: string): void {
    this.activeWorkspaceId.set(workspaceId)
    this.review()?.setWorkspace(workspaceId)
    this.files()?.setWorkspace(workspaceId)
    void this.refreshPaletteToolkit()
    void this.refreshCommandCatalog()
  }

  selectWorkspace = (workspaceId: string): void => {
    if (this.activeWorkspaceId() === workspaceId) return
    this.#applyWorkspace(workspaceId)
    this.#reconcileGit()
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
      this.error.set(`创建项目失败：${stringify(error)}`)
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
      if (this.activeWorkspaceId() === workspaceId) this.activeWorkspaceId.set(null)
      await Promise.all([this.refreshWorkspaces(), this.refreshThreads()])
      this.error.set(null)
    } catch (error) {
      this.error.set(`删除项目失败：${stringify(error)}`)
    }
  }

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
        this.#reconcileGit()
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

  async startThread(prompt: string, skills: readonly string[] = []): Promise<void> {
    const session = await this.#openDraftThread()
    if (session === null) return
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
      this.#setAttachments(HOME_ATTACHMENT_KEY, [])
      this.homeDraft.set('')
    } catch (error) {
      this.error.set(`提交失败：${stringify(error)}`)
    }
  }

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
    announce(text)
  }

  openSettingsPage = (pageId: string): void => {
    this.settingsPage.set(pageId)
    this.navigate('settings')
    if (pageId === 'usage.overview') this.ensureUsage()
    if (pageId.startsWith('agent-settings.')) this.ensureAgentSettings()
    if (pageId === 'conversation.archived') this.ensureArchived()
    if (pageId === 'extensions.skills') this.ensureSkills()
    if (pageId === 'extensions.mcp') this.ensureMcp()
    if (pageId === 'policy.grants') this.ensurePolicyGrants()
    if (pageId === 'platform.storage') this.ensureStorage()
  }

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

  async intelligentUiExport(input: StandaloneInput): Promise<string | null> {
    const targetPath = await pickSavePath({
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
    void revealPath(path).catch((error: unknown) => {
      logger.warn('intelligent-ui show in folder failed', { error: stringify(error) })
      this.notify('打开文件夹失败', 'error')
    })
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
      logger.warn('thread share failed', { threadId, error: stringify(error) })
      this.notify(`分享会话失败：${stringify(error)}`, 'error')
    }
  }

  async exportThread(threadId: string): Promise<void> {
    const thread = this.threads().find((row) => row.id === threadId)
    if (thread === undefined) return
    let targetPath: string | null
    try {
      targetPath = await pickSavePath({
        title: '导出会话',
        fileName: markdownFileName(thread.title),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      })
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

  openAutomation(automationId: string): void {
    this.#automationRequestSeq += 1
    this.automationRequest.set({ id: this.#automationRequestSeq, draft: null, automationId })
    this.navigate('automations')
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
      await this.archived()?.load()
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
      this.error.set(`归档失败：${stringify(error)}`)
    }
  }

  async #unarchiveThread(threadId: string): Promise<void> {
    try {
      await this.core.request('threads.setArchived', { threadId, archived: false })
      await this.refreshThreads()
      await this.archived()?.load()
    } catch (error) {
      logger.warn('conversation action failed', { action: 'unarchive', threadId, error: stringify(error) })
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

  subagentTabsOf = (threadId: string | null = this.activeThreadId()): readonly SubagentTab[] =>
    threadId === null ? [] : (this.subagentTabs().get(threadId) ?? [])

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
      this.notify(`停止后台任务失败：${stringify(error)}`, 'error')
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
    const drafts = this.#drafts()
    if (drafts.has(threadId)) {
      const next = new Map(drafts)
      next.delete(threadId)
      this.#drafts.set(next)
      void this.core
        .request('uiState.set', { key: 'conversation.drafts', value: Object.fromEntries(next) })
        .catch((error: unknown) => logger.warn('draft delete failed', { error: stringify(error) }))
    }
    const attachments = this.draftAttachments()
    if (attachments.has(threadId)) {
      const next = new Map(attachments)
      next.delete(threadId)
      this.draftAttachments.set(next)
      this.#persistAttachments(next)
      this.#scheduleDraftRefs()
    }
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
    if (thread !== undefined && this.activeWorkspaceId() !== thread.workspaceId) {
      this.#applyWorkspace(thread.workspaceId)
    }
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

  #attachmentPreviewOf = async (attachment: {
    readonly kind: 'image' | 'file'
    readonly mime: string
    readonly sha256?: string
  }): Promise<string | undefined> => {
    const sha = attachment.sha256
    if (attachment.kind !== 'image' || sha === undefined || sha.length < 2) return undefined
    try {
      const bytes = await this.core.readAttachmentBytes(sha)
      return previewSrcOfBytes(bytes, attachment.mime)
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
        const previewData = attachment.kind === 'image' ? previewSrcOfBytes(entry.bytes, attachment.mime) : undefined
        added.push(previewData === undefined ? attachment : { ...attachment, previewData })
      } catch (error) {
        this.notify(`添加附件失败：${stringify(error)}`, 'error')
      }
    }
    if (added.length > 0) this.#setAttachments(key, [...this.attachmentsFor(key), ...added])
  }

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

  async addDroppedAttachments(key: string, uris: readonly string[]): Promise<void> {
    const paths = uris.map(fileUriToPath).filter((path): path is string => path !== null)
    if (paths.length === 0) return
    try {
      const result = await this.core.request<{ readonly attachments: readonly DraftAttachmentView[] }>(
        'attachments.importPaths',
        { paths },
      )
      if (result.attachments.length > 0) {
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
      this.#setAttachments(id, [])
      this.error.set(null)
    } catch (error) {
      this.error.set(`提交失败：${stringify(error)}`)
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
    if (incoming.length > 0) this.#setAttachments(id, [...existing, ...incoming])
    this.draftRevision.update((value) => value + 1)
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
      const path = await NativeDialog.pickFolder('选择工作文件夹')
      if (path !== null) await this.addWorkspace(path)
    } catch (error) {
      this.error.set(`选择文件夹失败：${stringify(error)}`)
    }
  }

  async pickWorkspaceFolder(): Promise<string | null> {
    try {
      return await NativeDialog.pickFolder('选择工作文件夹')
    } catch (error) {
      this.error.set(`选择文件夹失败：${stringify(error)}`)
      return null
    }
  }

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
      this.error.set(`分支对话失败：${stringify(error)}`)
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
        this.#drafts.update((held) => new Map(held).set(forked.id, text))
        this.turnChanges.set([])
      }
      await this.openThread(forked.id)
      this.error.set(null)
    } catch (error) {
      this.error.set(`重写对话失败：${stringify(error)}`)
    }
  }

  retryActiveThread = (): void => {
    const session = this.session()
    if (session === null) return
    void session.runRetry().catch((error: unknown) => {
      this.notify(`重试失败：${stringify(error)}`, 'error')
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

function stringify(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
