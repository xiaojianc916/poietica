import { ConfirmDialog, color } from '@poietica/design-system/nsh'
import { AgentSettingsPage, CapabilitiesPage } from '@poietica/feature-agent-settings/ui-nsh'
import { AutomationsPage } from '@poietica/feature-automations/ui-nsh'
import { BrowserPage } from '@poietica/feature-browser/ui-nsh'
import { Home, type ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { ArchivedPage } from '@poietica/feature-conversation/ui-nsh/archived'
import { SkillsPage } from '@poietica/feature-extensions/ui-nsh'
import { McpPage } from '@poietica/feature-extensions/ui-nsh/mcp'
import { FilesDockPanel } from '@poietica/feature-files/ui-nsh/dock'
import { ModelsPage } from '@poietica/feature-models/ui-nsh'
import { ModelRolesGroup } from '@poietica/feature-models/ui-nsh/roles'
import { AboutPage } from '@poietica/feature-platform/ui-nsh/about'
import { StoragePage } from '@poietica/feature-platform/ui-nsh/storage'
import { PolicyGrantsPage } from '@poietica/feature-policy/ui-nsh'
import type { Preferences } from '@poietica/feature-preferences/contract'
import { AppearanceSettingsPage, GeneralSettingsPage } from '@poietica/feature-preferences/ui-nsh'
import { KeymapPage } from '@poietica/feature-preferences/ui-nsh/keymap'
import { PythonKernelGroup } from '@poietica/feature-python/ui-nsh'
import { ReviewDockPanel } from '@poietica/feature-review/ui-nsh/dock'
import { CodeReviewPage } from '@poietica/feature-review/ui-nsh/pr'
import { Sidebar } from '@poietica/feature-threads/ui-nsh'
import { UsagePage } from '@poietica/feature-usage/ui-nsh'
import { WorkBuddyPage } from '@poietica/feature-workbuddy/ui-nsh'
import { WorkspaceDialog } from '@poietica/feature-workspaces/ui-nsh'
import { SettingsNavigation, type SettingsNavPage, WindowShell } from '@poietica/workbench/nsh'
import { effect, Notifications, openUrl, Picker, signal, Text, View } from 'nsh'
import { Scrollbar } from 'nsh/base'
import { Window } from 'nsh/desktop'
import { AppData } from './app-data'
import { KEYMAP_COMMANDS } from './keymap-commands'

const DOCS_URL = 'https://github.com/xiaojianc916/poietica/tree/main/docs'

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
  const pendingDelete = signal<string | null>(null)
  const askDelete = (threadId: string) => {
    if (data.preferences()?.general.confirmBeforeDelete === true) pendingDelete.set(threadId)
    else void data.deleteThread(threadId)
  }

  effect(() => {
    void data.start()
    return () => data.dispose()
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
    const notify = data.preferences()?.general.notifyOnCompletion === true
    if (settledRunning && !running && notify) {
      void Notifications.show({ id: 'turn-done', title: 'Poietica', body: '这一轮已经完成' }).catch(() => undefined)
    }
    settledRunning = running
  })

  return (
    <Window
      id="main"
      title="Poietica"
      frame="none"
      defaultSize={{ width: 1280, height: 800 }}
      minSize={{ width: 960, height: 600 }}
      restoreBounds={false}
    >
      <WindowShell
        sidebar={
          data.surface() === 'settings' ? (
            <SettingsNavigation
              pages={SETTINGS_PAGES}
              groups={SETTINGS_GROUPS}
              activeId={data.settingsPage()}
              onSelect={(pageId) => openSettingsPage(data, pageId)}
              onBack={() => data.navigate('home')}
            />
          ) : (
            <Sidebar
              workspaces={data.workspaces()}
              threads={data.threads()}
              activeThreadId={data.activeThreadId()}
              activeWorkspaceId={data.currentWorkspace()?.id ?? null}
              surface={data.surface()}
              onOpenThread={(threadId) => void data.openThread(threadId)}
              onNewThread={() => void data.closeThread()}
              onSelectWorkspace={(workspaceId) => data.selectWorkspace(workspaceId)}
              onAddWorkspace={() => data.openAddWorkspace()}
              onRename={(threadId, title) => void data.renameThread(threadId, title)}
              onSetPinned={(threadId, pinned) => void data.setThreadPinned(threadId, pinned)}
              onArchive={(threadId) => void data.archiveThread(threadId)}
              onDelete={askDelete}
              onHelp={() => void openUrl(DOCS_URL)}
              onNavigate={(surface) => data.navigate(surface)}
            />
          )
        }
        main={mainOf(data)}
        dock={data.activeThreadId() !== null && data.dockOpen() ? dockOf(data) : undefined}
      />
      <WorkspaceDialog
        open={data.addWorkspaceOpen()}
        onClose={() => data.closeAddWorkspace()}
        onAdd={(path) => void data.addWorkspace(path)}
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
    </Window>
  )
}

