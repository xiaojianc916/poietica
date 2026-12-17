import { AgentFace, agentColor, Banner, ConfirmDialog, color, Icon, Spinner } from '@poietica/design-system/nsh'
import { AgentSettingsPage, CapabilitiesPage } from '@poietica/feature-agent-settings/ui-nsh'
import { AutomationsPage } from '@poietica/feature-automations/ui-nsh'
import { AUTOMATION_TOOL_NAME, AutomationToolCard } from '@poietica/feature-automations/ui-nsh/tool-card'
import { BrowserPage } from '@poietica/feature-browser/ui-nsh'
import { BrowserRuntime } from '@poietica/feature-browser/ui-nsh/runtime'
import {
  Home,
  SubagentPanel,
  type ThreadSession,
  ThreadView,
  type ToolCardRenderer,
} from '@poietica/feature-conversation/ui-nsh'
import { ArchivedPage } from '@poietica/feature-conversation/ui-nsh/archived'
import { AuxiliaryChatPanel } from '@poietica/feature-conversation/ui-nsh/auxiliary'
import { SkillDocumentPane, SkillsPage } from '@poietica/feature-extensions/ui-nsh'
import { McpPage } from '@poietica/feature-extensions/ui-nsh/mcp'
import { FilesDockPanel } from '@poietica/feature-files/ui-nsh/dock'
import { FilesViewerPanel } from '@poietica/feature-files/ui-nsh/viewer'
import {
  type CardBanner,
  IntelligentUiCard,
  type IntelligentUiState,
  type StandaloneInput,
} from '@poietica/feature-intelligent-ui/ui-nsh'
import { ModelsPage } from '@poietica/feature-models/ui-nsh'
import { ModelRolesGroup } from '@poietica/feature-models/ui-nsh/roles'
import { AboutPage } from '@poietica/feature-platform/ui-nsh/about'
import { StoragePage } from '@poietica/feature-platform/ui-nsh/storage'
import { PolicyGrantsPage } from '@poietica/feature-policy/ui-nsh'
import type { Preferences } from '@poietica/feature-preferences/contract'
import { AppearanceSettingsPage, GeneralSettingsPage } from '@poietica/feature-preferences/ui-nsh'
import { KeymapPage } from '@poietica/feature-preferences/ui-nsh/keymap'
import { KEYMAP_COMMANDS, keyBindingsOf } from '@poietica/feature-preferences/ui-nsh/keymap-commands'
import { PythonKernelGroup } from '@poietica/feature-python/ui-nsh'
import { ReviewDockPanel } from '@poietica/feature-review/ui-nsh/dock'
import { CodeReviewPage } from '@poietica/feature-review/ui-nsh/pr'
import { spawnLocalShell, TerminalDockPanel } from '@poietica/feature-terminal/ui-nsh'
import { TerminalRuntime } from '@poietica/feature-terminal/ui-nsh/runtime'
import { Sidebar } from '@poietica/feature-threads/ui-nsh'
import { UsagePage } from '@poietica/feature-usage/ui-nsh'
import { WorkBuddyPage } from '@poietica/feature-workbuddy/ui-nsh'
import { WorkspaceDialog } from '@poietica/feature-workspaces/ui-nsh'
import { Dock, type DockTabItem, SettingsNavigation, type SettingsNavPage, WindowShell } from '@poietica/workbench/nsh'
import {
  appInfo,
  effect,
  fpsEnabled,
  type JSX,
  keymap,
  Notifications,
  openUrl,
  setFpsEnabled,
  signal,
  Text,
  View,
} from 'nsh'
import { Scrollbar } from 'nsh/base'
import { Window } from 'nsh/desktop'
import { NativeDialog } from 'poietica-native'
import { AppData, type DockPaneId, HOME_ATTACHMENT_KEY } from './app-data'
import { logger } from './host/log'
import { UpdateBanner } from './update-banner'
import { UpdateController } from './update-controller'

const DOCS_URL = 'https://github.com/xiaojianc916/poietica/tree/main/docs'
const REPOSITORY_URL = 'https://github.com/xiaojianc916/poietica'

/* 设置导航照 Electron 的段与 order：应用段（通用/外观）在前，agent 段（模型/用量）在后。 */
const SETTINGS_GROUPS = [
  { id: 'app', order: 0 },
  { id: 'agent', order: 1 },
  { id: 'system', order: 2 },
] as const

