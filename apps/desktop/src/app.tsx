import { Banner, ConfirmDialog } from '@poietica/design-system'
import { BrowserRuntime } from '@poietica/feature-browser/ui/runtime'
import type { ThreadSession } from '@poietica/feature-conversation/ui'
import { KEYMAP_COMMANDS, keyBindingsOf } from '@poietica/feature-preferences/ui/keymap-commands'
import { spawnLocalShell } from '@poietica/feature-terminal/ui'
import { TerminalRuntime } from '@poietica/feature-terminal/ui/runtime'
import { Sidebar } from '@poietica/feature-threads/ui'
import { WorkspaceDialog } from '@poietica/feature-workspaces/ui'
import { SettingsNavigation, type SettingsNavPage, WindowShell } from '@poietica/workbench'
import {
  appInfo,
  ErrorBoundary,
  effect,
  fpsEnabled,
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
import { Menu, Window, type WindowRef } from 'nsh/desktop'
import { AppData } from './app-data'
import { logger } from './host/log'
import { savedWindow } from './host/saved-window'
import { createWindowStateWriter, windowStateFileOf } from './host/window-state'
import { applicationMenuOf, keymapAction } from './keymap-actions'
import { UpdateBanner } from './update-banner'
import { UpdateController } from './update-controller'
import { dockFor, dockFullscreenFor, dockOpenFor } from './views/dock'
import { mainOf } from './views/pages'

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
