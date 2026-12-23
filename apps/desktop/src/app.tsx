import { AgentFace, agentColor, Banner, ConfirmDialog, Icon, Spinner } from '@poietica/design-system'
import { AgentSettingsPage, CapabilitiesPage } from '@poietica/feature-agent-settings/ui'
import { AutomationsPage } from '@poietica/feature-automations/ui'
import { AUTOMATION_TOOL_NAME, AutomationToolCard } from '@poietica/feature-automations/ui/tool-card'
import { BrowserPage } from '@poietica/feature-browser/ui'
import { BrowserRuntime } from '@poietica/feature-browser/ui/runtime'
import {
  Home,
  SubagentPanel,
  type ThreadSession,
  ThreadView,
  type ToolCardRenderer,
} from '@poietica/feature-conversation/ui'
import { ArchivedPage } from '@poietica/feature-conversation/ui/archived'
import { AuxiliaryChatPanel } from '@poietica/feature-conversation/ui/auxiliary'
import { SkillDocumentPane, SkillsPage } from '@poietica/feature-extensions/ui'
import { McpPage } from '@poietica/feature-extensions/ui/mcp'
import { FilesDockPlaceholder } from '@poietica/feature-files/ui/dock'
import { FilesPanel } from '@poietica/feature-files/ui/panel'
import type { FilesSession } from '@poietica/feature-files/ui/session'
import { PanelPlaceholder } from '@poietica/feature-files/ui/viewer'
import {
  type CardBanner,
  IntelligentUiCard,
  type IntelligentUiState,
  type StandaloneInput,
} from '@poietica/feature-intelligent-ui/ui'
import { ModelsPage } from '@poietica/feature-models/ui'
import { ModelRolesGroup } from '@poietica/feature-models/ui/roles'
import { AboutPage } from '@poietica/feature-platform/ui/about'
import { StoragePage } from '@poietica/feature-platform/ui/storage'
import { PolicyGrantsPage } from '@poietica/feature-policy/ui'
import type { Preferences } from '@poietica/feature-preferences/contract'
import { AppearanceSettingsPage, GeneralSettingsPage } from '@poietica/feature-preferences/ui'
import { KeymapPage } from '@poietica/feature-preferences/ui/keymap'
import { KEYMAP_COMMANDS, keyBindingsOf } from '@poietica/feature-preferences/ui/keymap-commands'
import { PythonKernelGroup } from '@poietica/feature-python/ui'
import { ReviewDockPanel } from '@poietica/feature-review/ui/dock'
import { CodeReviewPage } from '@poietica/feature-review/ui/pr'
import { spawnLocalShell, TerminalDockPanel } from '@poietica/feature-terminal/ui'
import { TerminalRuntime } from '@poietica/feature-terminal/ui/runtime'
import { Sidebar } from '@poietica/feature-threads/ui'
import { UsagePage } from '@poietica/feature-usage/ui'
import { WorkspaceDialog } from '@poietica/feature-workspaces/ui'
import { Dock, type DockTabItem, SettingsNavigation, type SettingsNavPage, WindowShell } from '@poietica/workbench'
import {
  appInfo,
  ErrorBoundary,
  effect,
  fpsEnabled,
  type JSX,
  keymap,
  Notifications,
  openUrl,
  setFpsEnabled,
  signal,
  Text,
  token,
  View,
} from 'nsh'
import { Scrollbar } from 'nsh/base'
import { Menu, type MenuItem, Window, type WindowRef } from 'nsh/desktop'
import { NativeDialog } from 'poietica-native'
import { AppData, type DockPaneId, HOME_ATTACHMENT_KEY } from './app-data'
import { logger } from './host/log'
import { savedWindow } from './host/saved-window'
import { createWindowStateWriter, windowStateFileOf } from './host/window-state'
import { UpdateBanner } from './update-banner'
import { UpdateController } from './update-controller'

const DOCS_URL = 'https://github.com/xiaojianc916/poietica/tree/main/docs'
const REPOSITORY_URL = 'https://github.com/xiaojianc916/poietica'

const SETTINGS_GROUPS = [
  { id: 'app', order: 0 },
  { id: 'agent', order: 1 },
  { id: 'system', order: 2 },
] as const

const SETTINGS_PAGES: readonly SettingsNavPage[] = [
  { id: 'preferences.general', title: '通用', icon: 'Settings', group: 'app', order: 100 },
  { id: 'preferences.appearance', title: '外观', icon: 'Sun', group: 'app', order: 110 },
  { id: 'models.catalog', title: '模型', icon: 'Cpu', group: 'agent', order: 300 },
  { id: 'agent-settings.memory', title: '记忆', icon: 'Brain', group: 'agent', order: 400 },
  { id: 'agent-settings.persona', title: '个性化', icon: 'Wand', group: 'agent', order: 410 },
  { id: 'extensions.skills', title: '技能', icon: 'PackageOpen', group: 'agent', order: 500 },
  { id: 'extensions.mcp', title: 'MCP', icon: 'Plug', group: 'agent', order: 520 },
  { id: 'preferences.keymap', title: '快捷键', icon: 'Keyboard', group: 'agent', order: 530 },
  { id: 'agent-settings.capabilities', title: '电脑控制', icon: 'Monitor', group: 'agent', order: 540 },
  { id: 'usage.overview', title: '用量', icon: 'Zap', group: 'agent', order: 700 },
  { id: 'conversation.archived', title: '已归档', icon: 'Archive', group: 'agent', order: 710 },
  { id: 'policy.grants', title: '授权管理', icon: 'ShieldCheck', group: 'system', order: 650 },
  { id: 'platform.storage', title: '存储', icon: 'HardDrive', group: 'system', order: 900 },
  { id: 'platform.about', title: '关于', icon: 'Info', group: 'system', order: 1000 },
]