const SETTINGS_PAGES: readonly SettingsNavPage[] = [
  { id: 'preferences.general', title: '通用', icon: 'Settings', group: 'app', order: 100 },
  { id: 'preferences.appearance', title: '外观', icon: 'Sun', group: 'app', order: 110 },
  { id: 'models.catalog', title: '模型', icon: 'Cpu', group: 'agent', order: 300 },
  { id: 'workbuddy.accounts', title: '反向代理', icon: 'Component', group: 'agent', order: 310 },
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

/*
 * 应用装配：只把宿主数据接到各功能自己的界面入口上。
 * 外壳/首页/时间线/输入器/功能页的实现都在各自的包里，这里不再摆实现。
 */

export function PoieticaApp() {
  const data = new AppData()
  const updates = new UpdateController()
  const terminals = new TerminalRuntime(spawnLocalShell, () => data.currentWorkspace()?.path ?? null)
  const browsers = new BrowserRuntime()
  const pendingDelete = signal<string | null>(null)
  const pendingWorkspaceDelete = signal<{ readonly id: string; readonly name: string } | null>(null)
  const askDelete = (threadId: string) => {
    if (data.preferences()?.general.confirmBeforeDelete === true) pendingDelete.set(threadId)
    else void data.deleteThread(threadId)
  }
  /* 「重启并安装」在有对话运行时先问一句：重启会掐断它们，这个代价必须由人确认。 */
  const pendingRestart = signal(false)

  effect(() => {
    void data.start()
    return () => {
      updates.dispose()
      terminals.dispose()
      data.dispose()
    }
  })

  /* 偏好读回后按原版的 10 秒延迟排自动检查；开关值真假都不在这里重试。 */
  effect(() => {
    const preferences = data.preferences()
    if (preferences !== null) updates.scheduleAutoCheck(preferences.updates.autoCheck)
  })

  /* 快捷键：命令表的每个生效键绑到 nsh keymap；override 一改（快捷键页录制）就整组重绑。 */
  effect(() => {
    const bindings = keyBindingsOf(KEYMAP_COMMANDS, data.keymap())
    const unbinds: (() => void)[] = []
    for (const binding of bindings) {
      const action = keymapAction(data, binding.commandId, askDelete, terminals, browsers)
      if (action === undefined) continue
      try {
        unbinds.push(keymap.bind(binding.keystroke, action))
      } catch (error) {
        logger.warn('keymap bind failed', {
          command: binding.commandId,
          keystroke: binding.keystroke,
          error: String(error),
        })
      }
    }
    return () => {
      for (const unbind of unbinds) unbind()
    }
  })

  /* 全应用 5px 滚动条（Electron 的 overlay 滚动条）：悬停/滚动时出现，颜色走主题的 scrollbar-thumb。 */
  effect(() => {
    Scrollbar.setTheme({
      mode: 'hover',
      motion: { idle: 1200, enter: 120, exit: 120 },
      vertical: {
        style: { width: 5, backgroundColor: 'transparent' },
        thumbStyle: { width: 5, borderRadius: 999, backgroundColor: color('scrollbar-thumb') },
      },
      horizontal: {
        style: { height: 5, backgroundColor: 'transparent' },
        thumbStyle: { height: 5, borderRadius: 999, backgroundColor: color('scrollbar-thumb') },
      },
    })
    return () => Scrollbar.setTheme(null)
  })

  /* 完成通知：只在偏好允许、且从「在跑」跌回「不在跑」的那一次报一句。 */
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

  /* 框定时任务的「需要你来看」：标题与正文由 Core 定，点通知回到对应对话。 */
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

  /* 斜杠命令输出：每条会话的最近一条输出，序号变了亮一次横幅。 */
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
    data.announceCommandOutput(output)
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
      frame="none"
      defaultSize={{ width: 1280, height: 800 }}
      minSize={{ width: 960, height: 600 }}
      defaultPosition="center"
      restoreBounds={true}
    >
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
                /* 待重启那一档点下去就是安装（存档好的字节就在盘上，重新检查只会拿到同一个版本）；
                 * 其余一律重新检查。 */
                if (updates.phase() === 'ready') {
                  if ((data.session()?.running() ?? false) === false) void updates.install()
                  else pendingRestart.set(true)
                  return
                }
                void updates.check(true)
              }}
              onOpenDevtools={() => {
                /* nsh 没有 Electron 的 DevTools。开发运行把性能监视器打开（帧率、丢帧、内存），
                 * 那是这个运行时唯一的内建诊断面；打包版里这一行什么都不做。 */
                if (!appInfo().development) return
                setFpsEnabled(!fpsEnabled())
              }}
              onOpenUrl={(url) => void openUrl(url)}
              onNavigate={(surface) => data.navigate(surface)}
            />
          )
        }
        main={mainOf(data, browsers)}
        /*
         * 对话页的坞只在有对话时出现；设置页的坞按页分账（技能页把 SKILL.md 开成一格，
         * 没有标签条 / 启动器 / 全屏，见 legacy SettingsDock）。
         */
        dock={dockFor(data, terminals, browsers)}
        dockOpen={dockOpenFor(data)}
        dockFullscreen={dockFullscreenFor(data)}
        dockToggle={data.surface() !== 'settings' && data.activeThreadId() !== null}
        onCloseDock={() => {
          if (data.surface() === 'settings') data.closeSkillsDock()
          else data.closeDock()
        }}
        onToggleDock={() => data.toggleDock()}
      />
      <WorkspaceDialog
        open={data.addWorkspaceOpen()}
        onClose={() => data.closeAddWorkspace()}
        onAdd={(path) => void data.addWorkspace(path)}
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
        open={data.pendingShareThreadId() !== null}
        testID="share-thread-dialog"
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
        open={pendingRestart()}
        testID="restart-update-dialog"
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
        open={pendingDelete() !== null}
        testID="delete-thread-dialog"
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
        open={pendingWorkspaceDelete() !== null}
        testID="delete-workspace-dialog"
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

