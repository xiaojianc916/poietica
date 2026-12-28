import type { BrowserRuntime } from '@poietica/feature-browser/ui/runtime'
import { errorMessageOf } from '@poietica/foundation'
import { appInfo, fpsEnabled, setFpsEnabled } from 'nsh'
import type { MenuItem } from 'nsh/desktop'
import type { AppData, DockPaneId } from './app-data'
import { logger } from './host/log'
import { browserVisible, closeTerminalTab, openBrowserTab } from './views/dock'

function openSettingsPage(data: AppData, pageId: string): void {
  data.openSettingsPage(pageId)
}

export function keymapAction(
  data: AppData,
  commandId: string,
  askDelete: (threadId: string) => void,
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
          logger.warn('keymap cancel failed', { error: errorMessageOf(error) })
          data.notify('没能停止运行，请重试', 'error')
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
        if (!wasOpen && data.terminals.tabs().length === 0) data.terminals.open()
        if (wasOpen) data.closeDock()
        else data.openDockPanel('terminal')
      }
    case 'terminal.new':
      return () => {
        if (data.activeThreadId() === null) return
        data.terminals.open()
        data.openDockPanel('terminal')
      }
    case 'terminal.closeActive':
      return () => {
        const id = data.terminals.activeId()
        if (id !== null) closeTerminalTab(data, id)
      }
    case 'terminal.clear':
      return () => data.terminals.clearActive()
    case 'browser.toggle':
      return () => {
        if (data.activeThreadId() === null) return
        if (data.dockOpen() && data.dockPanel() === 'browser') {
          data.closeDock()
          return
        }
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
        if (!browsers.startPick()) data.notify('先打开一个网页，再拾取元素')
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
          logger.warn('keymap open data folder failed', { error: errorMessageOf(error) })
          data.notify('没能打开数据文件夹，请重试', 'error')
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

export function applicationMenuOf(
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