export function PoieticaApp() {
  const data = new AppData()
  const updates = new UpdateController()
  const terminals = new TerminalRuntime(spawnLocalShell, () => data.currentWorkspace()?.path ?? null)
  const browsers = new BrowserRuntime()
  const windowStateFile = windowStateFileOf(data.dataRoot)
  const windowStateWriter = createWindowStateWriter(windowStateFile)
  const windowStateOffs: (() => void)[] = []
  const savePlacement = (node: WindowRef): void => {
    const state = node.state()
    if (state !== null) windowStateWriter.save(state.placement)
  }
  const pendingDelete = signal<string | null>(null)
  const pointer = signal<{ readonly x: number; readonly y: number } | null>(null)
  const pendingWorkspaceDelete = signal<{ readonly id: string; readonly name: string } | null>(null)
  const askDelete = (threadId: string) => {
    if (data.preferences()?.general.confirmBeforeDelete === true) pendingDelete.set(threadId)
    else void data.deleteThread(threadId)
  }
  const pendingRestart = signal(false)

  effect(() => {
    void data.start()
    return () => {
      for (const off of windowStateOffs.splice(0)) off()
      windowStateWriter.dispose()
      updates.dispose()
      terminals.dispose()
      data.dispose()
    }
  })

  effect(() => {
    const preferences = data.preferences()
    if (preferences !== null) updates.scheduleAutoCheck(preferences.updates.autoCheck)
  })

  effect(() => {
    const bindings = keyBindingsOf(KEYMAP_COMMANDS, data.keymap())
    const bound = new Map<string, () => void>()
    const handlers: Record<string, () => void> = {}
    for (const binding of bindings) {
      const action = keymapAction(data, binding.commandId, askDelete, terminals, browsers)
      if (action === undefined) continue
      bound.set(binding.commandId, action)
      handlers[binding.keystroke] = action
    }
    let unbind = (): void => undefined
    try {
      unbind = keymap.bind(handlers)
    } catch (error) {
      logger.warn('keymap bind failed', { commands: [...bound.keys()], error: String(error) })
    }
    Menu.setApplicationMenu(applicationMenuOf(KEYMAP_COMMANDS, bindings, bound))
    return () => {
      unbind()
      Menu.setApplicationMenu(null)
    }
  })

  effect(() => {
    Scrollbar.setTheme({
      mode: 'hover',
      motion: { idle: 1200, enter: 120, exit: 120 },
      vertical: {
        style: { width: 5, backgroundColor: 'transparent' },
        thumbStyle: {
          width: 5,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: token('scrollbar-thumb'),
        },
      },
      horizontal: {
        style: { height: 5, backgroundColor: 'transparent' },
        thumbStyle: {
          height: 5,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: token('scrollbar-thumb'),
        },
      },
    })
    return () => Scrollbar.setTheme(null)
  })

  let settledRunning = false
  effect(() => {
    const running = data.session()?.running() ?? false
    const threadId = data.activeThreadId()
    const notify = data.preferences()?.general.notifyOnCompletion === true
    if (settledRunning && !running && notify) {
      const id = threadId === null ? 'turn-done' : `thread:${threadId}`
      void Notifications.show({ id, title: 'Poietica', body: '这一轮已经完成' }).catch(() => undefined)
    }
    settledRunning = running
  })

  effect(() => {
    const off = data.core.on('automations.attention', (params) => {
      const attention = params as {
        readonly runId?: string
        readonly threadId?: string | null
        readonly title?: string
        readonly body?: string
      }
      if (typeof attention.title !== 'string') return
      const id = `automation:${attention.threadId ?? ''}:${attention.runId ?? ''}`
      void Notifications.show({
        id,
        title: attention.title,
        body: typeof attention.body === 'string' ? attention.body : '',
      }).catch(() => undefined)
    })
    return off
  })

  let outputSession: ThreadSession | null = null
  let lastOutputSeq = 0
  effect(() => {
    const session = data.session()
    if (session !== outputSession) {
      outputSession = session
      lastOutputSeq = 0
    }
    const output = session?.commandOutput() ?? null
    if (output === null || output.seq === lastOutputSeq) return
    lastOutputSeq = output.seq
    void Promise.resolve().then(() => data.announceCommandOutput(output))
  })

  effect(() => {
    const off = Notifications.on('press', (press) => {
      const at = press.id.indexOf('thread:')
      if (at === -1) return
      const threadId = press.id.slice(at + 'thread:'.length)
      if (threadId !== '') void data.openThread(threadId)
    })
    return off
  })

  return (
    <Window
      id="main"
      title="Poietica"
      defaultSize={savedWindow?.bounds.size ?? { width: 1280, height: 800 }}
      minSize={{ width: 960, height: 600 }}
      defaultPosition={savedWindow?.bounds.origin ?? 'center'}
      defaultMode={savedWindow?.mode ?? 'normal'}
      ref={(node) => {
        for (const off of [
          node.on('boundsChange', () => savePlacement(node)),
          node.on('modeChange', () => savePlacement(node)),
        ]) {
          windowStateOffs.push(off)
        }
      }}
    >
      <ErrorBoundary fallback={(error) => <CrashScreen error={error} />}>
        <WindowShell
          sidebar={
            data.surface() === 'settings' ? (
              <SettingsNavigation
                pages={SETTINGS_PAGES}
                groups={SETTINGS_GROUPS}
                activeId={data.settingsPage()}
                onSelect={(pageId) => data.openSettingsPage(pageId)}
                onBack={() => data.navigate('home')}
              />
            ) : (
              <Sidebar
                workspaces={data.workspaces()}
                threads={data.threads().map((thread) => ({
                  id: thread.id,
                  title: thread.title,
                  workspaceId: thread.workspaceId,
                  archived: thread.archived,
                  pinned: thread.pinned,
                  updatedAt: thread.updatedAt,
                  state: thread.state,
                  pendingInteraction: thread.pendingInteraction,
                  origin: thread.origin,
                  doneUnread: data.doneUnread().has(thread.id),
                  elapsed: relativeTime(thread.updatedAt),
                }))}
                activeThreadId={data.activeThreadId()}
                activeWorkspaceId={data.currentWorkspace()?.id ?? null}
                surface={data.surface()}
                automationCount={() => data.automationEnabledCount()}
                onOpenThread={(threadId) => void data.openThread(threadId)}
                onNewThread={() => void data.closeThread()}
                onSelectWorkspace={(workspaceId) => data.selectWorkspace(workspaceId)}
                onAddWorkspace={() => data.openAddWorkspace()}
                onCreateThreadIn={(workspaceId) => data.newThreadIn(workspaceId)}
                onRemoveWorkspace={(workspaceId) => {
                  const workspace = data.workspaces().find((row) => row.id === workspaceId)
                  if (workspace !== undefined) pendingWorkspaceDelete.set({ id: workspace.id, name: workspace.name })
                }}
                onRename={(threadId, title) => void data.renameThread(threadId, title)}
                onSetPinned={(threadId, pinned) => void data.setThreadPinned(threadId, pinned)}
                onArchive={(threadId) => void data.archiveThread(threadId)}
                onDelete={askDelete}
                docsUrl={DOCS_URL}
                repositoryUrl={REPOSITORY_URL}
                updatePhase={() => updates.phase()}
                onCheckUpdate={() => {
                  if (updates.phase() === 'ready') {
                    if ((data.session()?.running() ?? false) === false) void updates.install()
                    else pendingRestart.set(true)
                    return
                  }
                  void updates.check(true).then(() => {
                    const state = updates.state()
                    if (state.phase === 'error') data.notify(state.error ?? '检查更新失败', 'error')
                  })
                }}
                onOpenDevtools={() => {
                  if (!appInfo().development) return
                  setFpsEnabled(!fpsEnabled())
                }}
                onOpenUrl={(url) => void openUrl(url)}
                onNavigate={(surface) => data.navigate(surface)}
              />
            )
          }
          main={mainOf(data, browsers, pointer)}
          dock={dockFor(data, terminals, browsers, pointer)}
          onPointerMove={(point) => pointer.set({ x: point.x, y: point.y })}
          onPointerLeave={() => pointer.set(null)}
          dockOpen={dockOpenFor(data)}
          dockFullscreen={dockFullscreenFor(data)}
          dockToggle={data.surface() !== 'settings' && data.activeThreadId() !== null}
          onCloseDock={() => {
            if (data.surface() === 'settings') data.closeSkillsDock()
            else data.closeDock()
          }}
          onToggleDock={() => data.toggleDock()}
        />
      </ErrorBoundary>
      <WorkspaceDialog
        open={data.addWorkspaceOpen()}
        onClose={() => data.closeAddWorkspace()}
        onAdd={(path, name) => void data.addWorkspace(path, name)}
        onBrowse={() => data.pickWorkspaceFolder()}
      />
      <UpdateBanner updates={updates} />
      <If when={data.notice()}>
        {(notice) => (
          <Banner
            text={() => notice().text}
            tone={() => {
              const tone = notice().tone
              return tone === 'success' || tone === 'error' ? tone : undefined
            }}
            icon={() => {
              const tone = notice().tone
              if (tone === 'warning') return 'TriangleAlert'
              if (tone === 'info') return 'Info'
              return undefined
            }}
            actions={() =>
              (notice().actions ?? []).map((action) => ({
                ...(action.prefix === undefined ? {} : { prefix: action.prefix }),
                label: action.label,
                onClick: () => {
                  if (data.notice()?.id === notice().id) data.notice.set(null)
                  action.run()
                },
              }))
            }
            holdMs={() => notice().holdMs}
            onDone={() => {
              if (data.notice()?.id === notice().id) data.notice.set(null)
            }}
          />
        )}
      </If>
      <ConfirmDialog
        testID="share-thread-dialog"
        open={data.pendingShareThreadId() !== null}
        title="分享这条对话？"
        description="会把这条对话加密上传，生成一条链接并复制到剪贴板。拿到链接的人都能打开它。"
        confirmLabel="生成并复制链接"
        onClose={() => data.pendingShareThreadId.set(null)}
        onConfirm={() => {
          const threadId = data.pendingShareThreadId()
          data.pendingShareThreadId.set(null)
          if (threadId !== null) void data.shareThread(threadId)
        }}
      />
      <ConfirmDialog
        testID="restart-update-dialog"
        open={pendingRestart()}
        title="重启并安装"
        description="有对话正在运行，重启将中断它们。"
        confirmLabel="重启并安装"
        destructive
        onClose={() => pendingRestart.set(false)}
        onConfirm={() => {
          pendingRestart.set(false)
          void updates.install()
        }}
      />
      <ConfirmDialog
        testID="delete-thread-dialog"
        open={pendingDelete() !== null}
        title="删除这条对话？"
        description={`「${data.threads().find((thread) => thread.id === pendingDelete())?.title ?? ''}」删除后不能恢复。`}
        confirmLabel="删除"
        destructive
        onClose={() => pendingDelete.set(null)}
        onConfirm={() => {
          const threadId = pendingDelete()
          pendingDelete.set(null)
          if (threadId !== null) void data.deleteThread(threadId)
        }}
      />
      <ConfirmDialog
        testID="delete-workspace-dialog"
        open={pendingWorkspaceDelete() !== null}
        title="删除项目？"
        description={`「${pendingWorkspaceDelete()?.name ?? ''}」会从侧栏移除，其中的对话会一起删除。磁盘上的文件夹不会被删除。`}
        confirmLabel="删除项目"
        destructive
        onClose={() => pendingWorkspaceDelete.set(null)}
        onConfirm={() => {
          const workspace = pendingWorkspaceDelete()
          pendingWorkspaceDelete.set(null)
          if (workspace !== null) void data.removeWorkspace(workspace.id)
        }}
      />
    </Window>
  )
}

