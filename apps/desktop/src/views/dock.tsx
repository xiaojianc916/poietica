import { AgentFace, agentColor, FileTypeMark, Icon, Spinner } from '@poietica/design-system'
import type { BrowserRuntime } from '@poietica/feature-browser/ui/runtime'
import { SubagentPanel } from '@poietica/feature-conversation/ui'
import { AuxiliaryChatPanel } from '@poietica/feature-conversation/ui/auxiliary'
import { SkillDocumentPane } from '@poietica/feature-extensions/ui'
import { FilesDockPlaceholder } from '@poietica/feature-files/ui/dock'
import { FilesPanel } from '@poietica/feature-files/ui/panel'
import type { FilesSession } from '@poietica/feature-files/ui/session'
import { PanelPlaceholder } from '@poietica/feature-files/ui/viewer'
import { ReviewDockPanel } from '@poietica/feature-review/ui/dock'
import { TerminalDockPanel } from '@poietica/feature-terminal/ui'
import type { TerminalRuntime } from '@poietica/feature-terminal/ui/runtime'
import { Dock, type DockTabItem } from '@poietica/workbench'
import { type JSX, token, View } from 'nsh'
import type { AppData, DockPaneId } from '../app-data'
import { browserOf } from './pages'

export function openBrowserTab(browsers: BrowserRuntime): void {
  const previous = browsers.activeId()
  if (previous !== null) browsers.setEditing(previous, false)
  browsers.newTab()
}

export function browserVisible(data: AppData): boolean {
  if (data.activeThreadId() === null) return data.surface() === 'browser'
  return data.dockOpen() && data.dockPanel() === 'browser'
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

function fileNameOf(path: string): string {
  return path.split(/[\\/]/u).at(-1) ?? ''
}

function filesDockTabs(files: FilesSession | null, offer: (typeof DOCK_OFFERS)[number]): DockTabItem[] {
  const path = files?.activeTab()?.path ?? ''
  const title = fileNameOf(path)
  if (title === '') return [{ id: offer.id, title: offer.title, icon: offer.icon }]
  return [
    {
      id: offer.id,
      title,
      icon: offer.icon,
      iconNode: () => <FileTypeMark name={path} size={16} />,
    },
  ]
}

function offerDockTabs(
  terminals: TerminalRuntime,
  browsers: BrowserRuntime,
  files: FilesSession | null,
  offer: (typeof DOCK_OFFERS)[number],
  hasPane: boolean,
): DockTabItem[] {
  if (offer.id === 'browser') {
    return hasPane || browsers.tabs().length > 0 ? browserDockTabs(browsers) : []
  }
  if (offer.id === 'files') {
    return hasPane ? filesDockTabs(files, offer) : []
  }
  if (offer.id === 'terminal') {
    const terminalTabs = terminalDockTabs(terminals)
    return hasPane || terminalTabs.length > 0 ? terminalTabs : []
  }
  return hasPane ? [{ id: offer.id, title: offer.title, icon: offer.icon }] : []
}

function allDockTabs(data: AppData, terminals: TerminalRuntime, browsers: BrowserRuntime): DockTabItem[] {
  const held = data.dockPanes()
  const files = data.files()
  const views = DOCK_OFFERS.flatMap((offer) =>
    offerDockTabs(terminals, browsers, files, offer, held.includes(offer.id)),
  )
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
      {() => <DockContent data={data} terminals={terminals} browsers={browsers} pointer={pointer} />}
    </Dock>
  )
}

function DockContent(props: {
  readonly data: AppData
  readonly terminals: TerminalRuntime
  readonly browsers: BrowserRuntime
  readonly pointer: () => { readonly x: number; readonly y: number } | null
}) {
  return (
    <View testID="dock-body" style={{ flex: 1, minHeight: 0, position: 'relative' }}>
      <View
        testID="dock-panel-content"
        style={{
          flex: 1,
          minHeight: 0,
          display: props.data.dockPanel() === 'browser' ? 'none' : 'flex',
        }}
      >
        {dockPanelOf(props.data, props.terminals, props.pointer)}
      </View>
      <View
        testID="dock-browser"
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          display: props.data.dockPanel() === 'browser' ? 'flex' : 'none',
        }}
      >
        <If when={props.data.dockPanel() === 'browser' || props.browsers.tabs().length > 0}>
          {() => browserOf(props.data, props.browsers, props.pointer)}
        </If>
      </View>
    </View>
  )
}

function dockPanelOf(
  data: AppData,
  terminals: TerminalRuntime,
  pointer: () => { readonly x: number; readonly y: number } | null,
) {
  const panel = data.dockPanel()
  const files = data.files()
  const review = data.review()
  const workspaceName = data.currentWorkspace()?.name ?? null
  if (panel === 'browser') return null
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
            onSendToComposer={(text) => {
              const threadId = data.activeThreadId()
              if (threadId === null) return
              data.insertDraft(threadId, text)
              data.focusComposer()
            }}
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

export function dockFor(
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

export function dockOpenFor(data: AppData): boolean {
  if (data.surface() === 'settings') {
    return data.settingsPage() === 'extensions.skills' && data.skillsDockOpen()
  }
  return data.activeThreadId() !== null && data.dockOpen()
}

export function dockFullscreenFor(data: AppData): boolean {
  if (data.surface() === 'settings') return false
  return data.activeThreadId() !== null && data.dockFullscreen()
}
