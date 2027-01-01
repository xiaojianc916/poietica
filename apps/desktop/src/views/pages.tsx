import { ModelsPage } from '@poietica/domain-agent/ui'
import { ModelRolesGroup, ModelRolesSession } from '@poietica/domain-agent/ui/roles'
import { ModelsSession } from '@poietica/domain-agent/ui/session'
import { AgentSettingsPage, CapabilitiesPage } from '@poietica/domain-agent/ui/settings'
import { AgentSettingsSession } from '@poietica/domain-agent/ui/settings-session'
import { AutomationsPage } from '@poietica/domain-automations/ui'
import { AUTOMATION_TOOL_NAME, AutomationToolCard } from '@poietica/domain-automations/ui/tool-card'
import { BrowserPage } from '@poietica/domain-browser/ui'
import type { BrowserRuntime } from '@poietica/domain-browser/ui/runtime'
import { Home, ThreadView, type ToolCardRenderer } from '@poietica/domain-conversation/ui'
import { ArchivedPage, ArchivedSession } from '@poietica/domain-conversation/ui/archived'
import { SkillsPage } from '@poietica/domain-extensions/ui'
import { McpPage, McpSession } from '@poietica/domain-extensions/ui/mcp'
import { PluginsPage, PluginsSession } from '@poietica/domain-extensions/ui/plugins'
import { UsagePage } from '@poietica/domain-insights/ui'
import { UsageSession } from '@poietica/domain-insights/ui/session'
import {
  type CardBanner,
  IntelligentUiCard,
  type IntelligentUiState,
  type StandaloneInput,
} from '@poietica/domain-intelligent-ui/ui'
import type { Preferences } from '@poietica/domain-system/contract'
import { AppearanceSettingsPage, GeneralSettingsPage } from '@poietica/domain-system/ui'
import { AboutPage } from '@poietica/domain-system/ui/about'
import { KeymapPage } from '@poietica/domain-system/ui/keymap'
import { KEYMAP_COMMANDS } from '@poietica/domain-system/ui/keymap-commands'
import { PythonKernelGroup, PythonSession } from '@poietica/domain-system/ui/python'
import { StoragePage, StorageSession } from '@poietica/domain-system/ui/storage'
import { FilesDockPlaceholder } from '@poietica/domain-workspace/ui/dock'
import { FilesPanel } from '@poietica/domain-workspace/ui/panel'
import { errorMessageOf } from '@poietica/foundation'
import { effect, type JSX, openUrl, Text, token, View } from 'nsh'
import { FileDialog } from 'nsh/desktop'
import { type AppData, HOME_ATTACHMENT_KEY, type Surface } from '../app-data'
import { logger } from '../host/log'