function openSettingsPage(data: AppData, pageId: string): void {
  data.openSettingsPage(pageId)
}

function keymapAction(
  data: AppData,
  commandId: string,
  askDelete: (threadId: string) => void,
  terminals: TerminalRuntime,
  browsers: BrowserRuntime,
): (() => void) | undefined {
  switch (commandId) {
    case 'conversation.newThread':
      return () => void data.closeThread()
    case 'conversation.cancelTurn':
      return () => {
        const session = data.session()
        if (session === null || !session.running()) return
        void session.cancel().catch((error: unknown) => {
          logger.warn('keymap cancel failed', { error: String(error) })
          data.notify('停止运行失败', 'error')
        })
      }
    case 'conversation.focusComposer':
      return () => data.focusComposer()
    case 'conversation.renameThread':
      return () => data.requestRenameThread()
    case 'conversation.forkThread':
      return () => void data.forkThread()
    case 'conversation.exportThread':
      return () => {
        const threadId = data.activeThreadId()
        if (threadId !== null) void data.exportThread(threadId)
      }
    case 'conversation.deleteThread':
      return () => {
        const threadId = data.activeThreadId()
        if (threadId !== null) askDelete(threadId)
      }
    case 'preferences.open':
      return () => {
        data.navigate('settings')
        openSettingsPage(data, 'preferences.general')
      }
    case 'review.openChanges':
      return () => openDockShortcut(data, 'review')
    case 'review.commit':
      return () => data.requestReviewCommit()
    case 'extensions.installSkillFromFolder':
      return () => void data.installSkillFrom('directory')
    case 'extensions.installSkillFromZip':
      return () => void data.installSkillFrom('zip')
    case 'files.openPanel':
      return () => openDockShortcut(data, 'files')
    case 'files.addAttachment':
      return () => {
        if (data.activeThreadId() === null) void data.addHomeAttachments()
        else void data.addActiveAttachments()
      }
    case 'terminal.toggle':
      return () => {
        if (data.activeThreadId() === null) return
        const wasOpen = data.dockOpen() && data.dockPanel() === 'terminal'
        if (!wasOpen && terminals.tabs().length === 0) terminals.open()
        if (wasOpen) data.closeDock()
        else data.openDockPanel('terminal')
      }
    case 'terminal.new':
      return () => {
        if (data.activeThreadId() === null) return
        terminals.open()
        data.openDockPanel('terminal')
      }
    case 'terminal.closeActive':
      return () => terminals.closeActive()
    case 'terminal.clear':
      return () => terminals.clearActive()
    case 'browser.toggle':
      return () => {
        if (data.activeThreadId() === null) return
        if (browsers.tabs().length === 0) openBrowserTab(browsers)
        data.openDockPanel('browser')
      }
    case 'browser.newTab':
      return () => {
        if (data.activeThreadId() === null) return
        openBrowserTab(browsers)
        data.openDockPanel('browser')
      }
    case 'browser.focusAddress':
      return () => {
        if (!browserVisible(data)) return
        browsers.focusAddress()
      }
    case 'browser.pickElement':
      return () => {
        if (!browserVisible(data)) return
        if (!browsers.startPick()) data.notify('请先打开一个网页，再拾取元素')
      }
    case 'workspaces.open':
      return () => void data.openWorkspaceFromDialog()
    case 'workspaces.isolate':
      return () => void data.isolateWorkspace()
    case 'workspaces.deliver':
      return () => void data.deliverWorkspace()
    case 'workspaces.discard':
      return () => void data.discardWorkspace()
    case 'platform.openDevtools':
      return () => {
        if (appInfo().development) setFpsEnabled(!fpsEnabled())
      }
    case 'platform.openDataFolder':
      return () => {
        void data.core.request('storage.openDataFolder', {}).catch((error: unknown) => {
          logger.warn('keymap open data folder failed', { error: String(error) })
          data.notify('打开数据文件夹失败', 'error')
        })
      }
    default:
      return undefined
  }
}