/** 主区的面：对话优先；其余按侧栏选中的功能页。 */
/** 切设置页：先把该页的会话挂起来（各页只在自己被打开时读数据）。 */
function openSettingsPage(data: AppData, pageId: string): void {
  data.openSettingsPage(pageId)
}

/** 快捷键命令 → 外壳动作。命令表里没有落点的 id 返回 undefined，不 bind。 */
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
    case 'terminal.toggle':
      return () => openDockShortcut(data, 'terminal')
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

/* 文件 / 终端 / 浏览器的快捷键只在对话页有落点 —— 和坞开关一样，入口页没有右坞。 */
function openDockShortcut(data: AppData, panel: DockPaneId): void {
  if (data.activeThreadId() === null) return
  data.openDockPanel(panel)
}

/** 界面新建浏览器标签：先把上一枚的地址编辑态收掉（与旧面板的新建钮同口径），免得失焦定时器留下编辑标记。 */
function openBrowserTab(browsers: BrowserRuntime): void {
  const previous = browsers.activeId()
  if (previous !== null) browsers.setEditing(previous, false)
  browsers.newTab()
}

/** 原版 browser.focusAddress 的 enabled=visible：只在当前真的显示着浏览器那一面时抢焦点。 */
function browserVisible(data: AppData): boolean {
  if (data.activeThreadId() === null) return data.surface() === 'browser'
  return data.dockOpen() && data.dockPanel() === 'browser'
}

/* 浏览器面板（整页或右坞共用）：元素拾取结果交给 AppData 落进草稿，注入/页面失败走提示。 */
function browserOf(data: AppData, browsers: BrowserRuntime) {
  return (
    <BrowserPage
      runtime={browsers}
      onPickElement={(picked) => void data.deliverPickedElement(picked)}
      onReport={(message, cause) => {
        logger.warn(message, cause === undefined ? {} : { error: String(cause) })
        data.notify(message, 'error')
      }}
    />
  )
}