export function browserOf(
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

export interface MainViewProps {
  readonly data: AppData
  readonly browsers: BrowserRuntime
  readonly pointer: () => { readonly x: number; readonly y: number } | null
}

type PageKind = Surface | 'thread'

interface PageRoute {
  readonly key: string
  readonly kind: PageKind
  readonly threadId: string | null
}

function routesOf(data: AppData): readonly PageRoute[] {
  const threadId = data.activeThreadId()
  if (threadId !== null) return [{ key: `thread:${threadId}`, kind: 'thread', threadId }]
  const surface = data.surface()
  if (surface === 'settings') {
    return [{ key: `settings:${data.settingsPage()}`, kind: 'settings', threadId: null }]
  }
  return [{ key: `surface:${surface}`, kind: surface, threadId: null }]
}

/** 主区域按路由键显示一个页面：键变化时才重建，页面构建期间不建立跟踪依赖。 */
export function MainView(props: MainViewProps) {
  return (
    <Each of={routesOf(props.data)} key={(route) => route.key}>
      {(route) => pageOf(props.data, route(), props.browsers, props.pointer)}
    </Each>
  )
}

function pageOf(
  data: AppData,
  route: PageRoute,
  browsers: BrowserRuntime,
  pointer: () => { readonly x: number; readonly y: number } | null,
): JSX.Element {
  if (route.kind === 'thread') return threadOf(data, route.threadId ?? '')
  if (route.kind === 'models') return <ModelsRoute data={data} />
  if (route.kind === 'settings') return settingsOf(data)
  if (route.kind === 'plugins') return <PluginsRoute data={data} />
  if (route.kind === 'files') return filesOf(data)
  if (route.kind === 'usage') return <UsageRoute data={data} />
  if (route.kind === 'browser') return browserOf(data, browsers, pointer)
  if (route.kind === 'automations') return automationsOf(data)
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
    handles: (name) => name === 'intelligent_ui' || name === 'intelligent_ui_chart',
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
          bannerError: (cause: unknown, title: string) => data.notify(`${title}：${errorMessageOf(cause)}`, 'error'),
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

function threadOf(data: AppData, threadId: string) {
  return (
    <ThreadView
      session={data.session()}
      title={data.activeThread()?.title ?? '新对话'}
      workspaceName={data.currentWorkspace()?.name ?? null}
      workspacePath={data.currentWorkspace()?.path ?? null}
      error={data.error()}
      draft={data.draft()}
      draftRevision={() => data.draftRevision()}
      pinned={data.activeThread()?.pinned === true}
      sessionId={data.activeThread()?.sessionId ?? null}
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
      toolRenderer={combineToolRenderers(automationToolRenderer(data), intelligentUiRenderer(data, threadId))}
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
        const id = data.activeThreadId()
        if (id !== null) data.removeAttachment(id, attachmentId)
      }}
      onPasteAttachments={(files, tooLarge) => void data.addActivePastedAttachments(files, tooLarge)}
      onDropFiles={(uris) => void data.addActiveDroppedAttachments(uris)}
      worktree={() => data.threadWorktree()}
      worktreeActions={{
        retry: (fetch) => void data.retryThreadWorktree(fetch),
        stop: () => data.stopThreadWorktreeCreation(),
        withdraw: () => data.withdrawThreadWorktree(),
        rename: (name) => data.renameThreadWorktree(name),
        restore: () => data.restoreThreadWorktree(),
        leave: () => void data.continueInProject(),
        prefix: () => data.worktreeNamePrefixed(),
        onPrefixChange: (prefixed) => data.setWorktreeNamePrefixed(prefixed),
      }}
      onRename={(title) => {
        const thread = data.activeThread()
        if (thread !== null) void data.renameThread(thread.id, title)
      }}
      onSetPinned={(pinned) => {
        const thread = data.activeThread()
        if (thread !== null) void data.setThreadPinned(thread.id, pinned)
      }}
      onShare={async () => {
        const thread = data.activeThread()
        if (thread !== null) await data.shareThread(thread.id)
      }}
      onExport={() => {
        const thread = data.activeThread()
        if (thread !== null) void data.exportThread(thread.id)
      }}
      onCopySessionId={() => {
        const thread = data.activeThread()
        if (thread !== null) void data.copySessionId(thread.id)
      }}
      onCreateAutomation={() => {
        const thread = data.activeThread()
        if (thread !== null) void data.createAutomationFromThread(thread.id)
      }}
      onDraftChange={(text) => data.setDraft(text)}
    />
  )
}

function ownedSession<T extends { dispose(): void }>(create: () => T): T {
  const session = create()
  effect(() => () => session.dispose())
  return session
}

function ModelsRoute(props: { readonly data: AppData }) {
  const data = props.data
  const session = ownedSession(() => new ModelsSession(data.core))
  return (
    <ModelsPage
      session={session}
      hiddenModels={() => data.preferences()?.modelPicker.hiddenModels ?? []}
      providerOrder={() => data.preferences()?.modelPicker.providerOrder ?? []}
      onVisibilityChange={(alias, visible) => void data.setModelVisibility(alias, visible)}
    />
  )
}

function settingsOf(data: AppData) {
  return (
    <If when={data.preferences()} else={centered('正在读取设置…')}>
      {(prefs) => settingsPageOf(data, prefs())}
    </If>
  )
}

function settingsPageOf(data: AppData, prefs: Preferences) {
  const page = data.settingsPage()
  if (page === 'models.catalog') return <ModelsRoute data={data} />
  if (page === 'usage.overview') return <UsageRoute data={data} />
  if (page === 'preferences.keymap') return keymapOf(data)
  if (page.startsWith('agent-settings.')) return <AgentSettingsRoute data={data} page={page} />
  if (page === 'extensions.skills') return skillsOf(data)
  if (page === 'extensions.mcp') return <McpRoute data={data} />
  if (page === 'conversation.archived') return <ArchivedRoute data={data} />
  if (page === 'platform.storage') return <StorageRoute data={data} />
  if (page === 'platform.about') return aboutOf(data)
  if (page === 'preferences.appearance') return appearanceOf(data, prefs)
  return <GeneralSettingsRoute data={data} prefs={prefs} />
}