function openDockShortcut(data: AppData, panel: DockPaneId): void {
  if (data.activeThreadId() === null) return
  data.openDockPanel(panel)
}

const MENU_GROUPS: readonly { readonly id: string; readonly title: string }[] = [
  { id: '对话', title: '对话' },
  { id: '工作区', title: '文件' },
  { id: 'Git', title: 'Git' },
  { id: '文件', title: '面板' },
  { id: '终端', title: '终端' },
  { id: '浏览器', title: '浏览器' },
  { id: '设置', title: '设置' },
  { id: '技能', title: '技能' },
  { id: '应用', title: '应用' },
]

function applicationMenuOf(
  commands: readonly { readonly id: string; readonly title: string; readonly category: string }[],
  bindings: readonly { readonly commandId: string; readonly keystroke: string }[],
  actions: ReadonlyMap<string, () => void>,
): MenuItem[] {
  const shortcutOf = (commandId: string): string | undefined =>
    bindings.find((binding) => binding.commandId === commandId)?.keystroke
  const itemOf = (commandId: string): MenuItem | undefined => {
    const command = commands.find((one) => one.id === commandId)
    const action = actions.get(commandId)
    if (command === undefined || action === undefined) return undefined
    const shortcut = shortcutOf(commandId)
    return { label: command.title, ...(shortcut === undefined ? {} : { shortcut }), onSelect: action }
  }
  const groups = MENU_GROUPS.flatMap((group) => {
    const items = commands
      .filter((command) => command.category === group.id)
      .flatMap((command) => {
        const item = itemOf(command.id)
        return item === undefined ? [] : [item]
      })
    return items.length === 0 ? [] : [{ label: group.title, submenu: items }]
  })
  const edit: MenuItem = {
    label: '编辑',
    submenu: [
      { role: 'undo', label: '撤销' },
      { role: 'redo', label: '重做' },
      { type: 'separator' },
      { role: 'cut', label: '剪切' },
      { role: 'copy', label: '复制' },
      { role: 'paste', label: '粘贴' },
      { role: 'selectAll', label: '全选' },
    ],
  }
  const window: MenuItem = {
    label: '窗口',
    submenu: [
      { role: 'minimize', label: '最小化' },
      { role: 'zoom', label: '缩放' },
      { role: 'close', label: '关闭' },
    ],
  }
  return [...groups, edit, window]
}

function openBrowserTab(browsers: BrowserRuntime): void {
  const previous = browsers.activeId()
  if (previous !== null) browsers.setEditing(previous, false)
  browsers.newTab()
}

function browserVisible(data: AppData): boolean {
  if (data.activeThreadId() === null) return data.surface() === 'browser'
  return data.dockOpen() && data.dockPanel() === 'browser'
}

function browserOf(
  data: AppData,
  browsers: BrowserRuntime,
  pointer: () => { readonly x: number; readonly y: number } | null,
) {
  return (
    <BrowserPage
      runtime={browsers}
      pointer={pointer}
      onPickElement={(picked) => void data.deliverPickedElement(picked)}
      onReport={(message, cause) => {
        logger.warn(message, cause === undefined ? {} : { error: String(cause) })
        data.notify(message, 'error')
      }}
    />
  )
}