function mainOf(data: AppData, browsers: BrowserRuntime) {
  const session = data.activeThreadId() === null ? null : data.session()
  if (session !== null) return threadOf(data, session)
  const surface = data.surface()
  if (surface === 'models') return modelsOf(data)
  if (surface === 'settings') return settingsOf(data)
  if (surface === 'review') return reviewOf(data)
  if (surface === 'files') return filesOf(data)
  if (surface === 'usage') return usageOf(data)
  if (surface === 'browser') return browserOf(data, browsers)
  if (surface === 'automations') return automationsOf(data)
  return homeOf(data)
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
      onSwitchBranch={data.switchGitBranch}
      onCreateBranch={data.createGitBranch}
      onRefreshGit={() => void data.refreshGitFacts()}
      onCommitGit={data.commitGit}
      onPushGit={data.pushGit}
      onCancelBackgroundTask={data.cancelBackgroundTask}
      turnChanges={() => data.turnChanges()}
      onOpenTurnDiff={(turn, path) => void data.openTurnDiff(turn, path)}
      onPreviewRewind={data.previewTurnRewind}
      onApplyRewind={data.applyTurnRewind}
      onFork={(keepTurns) => void data.forkThreadAt(keepTurns)}
      onRewrite={(turn) => void data.rewriteThread(turn)}
      onRetry={() => data.retryActiveThread()}
      toolRenderer={combineToolRenderers(automationToolRenderer(data), intelligentUiRenderer(data, session.threadId))}
      slashCommands={() => data.threadSlashCommands()}
      contextOpenRequest={() => data.contextOpenRequest()}
      controlsOpenRequest={() => data.controlsOpenRequest()}
      onSubmit={(text, skills) => data.submitActive(text, skills)}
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

/* 坞的启动器清单：与 DOM 的 panels 贡献同序（辅助对话 5 / 文件 8 / 审查 10 / 终端 15 / 浏览器 20）。 */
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

/** 每枚浏览器标签直接成为坞里的一格：图标跟装载态在转圈/地球之间切，悬停让位给叉由 Dock 自己管。 */
function browserDockTabs(browsers: BrowserRuntime): DockTabItem[] {
  return browsers.tabs().map((tab) => ({
    id: tab.id,
    title: tab.title,
    icon: 'Globe',
    iconNode: () =>
      tab.loading ? (
        <Spinner size={16} color={color('foreground')} />
      ) : (
        <Icon name="Globe" color={color('foreground')} size={16} />
      ),
  }))
}

function dockOf(data: AppData, terminals: TerminalRuntime, browsers: BrowserRuntime) {
  /* 已开的格 → 标签；顺序跟 DOCK_OFFERS 走，预览格（files.viewer）紧跟在「文件」后面，子代理标签排在末尾。 */
  const tabs = (): DockTabItem[] => {
    const held = data.dockPanes()
    const views: DockTabItem[] = []
    for (const offer of DOCK_OFFERS) {
      if (!held.includes(offer.id)) continue
      if (offer.id === 'browser') {
        /* 浏览器这一组不在坞里占一格：每枚浏览器标签本身就是一条页签（照原版 dockTabs 统一进右坞标签条）。 */
        views.push(...browserDockTabs(browsers))
        continue
      }
      views.push({ id: offer.id, title: offer.title, icon: offer.icon })
      if (offer.id === 'files' && held.includes('files.viewer')) {
        views.push({ id: 'files.viewer', title: '文件预览', icon: 'FileText' })
      }
    }
    const active = data.activeThreadId()
    for (const tab of data.subagentTabsOf(active)) {
      views.push({
        id: `subagent:${tab.agentId}`,
        title: tab.title,
        icon: 'MessageSquareText',
        /* 标签上的记号就是时间线那一行的那张脸，机身色也同一个 key（类型名）。 */
        iconNode: () => (
          <AgentFace
            name={tab.type}
            color={tab.type === '' ? color('cp-ink-subtle') : agentColor(tab.type)}
            status={undefined}
            idle
            size={16}
          />
        ),
      })
    }
    return views
  }
  const closePane = (id: string): void => {
    if (browsers.tabs().some((tab) => tab.id === id)) {
      browsers.close(id)
      if (browsers.tabs().length === 0) data.closeDockPane('browser')
      return
    }
    if (id.startsWith('subagent:')) data.closeSubagentTab(id.slice('subagent:'.length))
    else data.closeDockPane(id as DockPaneId)
  }
  const activeId = (): string | null => {
    const panel = data.dockPanel()
    if (panel === 'browser') return browsers.activeId() ?? panel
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
        if (isDockPane(id)) data.openDockPanel(id)
      }}
      onSelect={(id) => {
        if (browsers.tabs().some((tab) => tab.id === id)) {
          const previous = browsers.activeId()
          if (previous !== null && previous !== id) browsers.setEditing(previous, false)
          browsers.select(id)
          data.openDockPanel('browser')
        } else if (id.startsWith('subagent:')) data.openDockPanel(id as DockPaneId)
        else if (id === 'files.viewer') data.openFilePreview(data.files()?.file()?.path ?? '')
        else if (isDockPane(id)) data.openDockPanel(id)
      }}
      onToggleFullscreen={() => data.toggleDockFullscreen()}
    >
      {() => dockBody(data, terminals, browsers)}
    </Dock>
  )
}

