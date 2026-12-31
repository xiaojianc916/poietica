import type { BrowserRuntime } from '@poietica/feature-browser/ui/runtime'
import { SubagentPanel } from '@poietica/feature-conversation/ui'
import { AuxiliaryChatPanel } from '@poietica/feature-conversation/ui/auxiliary'
import { SkillDocumentPane } from '@poietica/feature-extensions/ui'
import { ReviewDockPanel } from '@poietica/feature-review/ui/dock'
import { TerminalDockPanel } from '@poietica/feature-terminal/ui'
import { FilesDockPlaceholder } from '@poietica/feature-workspace/ui/dock'
import { FilesPanel } from '@poietica/feature-workspace/ui/panel'
import type { FilesSession } from '@poietica/feature-workspace/ui/session'
import { PanelPlaceholder } from '@poietica/feature-workspace/ui/viewer'
import { AgentFace, agentColor, FileTypeMark, Icon } from '@poietica/ui/controls'
import { Dock, type DockTabItem } from '@poietica/ui/workbench'
import { type JSX, token, View } from 'nsh'
import { Spinner } from 'nsh-ui'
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

export function closeTerminalTab(data: AppData, id: string): void {
  data.terminals.close(id)
  if (data.terminals.tabs().length === 0) data.closeDockPane('terminal')
}

const DOCK_OFFERS = [
  { id: 'auxiliary', title: '辅助对话', icon: 'MessageSquareText' },
  { id: 'files', title: '文件', icon: 'FolderNetwork' },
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
        <Spinner class="size-4 text-foreground" />
      ) : (
        <Icon name="Globe" color={token('foreground')} size={16} />
      ),
  }))
}

function terminalDockTabs(data: AppData): DockTabItem[] {
  return data.terminals.tabs().map((tab) => ({
    id: tab.id,
    title: tab.title,
    icon: 'SquareTerminal',
    ...(tab.programTitle === '' ? {} : { hint: tab.programTitle }),
  }))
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
  data: AppData,
  browsers: BrowserRuntime,
  offer: (typeof DOCK_OFFERS)[number],
  hasPane: boolean,
): DockTabItem[] {
  if (offer.id === 'browser') {
    return hasPane || browsers.tabs().length > 0 ? browserDockTabs(browsers) : []
  }
  if (offer.id === 'files') {
    return hasPane ? filesDockTabs(data.files(), offer) : []
  }
  if (offer.id === 'terminal') {
    const terminalTabs = terminalDockTabs(data)
    return hasPane || terminalTabs.length > 0 ? terminalTabs : []
  }
  return hasPane ? [{ id: offer.id, title: offer.title, icon: offer.icon }] : []
}

function allDockTabs(data: AppData, browsers: BrowserRuntime): DockTabItem[] {
  const held = data.dockPanes()
  const views = DOCK_OFFERS.flatMap((offer) => offerDockTabs(data, browsers, offer, held.includes(offer.id)))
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

function DockSurface(props: {
  readonly data: AppData
  readonly browsers: BrowserRuntime
  readonly pointer: () => { readonly x: number; readonly y: number } | null
}) {
  const data = props.data
  const browsers = props.browsers
  const tabs = (): DockTabItem[] => allDockTabs(data, browsers)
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
    if (data.terminals.tabs().some((tab) => tab.id === id)) {
      closeTerminalTab(data, id)
      return
    }
    data.closeDockPane(id as DockPaneId)
  }
  const activeId = (): string | null => {
    const panel = data.dockPanel()
    if (panel === 'browser') return browsers.activeId() ?? panel
    if (panel === 'terminal') return data.terminals.activeId() ?? null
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
          data.terminals.open()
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
        else if (data.terminals.tabs().some((tab) => tab.id === id)) {
          data.terminals.select(id)
          data.openDockPanel('terminal')
        } else if (isDockPane(id)) data.openDockPanel(id)
      }}
      onToggleFullscreen={() => data.toggleDockFullscreen()}
    >
      {() => <DockContent data={data} browsers={browsers} pointer={props.pointer} />}
    </Dock>
  )
}

function DockContent(props: {
  readonly data: AppData
  readonly browsers: BrowserRuntime
  readonly pointer: () => { readonly x: number; readonly y: number } | null
}) {
  const panel = (): DockPaneId => props.data.dockPanel()
  return (
    <View testID="dock-body" style={{ flex: 1, minHeight: 0, position: 'relative' }}>
      <View
        testID="dock-panel-content"
        style={{
          flex: 1,
          minHeight: 0,
          display: panel() === 'browser' || panel() === 'terminal' ? 'none' : 'flex',
        }}
      >
        {dockPanelOf(props.data)}
      </View>
      <View
        testID="dock-terminal"
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          display: panel() === 'terminal' ? 'flex' : 'none',
        }}
      >
        {/* 终端面板常驻挂载，切到其他右坞面板时只隐藏，保留各标签的终端画面与回滚。 */}
        <If when={panel() === 'terminal' || props.data.terminals.tabs().length > 0}>
          <TerminalDockPanel
            runtime={props.data.terminals}
            visible={() => props.data.dockPanel() === 'terminal' && props.data.dockOpen()}
          />
        </If>
      </View>
      <View
        testID="dock-browser"
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          display: panel() === 'browser' ? 'flex' : 'none',
        }}
      >
        <If when={panel() === 'browser' || props.browsers.tabs().length > 0}>
          {() => browserOf(props.data, props.browsers, props.pointer)}
        </If>
      </View>
    </View>
  )
}

function dockPanelOf(data: AppData) {
  const panel = data.dockPanel()
  const files = data.files()
  const review = data.review()
  const workspaceName = data.currentWorkspace()?.name ?? null
  if (panel === 'browser' || panel === 'terminal') return null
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

export function DockHost(props: {
  readonly data: AppData
  readonly browsers: BrowserRuntime
  readonly pointer: () => { readonly x: number; readonly y: number } | null
}) {
  return (
    <If
      when={props.data.surface() === 'settings'}
      else={<ThreadDock data={props.data} browsers={props.browsers} pointer={props.pointer} />}
    >
      <SkillDock data={props.data} />
    </If>
  )
}

function SkillDock(props: { readonly data: AppData }) {
  return (
    <If when={props.data.settingsPage() === 'extensions.skills' && props.data.skills()?.document() != null}>
      <SkillDocumentPane document={() => props.data.skills()?.document() ?? undefined} />
    </If>
  )
}

function ThreadDock(props: {
  readonly data: AppData
  readonly browsers: BrowserRuntime
  readonly pointer: () => { readonly x: number; readonly y: number } | null
}) {
  return (
    <If when={props.data.activeThreadId() !== null}>
      <DockSurface data={props.data} browsers={props.browsers} pointer={props.pointer} />
    </If>
  )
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