function mainOf(
  data: AppData,
  browsers: BrowserRuntime,
  pointer: () => { readonly x: number; readonly y: number } | null,
) {
  const session = data.activeThreadId() === null ? null : data.session()
  if (session !== null) return threadOf(data, session)
  const surface = data.surface()
  if (surface === 'models') return modelsOf(data)
  if (surface === 'settings') return settingsOf(data)
  if (surface === 'review') return reviewOf(data)
  if (surface === 'files') return filesOf(data)
  if (surface === 'usage') return usageOf(data)
  if (surface === 'browser') return browserOf(data, browsers, pointer)
  if (surface === 'automations') return automationsOf(data)
  return homeOf(data, pointer)
}

function automationToolRenderer(data: AppData): ToolCardRenderer {
  return {
    handles: (name) => AUTOMATION_TOOL_NAME.test(name),
    render: (args) => (
      <AutomationToolCard
        row={args.row}
        open={args.open}
        hovered={args.hovered}
        hoveredLink={args.hoveredLink}
        onToggle={args.onToggle}
        onHover={args.onHover}
        onHoverLink={args.onHoverLink}
        exists={(id) => data.automationExists(id)}
        onOpenAutomation={(id) => data.openAutomation(id)}
        onRunNow={(id) => data.runAutomation(id)}
        onOpenThread={(threadId) => void data.openThread(threadId)}
      />
    ),
  }
}

function intelligentUiRenderer(data: AppData, threadId: string): ToolCardRenderer {
  return {
    handles: (name) => name === 'intelligent_ui',
    render: (args) => (
      <IntelligentUiCard
        row={() => args.row()}
        threadId={threadId}
        deps={{
          send: (_target: string, text: string) => void data.sendToActiveThread(text),
          draft: (_target: string, text: string) => data.setDraft(text),
          openExternal: (url: string) => void openUrl(url),
          loadState: (target: string, callId: string) => data.intelligentUiLoadState(target, callId),
          saveState: (target: string, callId: string, title: string, state: IntelligentUiState) =>
            data.intelligentUiSaveState(target, callId, title, state),
          exportHtml: (input: StandaloneInput) => data.intelligentUiExport(input),
          copyImage: (rect) => data.intelligentUiCopyImage(rect),
          showInFolder: (path: string) => data.intelligentUiShowInFolder(path),
          banner: (banner: CardBanner) =>
            data.notify(
              banner.detail === undefined ? banner.title : `${banner.title} · ${banner.detail}`,
              banner.severity === 'success' ? 'success' : undefined,
            ),
          bannerError: (cause: unknown, title: string) =>
            data.notify(`${title}：${cause instanceof Error ? cause.message : String(cause)}`, 'error'),
        }}
      />
    ),
  }
}

function combineToolRenderers(primary: ToolCardRenderer, secondary: ToolCardRenderer): ToolCardRenderer {
  return {
    handles: (name) => primary.handles(name) || secondary.handles(name),
    render: (args) => (primary.handles(args.row().name) ? primary.render(args) : secondary.render(args)),
  }
}

function threadOf(data: AppData, session: ThreadSession) {
  const thread = data.activeThread()
  return (
    <ThreadView
      session={session}
      title={thread?.title ?? '新对话'}
      workspaceName={data.currentWorkspace()?.name ?? null}
      workspacePath={data.currentWorkspace()?.path ?? null}
      error={data.error()}
      draft={data.draft()}
      draftRevision={() => data.draftRevision()}
      pinned={thread?.pinned === true}
      sessionId={thread?.sessionId ?? null}
      renameRequest={() => data.renameRequest()}
      titling={() => data.titlingThreadId() === data.activeThreadId()}
      focusRequest={() => data.composerFocus()}
      onOpenSubagent={(subagent) => data.openSubagent(subagent)}
      git={() => {
        const facts = data.gitFacts()
        return facts === null ? null : { ...facts, busy: data.gitBusy() }
      }}
      onOpenReview={() => data.openReviewPane()}
      onOpenReviewFile={(path) => data.openReviewFile(path)}
      onOpenFile={(path) => data.openFilePreview(path)}
      onOpenExternal={(url) => void openUrl(url)}
      onSwitchBranch={data.switchGitBranch}
      onCreateBranch={data.createGitBranch}
      onRefreshGit={() => void data.refreshGitFacts()}
      onCommitGit={data.commitGit}
      onPushGit={data.pushGit}
      onCancelBackgroundTask={data.cancelBackgroundTask}
      onCancelSubagent={(agentId) => data.cancelSubagent(agentId)}
      turnChanges={() => data.turnChanges()}
      onOpenTurnDiff={(turn, path) => void data.openTurnDiff(turn, path)}
      onPreviewRewind={data.previewTurnRewind}
      onApplyRewind={data.applyTurnRewind}
      onFork={(keepTurns) => void data.forkThreadAt(keepTurns)}
      onRewrite={(turn) => void data.rewriteThread(turn)}
      onRetry={() => data.retryActiveThread()}
      toolRenderer={combineToolRenderers(automationToolRenderer(data), intelligentUiRenderer(data, session.threadId))}
      slashCommands={() => data.threadSlashCommands()}
      skills={() => data.paletteSkills()}
      mcpServers={() => data.paletteMcp()}
      contextOpenRequest={() => data.contextOpenRequest()}
      controlsOpenRequest={() => data.controlsOpenRequest()}
      onSubmit={(text, skills, deliverAs) => data.submitActive(text, skills, deliverAs)}
      onRestoreWithdrawn={data.restoreWithdrawn}
      attachments={() => data.activeAttachments()}
      onAddAttachments={() => void data.addActiveAttachments()}
      onRemoveAttachment={(attachmentId) => {
        const threadId = data.activeThreadId()
        if (threadId !== null) data.removeAttachment(threadId, attachmentId)
      }}
      onPasteAttachments={(files, tooLarge) => void data.addActivePastedAttachments(files, tooLarge)}
      onDropFiles={(uris) => void data.addActiveDroppedAttachments(uris)}
      onRename={(title) => {
        if (thread !== null) void data.renameThread(thread.id, title)
      }}
      onSetPinned={(pinned) => {
        if (thread !== null) void data.setThreadPinned(thread.id, pinned)
      }}
      onShare={() => {
        if (thread !== null) void data.shareThread(thread.id)
      }}
      onExport={() => {
        if (thread !== null) void data.exportThread(thread.id)
      }}
      onCopySessionId={() => {
        if (thread !== null) void data.copySessionId(thread.id)
      }}
      onCreateAutomation={() => {
        if (thread !== null) void data.createAutomationFromThread(thread.id)
      }}
      onDraftChange={(text) => data.setDraft(text)}
    />
  )
}