/** 主区的面：对话优先；其余按侧栏选中的功能页。 */
/** 切设置页：先把该页的会话挂起来（各页只在自己被打开时读数据）。 */
function openSettingsPage(data: AppData, pageId: string): void {
  data.settingsPage.set(pageId)
  if (pageId === 'usage.overview') data.ensureUsage()
  if (pageId.startsWith('agent-settings.')) data.ensureAgentSettings()
  if (pageId === 'conversation.archived') data.ensureArchived()
  if (pageId === 'extensions.skills') data.ensureSkills()
  if (pageId === 'extensions.mcp') data.ensureMcp()
  if (pageId === 'workbuddy.accounts') data.ensureWorkBuddy()
  if (pageId === 'policy.grants') data.ensurePolicyGrants()
  if (pageId === 'platform.storage') data.ensureStorage()
}

function mainOf(data: AppData) {
  const session = data.activeThreadId() === null ? null : data.session()
  if (session !== null) return threadOf(data, session)
  const surface = data.surface()
  if (surface === 'models') return modelsOf(data)
  if (surface === 'settings') return settingsOf(data)
  if (surface === 'review') return reviewOf(data)
  if (surface === 'files') return filesOf(data)
  if (surface === 'usage') return usageOf(data)
  if (surface === 'browser') return <BrowserPage />
  if (surface === 'automations') return automationsOf(data)
  return homeOf(data)
}

function threadOf(data: AppData, session: ThreadSession) {
  return (
    <ThreadView
      session={session}
      title={data.activeThread()?.title ?? '新对话'}
      workspaceName={data.currentWorkspace()?.name ?? null}
      error={data.error()}
      draft={data.draft()}
      onDraftChange={(text) => data.setDraft(text)}
      dockOpen={data.dockOpen()}
      onToggleDock={() => data.toggleDock()}
    />
  )
}

function dockOf(data: AppData) {
  const panel = data.dockPanel()
  const files = data.files()
  const review = data.review()
  return (
    <View testID="dock-content" style={{ flex: 1, minHeight: 0 }}>
      <View
        style={{
          height: 36,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 8,
          borderBottomWidth: 1,
          borderBottomColor: color('cp-hairline'),
        }}
      >
        <DockTab label="文件" active={panel === 'files'} onPress={() => data.openDockPanel('files')} />
        <DockTab label="浏览器" active={panel === 'browser'} onPress={() => data.openDockPanel('browser')} />
        <DockTab label="审查" active={panel === 'review'} onPress={() => data.openDockPanel('review')} />
        <View style={{ flex: 1 }} />
        <View
          role="button"
          accessibilityLabel="收起辅助面板"
          onPress={() => data.toggleDock()}
          hoverStyle={{ backgroundColor: color('control-hover') }}
          style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text style={{ fontSize: 14, lineHeight: 16, color: color('muted-foreground') }}>×</Text>
        </View>
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>
        {panel === 'files' ? (
          files === null ? (
            centered('先添加一个项目。')
          ) : (
            <FilesDockPanel session={files} workspaceName={data.currentWorkspace()?.name ?? null} />
          )
        ) : panel === 'browser' ? (
          <BrowserPage />
        ) : review === null ? (
          centered('先添加一个项目。')
        ) : (
          <ReviewDockPanel session={review} workspaceName={data.currentWorkspace()?.name ?? null} />
        )}
      </View>
    </View>
  )
}

function DockTab(props: { label: string; active: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('control-hover') }}
      style={{
        height: 24,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 8,
        borderRadius: 6,
        backgroundColor: props.active ? color('sidebar-accent') : 'transparent',
      }}
    >
      <Text
        style={{
          fontSize: 12,
          lineHeight: 16,
          color: props.active ? color('foreground') : color('muted-foreground'),
        }}
      >
        {props.label}
      </Text>
    </View>
  )
}

function modelsOf(data: AppData) {
  return (
    <ModelsPage
      providers={data.providers()}
      models={data.models()}
      hiddenModels={data.preferences()?.modelPicker.hiddenModels ?? []}
      error={data.error()}
      onSetApiKey={(provider, apiKey) => void data.setApiKey(provider, apiKey)}
      onClearApiKey={(provider) => void data.clearApiKey(provider)}
      onVisibilityChange={(alias, visible) => void data.setModelVisibility(alias, visible)}
      onRefresh={() => void Promise.allSettled([data.refreshProviders(), data.refreshModels()])}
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
      pickZip={async () => {
        const picked = await Picker.pickFiles({ filters: [{ name: '技能包', extensions: ['zip'] }] })
        return picked[0]?.name ?? null
      }}
    />
  )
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
    <AboutPage core={data.core} coreState={data.status()} coreAttempt={data.core.attempt()} dataRoot={data.dataRoot} />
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
    <UsagePage session={usage} threadTimes={data.threads().map((thread) => thread.updatedAt)} />
  )
}

function automationsOf(data: AppData) {
  const automations = data.automations()
  return automations === null ? centered('正在读取自动化…') : <AutomationsPage session={automations} />
}

function homeOf(data: AppData) {
  return (
    <Home
      providerConfigured={data.providers().map((provider) => provider.configured)}
      workspaceName={data.currentWorkspace()?.name ?? null}
      workspaces={data.workspaces()}
      activeWorkspaceId={data.currentWorkspace()?.id ?? null}
      onSelectWorkspace={(workspaceId) => data.selectWorkspace(workspaceId)}
      onAddWorkspace={() => data.openAddWorkspace()}
      onOpenSettings={() => data.navigate('settings')}
      onSend={(text) => void data.startThread(text)}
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