function GeneralSettingsRoute(props: { readonly data: AppData; readonly prefs: Preferences }) {
  const data = props.data
  const roles = ownedSession(() => new ModelRolesSession(data.core))
  const python = ownedSession(() => new PythonSession(data.core))
  return (
    <GeneralSettingsPage
      preferences={data.preferences() ?? props.prefs}
      onUpdate={(patch) => void data.updatePreferences(patch)}
      sections={[
        { id: 'models.roles', node: <ModelRolesGroup session={roles} /> },
        { id: 'python.runtime', node: <PythonKernelGroup session={python} /> },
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

function AgentSettingsRoute(props: { readonly data: AppData; readonly page: string }) {
  const session = ownedSession(() => new AgentSettingsSession(props.data.core))
  if (props.page === 'agent-settings.capabilities') return <CapabilitiesPage session={session} />
  return <AgentSettingsPage session={session} section={props.page === 'agent-settings.memory' ? 'memory' : 'persona'} />
}

function skillsOf(data: AppData) {
  const session = data.skills()
  if (session === null) return centered('正在读取技能…')
  return (
    <SkillsPage
      session={session}
      pickDirectory={() => FileDialog.openFolder({ title: '选择技能文件夹' })}
      pickZip={() =>
        FileDialog.openFile({
          title: '选择技能包',
          filters: [{ name: 'Zip 压缩包', extensions: ['zip'] }],
        })
      }
      documentVisible={() => data.skillsDockOpen()}
      onDocumentVisibleChange={(open) => data.setSkillsDockOpen(open)}
    />
  )
}

function McpRoute(props: { readonly data: AppData }) {
  const session = ownedSession(() => new McpSession(props.data.core))
  return <McpPage session={session} />
}

function PluginsRoute(props: { readonly data: AppData }) {
  const session = ownedSession(() => new PluginsSession(props.data.core))
  return <PluginsPage session={session} />
}

function ArchivedRoute(props: { readonly data: AppData }) {
  const data = props.data
  const session = ownedSession(() => new ArchivedSession(data.core))
  return (
    <ArchivedPage
      session={session}
      workspaceNames={new Map(data.workspaces().map((workspace) => [workspace.id, workspace.name]))}
    />
  )
}

function StorageRoute(props: { readonly data: AppData }) {
  const session = ownedSession(() => new StorageSession(props.data.core))
  return <StoragePage session={session} />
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
        onAutoCheckChange: ({ checked }) => void data.updatePreferences({ updates: { autoCheck: checked } }),
      }}
    />
  )
}

function appearanceOf(data: AppData, prefs: Preferences) {
  return (
    <AppearanceSettingsPage
      preferences={data.preferences() ?? prefs}
      autoTour={data.mascotAutoTour()}
      followPointer={data.mascotFollowPointer()}
      onUiState={(key, value) => data.setMascotUiState(key, value)}
      onUpdate={(patch) => void data.updatePreferences(patch)}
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

function UsageRoute(props: { readonly data: AppData }) {
  const data = props.data
  const session = ownedSession(() => new UsageSession(data.core))
  effect(() => {
    void session.start()
  })
  return (
    <UsagePage
      session={session}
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
      workspaces={data.localWorkspaces().map((workspace) => ({ id: workspace.id, name: workspace.name }))}
      activeWorkspaceId={data.currentWorkspace()?.id ?? null}
      onOpenThread={(threadId) => void data.openThread(threadId)}
      onAddWorkspace={() => data.openAddWorkspace()}
      request={() => data.automationRequest()}
      onRequestConsumed={(id) => data.consumeAutomationRequest(id)}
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
      workspaces={data.localWorkspaces().map((workspace) => ({ id: workspace.id, name: workspace.name }))}
      activeWorkspaceId={data.currentWorkspace()?.id ?? null}
      worktree={{
        checkout: () => data.worktreeInspect(),
        request: () => data.worktreeRequest(),
        prefix: () => data.worktreeNamePrefixed(),
        bases: (query, signal) => data.homeWorktreeBases(query, signal),
        onToggle: (checked) => data.toggleHomeWorktree(checked),
        onChooseBase: (ref) => data.chooseHomeWorktreeBase(ref),
        onSubmitName: (name) => data.submitHomeWorktreeName(name),
        onPrefixChange: (prefixed) => data.setWorktreeNamePrefixed(prefixed),
      }}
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