const DOCK_OFFERS = [
  { id: 'auxiliary', title: '辅助对话', icon: 'MessageSquareText' },
  { id: 'files', title: '文件', icon: 'FolderTree' },
  { id: 'review', title: '审查', icon: 'FileDiff' },
  { id: 'terminal', title: '终端', icon: 'SquareTerminal' },
  { id: 'browser', title: '浏览器', icon: 'Globe' },
] as const

function isDockPane(id: string): id is (typeof DOCK_OFFERS)[number]['id'] {
  return DOCK_OFFERS.some((offer) => offer.id === id)
}

function browserDockTabs(browsers: BrowserRuntime): DockTabItem[] {
  return browsers.tabs().map((tab) => ({
    id: tab.id,
    title: tab.title,
    icon: 'Globe',
    iconNode: () =>
      tab.loading ? (
        <Spinner size={16} color={token('foreground')} />
      ) : (
        <Icon name="Globe" color={token('foreground')} size={16} />
      ),
  }))
}

function terminalDockTabs(terminals: TerminalRuntime): DockTabItem[] {
  return terminals.tabs().map((tab) => ({ id: tab.id, title: tab.title, icon: 'SquareTerminal' }))
}

function offerDockTabs(
  terminals: TerminalRuntime,
  browsers: BrowserRuntime,
  offer: (typeof DOCK_OFFERS)[number],
  hasPane: boolean,
): DockTabItem[] {
  if (offer.id === 'browser') {
    return hasPane || browsers.tabs().length > 0 ? browserDockTabs(browsers) : []
  }
  if (offer.id === 'files') {
    return hasPane ? [{ id: offer.id, title: offer.title, icon: offer.icon }] : []
  }
  if (offer.id === 'terminal') {
    const terminalTabs = terminalDockTabs(terminals)
    return hasPane || terminalTabs.length > 0 ? terminalTabs : []
  }
  return hasPane ? [{ id: offer.id, title: offer.title, icon: offer.icon }] : []
}

function allDockTabs(data: AppData, terminals: TerminalRuntime, browsers: BrowserRuntime): DockTabItem[] {
  const held = data.dockPanes()
  const views = DOCK_OFFERS.flatMap((offer) => offerDockTabs(terminals, browsers, offer, held.includes(offer.id)))
  for (const tab of data.subagentTabsOf(data.activeThreadId())) {
    views.push({
      id: `subagent:${tab.agentId}`,
      title: tab.title,
      icon: 'MessageSquareText',
      iconNode: () => (
        <AgentFace
          name={tab.type}
          color={tab.type === '' ? token('cp-ink-subtle') : agentColor(tab.type)}
          status={undefined}
          idle
          size={16}
        />
      ),
    })
  }
  return views
}

function dockOf(
  data: AppData,
  terminals: TerminalRuntime,
  browsers: BrowserRuntime,
  pointer: () => { readonly x: number; readonly y: number } | null,
) {
  const tabs = (): DockTabItem[] => allDockTabs(data, terminals, browsers)
  const closePane = (id: string): void => {
    if (browsers.tabs().some((tab) => tab.id === id)) {
      browsers.close(id)
      if (browsers.tabs().length === 0) data.closeDockPane('browser')
      return
    }
    if (id.startsWith('subagent:')) {
      data.closeSubagentTab(id.slice('subagent:'.length))
      return
    }
    if (terminals.tabs().some((tab) => tab.id === id)) {
      terminals.close(id)
      if (terminals.tabs().length === 0) data.closeDockPane('terminal')
      return
    }
    data.closeDockPane(id as DockPaneId)
  }
  const activeId = (): string | null => {
    const panel = data.dockPanel()
    if (panel === 'browser') return browsers.activeId() ?? panel
    if (panel === 'terminal') return terminals.activeId() ?? null
    return panel
  }
  return (
    <Dock
      activeId={activeId}
      fullscreen={data.dockFullscreen()}
      offers={DOCK_OFFERS}
      tabs={tabs}
      onClose={closePane}
      onOpenOffer={(id) => {
        if (id === 'browser') {
          openBrowserTab(browsers)
          data.openDockPanel('browser')
          return
        }
        if (id === 'terminal') {
          terminals.open()
          data.openDockPanel('terminal')
          return
        }
        if (isDockPane(id)) data.openDockPanel(id)
      }}
      onSelect={(id) => {
        if (browsers.tabs().some((tab) => tab.id === id)) {
          const previous = browsers.activeId()
          if (previous !== null && previous !== id) browsers.setEditing(previous, false)
          browsers.select(id)
          data.openDockPanel('browser')
        } else if (id.startsWith('subagent:')) data.openDockPanel(id as DockPaneId)
        else if (terminals.tabs().some((tab) => tab.id === id)) {
          terminals.select(id)
          data.openDockPanel('terminal')
        } else if (isDockPane(id)) data.openDockPanel(id)
      }}
      onToggleFullscreen={() => data.toggleDockFullscreen()}
    >
      {() => dockBody(data, terminals, browsers, pointer)}
    </Dock>
  )
}

