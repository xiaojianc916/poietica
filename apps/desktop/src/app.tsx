import { BrowserRuntime } from '@poietica/domain-browser/ui/runtime'
import type { ThreadSession } from '@poietica/domain-conversation/ui'
import { Sidebar } from '@poietica/domain-conversation/ui/sidebar'
import { KEYMAP_COMMANDS, keyBindingsOf } from '@poietica/domain-system/ui/keymap-commands'
import { WorkspaceDialog } from '@poietica/domain-workspace/ui'
import { appScrollbarTheme, Banner } from '@poietica/ui/controls'
import { CHROME_HEIGHT, SettingsNavigation, type SettingsNavPage, WindowShell } from '@poietica/ui/workbench'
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
  untracked,
  View,
} from 'nsh'
import { Scrollbar } from 'nsh/base'
import { Menu, Window, type WindowRef } from 'nsh/desktop'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from 'nsh-ui'
import { sharedAppData } from './app-data'
import { logger } from './host/log'
import { savedWindow } from './host/saved-window'
import { createWindowStateWriter, windowStateFileOf } from './host/window-state'
import { applicationMenuOf, keymapAction } from './keymap-actions'
import { UpdateBanner } from './update-banner'
import { UpdateController } from './update-controller'
import { DockHost, dockFullscreenFor, dockOpenFor } from './views/dock'
import { MainView } from './views/pages'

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
  { id: 'extensions.skills', title: '技能', icon: 'Package', group: 'agent', order: 500 },
  { id: 'extensions.plugins', title: '插件', icon: 'Layers', group: 'agent', order: 510 },
  { id: 'extensions.mcp', title: 'MCP', icon: 'Plug', group: 'agent', order: 520 },
  { id: 'preferences.keymap', title: '快捷键', icon: 'Keyboard', group: 'agent', order: 530 },
  { id: 'agent-settings.capabilities', title: '电脑控制', icon: 'Monitor', group: 'agent', order: 540 },
  { id: 'usage.overview', title: '用量', icon: 'Zap', group: 'agent', order: 700 },
  { id: 'conversation.archived', title: '已归档', icon: 'Archive', group: 'agent', order: 710 },
  { id: 'platform.storage', title: '存储', icon: 'HardDrive', group: 'system', order: 900 },
  { id: 'platform.about', title: '关于', icon: 'Info', group: 'system', order: 1000 },
]