/*
 * 坞里画哪一格：读的是**当前**面板与会话，不是快照。
 * 早先这里把 panel/files/review 在函数体里各取一次，切换格或关掉格之后这块不重算 ——
 * 关掉最后一格退回启动器时底下仍留着上一格的空白和「先添加一个项目。」。
 */
function dockBody(data: AppData, terminals: TerminalRuntime, browsers: BrowserRuntime) {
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
  if (panel === 'files') {
    if (files === null) return null
    return (
      <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
        <FilesDockPanel
          session={files}
          workspaceName={workspaceName}
          onOpenFile={(path) => data.openFilePreview(path)}
        />
      </View>
    )
  }
  if (panel === 'files.viewer') {
    if (files === null) return null
    return (
      <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
        <FilesViewerPanel session={files} />
      </View>
    )
  }
  if (panel === 'browser') {
    return (
      <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
        {browserOf(data, browsers)}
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
    if (review === null) return null
    return (
      <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
        <ReviewDockPanel
          session={review}
          workspaceName={workspaceName}
          commitRequest={() => data.reviewCommitRequest()}
        />
      </View>
    )
  }
  return null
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
  if (page === 'workbuddy.accounts') return <WorkBuddyPage session={data.ensureWorkBuddy()} />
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

/* 右坞按当前面选内容：设置里只有技能页的技能文档，其余是对话页那套多标签坞。 */
function dockFor(data: AppData, terminals: TerminalRuntime, browsers: BrowserRuntime): JSX.Element | undefined {
  if (data.surface() === 'settings') {
    if (data.settingsPage() !== 'extensions.skills') return undefined
    const document = data.skills()?.document()
    if (document === null || document === undefined) return undefined
    return <SkillDocumentPane document={() => data.skills()?.document() ?? undefined} />
  }
  return data.activeThreadId() === null ? undefined : dockOf(data, terminals, browsers)
}

function dockOpenFor(data: AppData): boolean {
  if (data.surface() === 'settings') {
    return data.settingsPage() === 'extensions.skills' && data.skillsDockOpen()
  }
  /* 右坞按对话分账（原版 dockOwner）：入口页与其它功能页没有右坞，列宽整体收起。 */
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

/* 侧栏「代码审查」落到 GitHub PR 整页（左列表 / 中详情 / 右信息栏）；git 改动与 diff 在右坞的「审查」格。 */
function reviewOf(data: AppData) {
  const workspace = data.currentWorkspace()
  if (workspace === null) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 24 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: color('foreground') }}>
          还没有工作区
        </Text>
        <Text style={{ fontSize: 12, lineHeight: 18, color: color('muted-foreground') }}>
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
  if (files === null) return centered('先添加一个项目。')
  return <FilesDockPanel session={files} workspaceName={data.currentWorkspace()?.name ?? null} />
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

function homeOf(data: AppData) {
  return (
    <Home
      providerConfigured={data.providers().map((provider) => provider.configured)}
      providersReady={data.providersLoaded()}
      workspaceName={data.currentWorkspace()?.name ?? null}
      workspaces={data.workspaces()}
      activeWorkspaceId={data.currentWorkspace()?.id ?? null}
      controls={() => data.draftControls()}
      controlsPending={() => data.draftControlsPending()}
      slashCommands={() => data.homeSlashCommands()}
      controlsOpenRequest={() => data.controlsOpenRequest()}
      branch={() => data.branch()}
      branches={() => data.branches()}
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
      <Text style={{ fontSize: 13, lineHeight: 20, color: color('muted-foreground') }}>{text}</Text>
    </View>
  )
}

/* 侧栏行尾那一格：与审查页同一档粗粒度（刚刚 / N分钟 / N小时 / N天 / N周 / N个月 / N年）。 */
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