function dockBody(
  data: AppData,
  terminals: TerminalRuntime,
  browsers: BrowserRuntime,
  pointer: () => { readonly x: number; readonly y: number } | null,
) {
  const panel = data.dockPanel()
  const files = data.files()
  const review = data.review()
  const workspaceName = data.currentWorkspace()?.name ?? null
  if (panel.startsWith('subagent:')) {
    const agentId = panel.slice('subagent:'.length)
    const threadId = data.activeThreadId()
    const tab = (): { readonly title: string; readonly type: string } | undefined =>
      data.subagentTabsOf(threadId).find((one) => one.agentId === agentId)
    return (
      <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
        <SubagentPanel
          agentId={agentId}
          title={() => tab()?.title ?? agentId}
          type={() => tab()?.type ?? agentId}
          status={() =>
            data
              .session()
              ?.subagents()
              .find((one) => one.agentId === agentId)?.status
          }
          session={() => data.subagentSession(threadId, agentId)}
          onSteer={(id, text) => data.steerSubagent(id, text)}
          onCancel={(id) => data.cancelSubagent(id)}
        />
      </View>
    )
  }
  if (panel === 'files') return dockContent(filesPanelOf(data, files, workspaceName))
  if (panel === 'browser') {
    return (
      <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
        {browserOf(data, browsers, pointer)}
      </View>
    )
  }
  if (panel === 'terminal') {
    return (
      <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
        <TerminalDockPanel runtime={terminals} />
      </View>
    )
  }
  if (panel === 'auxiliary') {
    return (
      <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
        <AuxiliaryChatPanel
          session={data.session()}
          side={data.side}
          onInsert={(threadId, text) => data.insertDraft(threadId, text)}
        />
      </View>
    )
  }
  if (panel === 'review') {
    return (
      <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
        {review === null ? (
          <PanelPlaceholder
            icon="FileDiff"
            title="还没有工作区"
            description="先添加一个工作区，这里会展示它的 git 改动。"
          />
        ) : (
          <ReviewDockPanel
            session={review}
            workspaceName={workspaceName}
            commitRequest={() => data.reviewCommitRequest()}
          />
        )}
      </View>
    )
  }
  return null
}

function dockContent(node: JSX.Element): JSX.Element {
  return (
    <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
      {node}
    </View>
  )
}

function filesPanelOf(data: AppData, files: FilesSession | null, workspaceName: string | null): JSX.Element {
  if (files === null) return <FilesDockPlaceholder />
  return (
    <FilesPanel
      session={files}
      workspaceName={workspaceName}
      workspacePath={data.currentWorkspace()?.path ?? null}
      onOpenWorkspace={data.openWorkspaceFolder}
      onOpenExternalFile={data.openWorkspaceFile}
    />
  )
}

function modelsOf(data: AppData) {
  return (
    <ModelsPage
      session={data.ensureModels()}
      hiddenModels={() => data.preferences()?.modelPicker.hiddenModels ?? []}
      providerOrder={() => data.preferences()?.modelPicker.providerOrder ?? []}
      onVisibilityChange={(alias, visible) => void data.setModelVisibility(alias, visible)}
    />
  )
}

function settingsOf(data: AppData) {
  const prefs = data.preferences()
  if (prefs === null) return centered('正在读取设置…')
  const page = data.settingsPage()
  if (page === 'models.catalog') return modelsOf(data)
  if (page === 'usage.overview') return usageOf(data)
  if (page === 'preferences.keymap') return keymapOf(data)
  if (page.startsWith('agent-settings.')) return agentSettingsOf(data, page)
  if (page === 'extensions.skills') return skillsOf(data)
  if (page === 'extensions.mcp') return <McpPage session={data.ensureMcp()} />
  if (page === 'conversation.archived') return archivedOf(data)
  if (page === 'policy.grants') return grantsOf(data)
  if (page === 'platform.storage') return storageOf(data)
  if (page === 'platform.about') return aboutOf(data)
  if (page === 'preferences.appearance') return appearanceOf(data, prefs)
  return (
    <GeneralSettingsPage
      preferences={prefs}
      models={data.models()}
      defaultModel={data.defaultModel()}
      onSetDefaultModel={(provider, model) => void data.setDefaultModel(provider, model)}
      onUpdate={(patch) => void data.updatePreferences(patch)}
      sections={[
        { id: 'models.roles', node: <ModelRolesGroup session={data.ensureModelRoles()} /> },
        { id: 'python.runtime', node: <PythonKernelGroup session={data.ensurePython()} /> },
      ]}
    />
  )
}

function keymapOf(data: AppData) {
  return (
    <KeymapPage
      commands={KEYMAP_COMMANDS}
      overrides={data.keymap()}
      onSet={(commandId, key) => void data.setKeymap(commandId, key)}
      onReset={() => void data.resetKeymap()}
    />
  )
}

function agentSettingsOf(data: AppData, page: string) {
  const session = data.agentSettings()
  if (session === null) return centered('正在读取 agent 设置…')
  if (page === 'agent-settings.capabilities') return <CapabilitiesPage session={session} />
  return <AgentSettingsPage session={session} section={page === 'agent-settings.memory' ? 'memory' : 'persona'} />
}

function skillsOf(data: AppData) {
  const session = data.ensureSkills()
  return (
    <SkillsPage
      session={session}
      pickDirectory={() => NativeDialog.pickFolder('选择技能文件夹')}
      pickZip={() => NativeDialog.pickZip('选择技能包')}
      documentVisible={() => data.skillsDockOpen()}
      onDocumentVisibleChange={(open) => data.skillsDockOpen.set(open)}
    />
  )
}

function dockFor(
  data: AppData,
  terminals: TerminalRuntime,
  browsers: BrowserRuntime,
  pointer: () => { readonly x: number; readonly y: number } | null,
): JSX.Element | undefined {
  if (data.surface() === 'settings') {
    if (data.settingsPage() !== 'extensions.skills') return undefined
    const document = data.skills()?.document()
    if (document === null || document === undefined) return undefined
    return <SkillDocumentPane document={() => data.skills()?.document() ?? undefined} />
  }
  return data.activeThreadId() === null ? undefined : dockOf(data, terminals, browsers, pointer)
}

function dockOpenFor(data: AppData): boolean {
  if (data.surface() === 'settings') {
    return data.settingsPage() === 'extensions.skills' && data.skillsDockOpen()
  }
  return data.activeThreadId() !== null && data.dockOpen()
}

function dockFullscreenFor(data: AppData): boolean {
  if (data.surface() === 'settings') return false
  return data.activeThreadId() !== null && data.dockFullscreen()
}

function archivedOf(data: AppData) {
  const session = data.archived()
  if (session === null) return centered('正在读取已归档聊天…')
  const names = new Map(data.workspaces().map((workspace) => [workspace.id, workspace.name]))
  return <ArchivedPage session={session} workspaceNames={names} />
}

function grantsOf(data: AppData) {
  const session = data.policyGrants()
  return session === null ? centered('正在读取授权记录…') : <PolicyGrantsPage session={session} />
}

function storageOf(data: AppData) {
  const session = data.storage()
  return session === null ? centered('正在读取存储占用…') : <StoragePage session={session} />
}