export function PoieticaApp() {
  const data = sharedAppData()
  const updates = new UpdateController({ error: (message) => data.notify(message, 'error') })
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
  const requestInstall = (): void => {
    if (updates.phase() !== 'ready') return
    if ((data.session()?.running() ?? false) === false) void updates.install()
    else pendingRestart.set(true)
  }
  const checkUpdate = (): void => {
    const phase = updates.phase()
    if (phase === 'ready') {
      requestInstall()
      return
    }
    if (phase === 'checking' || phase === 'downloading') return
    void updates.check(true)
  }

  effect(() => {
    void data.start()
    return () => {
      for (const off of windowStateOffs.splice(0)) off()
      windowStateWriter.dispose()
      updates.dispose()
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
      const action = keymapAction(data, binding.commandId, askDelete, browsers)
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
    Scrollbar.setTheme(appScrollbarTheme())
    return () => Scrollbar.setTheme(null)
  })

  let settledRunning = false
  effect(() => {
    const running = data.session()?.running() ?? false
    const threadId = data.activeThreadId()
    const notify = data.preferences()?.general.notifyOnCompletion === true
    if (settledRunning && !running && notify) {
      const id = threadId === null ? 'turn-done' : `thread:${threadId}`
      const threads = untracked(() => data.threads())
      const task = threads.find((thread) => thread.id === threadId)?.title.trim() ?? ''
      void Notifications.show({ id, title: '任务已完成', body: `任务：${task}` }).catch(() => undefined)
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

  const main = <MainView data={data} browsers={browsers} pointer={pointer} />

  return (
    <Window
      id="main"
      title="Poietica"
      // nsh.json 的 window 只是「本次运行第一个窗口」的启动默认值：热更新重渲染根组件时
      // <Window> 会重新开窗，拿不到那份默认值，标题栏就退回系统样式。这里显式给上，重开也一致。
      titleBar={{ style: 'hidden', height: CHROME_HEIGHT }}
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
      <ErrorBoundary fallback={(error) => crashScreen(error)}>
        <WindowShell
          sidebar={
            <If
              when={data.surface() === 'settings'}
              else={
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
                  onCheckUpdate={checkUpdate}
                  onOpenDevtools={() => {
                    if (!appInfo().development) return
                    setFpsEnabled(!fpsEnabled())
                  }}
                  onOpenUrl={(url) => void openUrl(url)}
                  onNavigate={(surface) => data.navigate(surface)}
                />
              }
            >
              <SettingsNavigation
                pages={SETTINGS_PAGES}
                groups={SETTINGS_GROUPS}
                activeId={data.settingsPage()}
                onSelect={(pageId) => data.openSettingsPage(pageId)}
                onBack={() => data.navigate('home')}
              />
            </If>
          }
          main={main}
          dock={<DockHost data={data} browsers={browsers} pointer={pointer} />}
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
      <UpdateBanner updates={updates} onInstall={requestInstall} />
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
                  data.dismissNotice(notice().id)
                  action.run()
                },
              }))
            }
            holdMs={() => notice().holdMs}
            onDone={() => data.dismissNotice(notice().id)}
          />
        )}
      </If>
      <AlertDialog
        open={data.pendingShareThreadId() !== null}
        onOpenChange={(event) => {
          if (!event.open && event.reason !== 'select') data.cancelShare()
        }}
      >
        <AlertDialogContent testID="share-thread-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>分享这条对话？</AlertDialogTitle>
            <AlertDialogDescription>
              会加密上传这条对话，生成链接并复制到剪贴板；拿到链接的人都能打开。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => data.cancelShare()}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              onPress={() => {
                const threadId = data.pendingShareThreadId()
                data.cancelShare()
                if (threadId !== null) void data.shareThread(threadId)
              }}
            >
              生成并复制链接
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={pendingRestart()}
        onOpenChange={(event) => {
          if (!event.open) pendingRestart.set(false)
        }}
      >
        <AlertDialogContent testID="restart-update-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>重启并安装？</AlertDialogTitle>
            <AlertDialogDescription>有对话正在运行，重启会中断它们。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => pendingRestart.set(false)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              variant="destructive"
              onPress={() => {
                pendingRestart.set(false)
                void updates.install()
              }}
            >
              重启并安装
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={pendingDelete() !== null}
        onOpenChange={(event) => {
          if (!event.open && event.reason !== 'select') pendingDelete.set(null)
        }}
      >
        <AlertDialogContent testID="delete-thread-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>删除这条对话？</AlertDialogTitle>
            <AlertDialogDescription>
              {`「${data.threads().find((thread) => thread.id === pendingDelete())?.title ?? ''}」的对话记录会被删除，不能恢复。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => pendingDelete.set(null)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              variant="destructive"
              onPress={() => {
                const threadId = pendingDelete()
                pendingDelete.set(null)
                if (threadId !== null) void data.deleteThread(threadId)
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={pendingWorkspaceDelete() !== null}
        onOpenChange={(event) => {
          if (!event.open && event.reason !== 'select') pendingWorkspaceDelete.set(null)
        }}
      >
        <AlertDialogContent testID="delete-workspace-dialog" size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>删除工作区？</AlertDialogTitle>
            <AlertDialogDescription>
              {`「${pendingWorkspaceDelete()?.name ?? ''}」会从侧栏移除，其中的对话一并删除；磁盘上的文件夹保留。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel testID="confirm-cancel" onPress={() => pendingWorkspaceDelete.set(null)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              testID="confirm-accept"
              variant="destructive"
              onPress={() => {
                const workspace = pendingWorkspaceDelete()
                pendingWorkspaceDelete.set(null)
                if (workspace !== null) void data.removeWorkspace(workspace.id)
              }}
            >
              删除工作区
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Window>
  )
}

function crashScreen(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error)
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