function aboutOf(data: AppData) {
  return (
    <AboutPage
      core={data.core}
      coreState={data.status()}
      coreAttempt={data.core.attempt()}
      dataRoot={data.dataRoot}
      updates={{
        autoCheck: () => data.preferences()?.updates.autoCheck ?? true,
        onAutoCheckChange: (autoCheck) => void data.updatePreferences({ updates: { autoCheck } }),
      }}
    />
  )
}

function appearanceOf(data: AppData, prefs: Preferences) {
  return (
    <AppearanceSettingsPage
      preferences={prefs}
      autoTour={data.mascotAutoTour()}
      followPointer={data.mascotFollowPointer()}
      onUiState={(key, value) => data.setMascotUiState(key, value)}
      onUpdate={(patch) => void data.updatePreferences(patch)}
    />
  )
}

function reviewOf(data: AppData) {
  const workspace = data.currentWorkspace()
  if (workspace === null) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 24 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>
          还没有工作区
        </Text>
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
          先添加一个工作区，这里会展示它远端仓库上的 pull request。
        </Text>
      </View>
    )
  }
  return (
    <CodeReviewPage
      session={data.ensurePr(workspace.id)}
      onSendToAgent={(text) => data.setDraft(text)}
      onOpenExternal={(url) => void openUrl(url)}
    />
  )
}

function filesOf(data: AppData) {
  const files = data.files()
  if (files === null) return <FilesDockPlaceholder />
  return (
    <FilesPanel
      session={files}
      workspaceName={data.currentWorkspace()?.name ?? null}
      workspacePath={data.currentWorkspace()?.path ?? null}
      onOpenWorkspace={data.openWorkspaceFolder}
      onOpenExternalFile={data.openWorkspaceFile}
    />
  )
}

function usageOf(data: AppData) {
  const usage = data.usage()
  return usage === null ? (
    centered('正在读取用量…')
  ) : (
    <UsagePage
      session={usage}
      threadTimes={() => data.threads().map((thread) => thread.updatedAt)}
      modelNames={() => new Map(data.models().map((model) => [`${model.provider}/${model.id}`, model.name]))}
    />
  )
}

function automationsOf(data: AppData) {
  const automations = data.automations()
  return automations === null ? (
    centered('正在读取自动化…')
  ) : (
    <AutomationsPage
      session={automations}
      workspaces={data.workspaces().map((workspace) => ({ id: workspace.id, name: workspace.name }))}
      activeWorkspaceId={data.currentWorkspace()?.id ?? null}
      onOpenThread={(threadId) => void data.openThread(threadId)}
      onAddWorkspace={() => data.openAddWorkspace()}
      request={() => data.automationRequest()}
      onRequestConsumed={(id) => {
        if (data.automationRequest()?.id === id) data.automationRequest.set(null)
      }}
    />
  )
}

function homeOf(data: AppData, pointer: () => { readonly x: number; readonly y: number } | null) {
  return (
    <Home
      autoTour={() => data.mascotAutoTour()}
      followPointer={() => data.mascotFollowPointer()}
      pointer={pointer}
      providerConfigured={data.providers().map((provider) => provider.configured)}
      providersReady={data.providersLoaded()}
      workspaceName={data.currentWorkspace()?.name ?? null}
      workspaces={data.workspaces()}
      activeWorkspaceId={data.currentWorkspace()?.id ?? null}
      controls={() => data.draftControls()}
      controlsPending={() => data.draftControlsPending()}
      slashCommands={() => data.homeSlashCommands()}
      controlsOpenRequest={() => data.controlsOpenRequest()}
      branch={() => data.gitFacts()?.status.branch ?? null}
      branches={() => data.gitFacts()?.branches ?? []}
      skills={() => data.paletteSkills()}
      mcpServers={() => data.paletteMcp()}
      focusRequest={() => data.composerFocus()}
      attachments={() => data.homeAttachments()}
      onAddAttachments={() => void data.addHomeAttachments()}
      onRemoveAttachment={(attachmentId) => data.removeAttachment(HOME_ATTACHMENT_KEY, attachmentId)}
      onPasteAttachments={(files, tooLarge) => void data.addHomePastedAttachments(files, tooLarge)}
      onDropFiles={(uris) => void data.addHomeDroppedAttachments(uris)}
      onSelectControl={(controlId, value) => void data.selectDraftControl(controlId, value)}
      onSelectWorkspace={(workspaceId) => data.selectWorkspace(workspaceId)}
      onAddWorkspace={() => data.openAddWorkspace()}
      onSelectBranch={(branch) => void data.switchBranch(branch)}
      onCreateBranch={(branch) => void data.createBranch(branch)}
      onOpenSettings={() => data.navigate('settings')}
      onSend={(text, skills) => data.submitHome(text, skills)}
      draft={data.homeDraft()}
      draftRevision={() => data.draftRevision()}
      onDraftChange={(text) => data.setHomeDraft(text)}
    />
  )
}

function centered(text: string) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: 13, lineHeight: 20, color: token('muted-foreground') }}>{text}</Text>
    </View>
  )
}

function CrashScreen(props: { readonly error: unknown }) {
  const detail = props.error instanceof Error ? props.error.message : String(props.error)
  return (
    <View
      testID="crash-screen"
      role="alert"
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingHorizontal: 24,
        backgroundColor: token('background'),
      }}
    >
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>
        界面遇到错误，已停止渲染。
      </Text>
      <Text style={{ maxWidth: 560, fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>{detail}</Text>
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>
        重新启动应用可恢复；日志在数据目录的 logs 下。
      </Text>
    </View>
  )
}

function relativeTime(at: number, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - at) / 1000))
  if (seconds < 45) return '刚刚'
  if (seconds < 3600) return `${String(Math.floor(seconds / 60))}分钟`
  if (seconds < 86_400) return `${String(Math.floor(seconds / 3600))}小时`
  if (seconds < 604_800) return `${String(Math.floor(seconds / 86_400))}天`
  if (seconds < 2_592_000) return `${String(Math.floor(seconds / 604_800))}周`
  if (seconds < 31_536_000) return `${String(Math.floor(seconds / 2_592_000))}个月`
  return `${String(Math.floor(seconds / 31_536_000))}年`
}
