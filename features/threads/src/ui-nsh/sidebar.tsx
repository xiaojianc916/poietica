import {
  AppDialog,
  AppMenu,
  AppMenuItem,
  Button,
  color,
  Icon,
  type IconName,
  points,
  ScrollArea,
  StateDot,
  TextField,
} from '@poietica/design-system/nsh'
import { Overlay, signal, Text, View } from 'nsh'
import { HelpMenu, type UpdatePhase } from './help-menu'

/*
 * 侧栏：导航行、项目栏（标题 + 搜索/视图选项/添加）、工作区组头与会话行、底部帮助/设置。
 *
 * 行几何全部读 --ui-row-* 那一族（packages/design-system/src/tokens/rows.css）：
 * 行高 32、内缩 8、行尾 8、栏间距 8、图标 16、圆角 10；前导 = 中线 24 − 内缩 8 − 图标半宽 8 = 8。
 * 会话行多缩进一格（前导 + 图标 + 间距 = 32），状态点绝对定位进那一格里 —— 与
 * features/conversation/src/ui/threads/view/assistant-threads.css 逐条同源。
 */

interface NavRow {
  readonly id: string
  readonly label: string
  readonly icon: IconName
}

const NAV_ROWS: readonly NavRow[] = [
  { id: 'new', label: '新建对话', icon: 'SquarePen' },
  { id: 'review', label: '代码审查', icon: 'GitPullRequest' },
  { id: 'automations', label: '自动化', icon: 'AlarmClock' },
]

/* 行几何（rows.css）：内缩 8、行尾 8、栏间距 8、图标 16、行高 32、圆角 10、前导 8。 */
const ROW_INSET = 8
const ROW_TRAIL = 8
const ROW_GAP = 8
const ROW_ICON = 16
const ROW_HEIGHT = 32
const ROW_LEAD = 8

/* 栏间距：DOM 用 calc(--ui-hairline * 2) = 2px。 */
const SECTION_GAP = 2
/* 会话行前导：前导 + 图标 + 间距 = 32（标题落在组头名字右边一格）。 */
const THREAD_LEAD = ROW_LEAD + ROW_ICON + ROW_GAP
/* 项目栏与底部那几枚图标钮：28 见方、圆角 md（threads-header.css / sidebar-footer.tsx 的 size-7）。 */
const HEADER_BUTTON = 28
const HEADER_BUTTON_GAP = ROW_GAP / 2
/* 行尾动作与时间：20 见方（--assistant-threads-action-size）。 */
const ROW_ACTION = 20

export interface SidebarThread {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly archived: boolean
  readonly pinned?: boolean
  /** 相对时间那一格（「3 分钟前」）；没有就不画。 */
  readonly elapsed?: string | null
  /** 平铺视图按最近活动倒序；缺席按 0 排在后面。 */
  readonly updatedAt?: number
  /** 运行时状态与待答交互（Thread 行上的真值，决定行首记号与行尾短标签）。 */
  readonly state?: string
  readonly pendingInteraction?: string | null
  readonly origin?: string
  readonly doneUnread?: boolean
}

export interface SidebarWorkspace {
  readonly id: string
  readonly name: string
  /** 目录此刻是否还在（不存在时置灰并给一个警告字形）。 */
  readonly exists?: boolean
}

export interface SidebarProps {
  readonly workspaces: readonly SidebarWorkspace[]
  readonly threads: readonly SidebarThread[]
  readonly activeThreadId: string | null
  readonly activeWorkspaceId?: string | null
  /** 当前停在哪一面（新建对话/代码审查/自动化/模型/设置）。 */
  readonly surface?: string
  readonly onOpenThread: (threadId: string) => void
  readonly onNewThread: () => void
  readonly onSelectWorkspace?: (workspaceId: string) => void
  readonly onAddWorkspace?: () => void
  /** 在某个项目里新建对话：切到那个项目并回入口页（原版组头的铅笔）。 */
  readonly onCreateThreadIn?: (workspaceId: string) => void
  /** 删除项目：移除记录与其中对话，不动磁盘目录；确认框由外层负责。 */
  readonly onRemoveWorkspace?: (workspaceId: string) => void
  readonly onRename?: (threadId: string, title: string) => void
  readonly onSetPinned?: (threadId: string, pinned: boolean) => void
  readonly onArchive?: (threadId: string) => void
  readonly onDelete?: (threadId: string) => void
  /** 帮助菜单那四行（原版 sidebar-footer.tsx 的 HelpMenu）。 */
  readonly docsUrl?: string
  readonly repositoryUrl?: string
  readonly updatePhase?: () => UpdatePhase
  readonly onCheckUpdate?: () => void
  readonly onOpenDevtools?: () => void
  readonly onOpenUrl?: (url: string) => void
  readonly onNavigate?: (
    surface: 'review' | 'automations' | 'files' | 'usage' | 'browser' | 'models' | 'settings',
  ) => void
  /** 「自动化」导航行右侧的启用数（原版只画大于 0 的）。 */
  readonly automationCount?: () => number
}

interface ThreadMenu {
  readonly threadId: string
  readonly title: string
  readonly pinned: boolean
  readonly x: number
  readonly y: number
}

type GroupBy = 'workspace' | 'flat'
type ArchivedFilter = 'hide' | 'show' | 'only'

interface SidebarThreadGroup {
  readonly id: string
  /** null = 单列表那一档，整张名单没有组头。 */
  readonly workspace: SidebarWorkspace | null
  readonly threads: readonly SidebarThread[]
}

/* 与 thread-view.ts 的 FLAT_GROUP_ID 同值：单列表只有一个无名组。 */
const FLAT_GROUP_ID = '__flat__'

type PendingKind = 'approval' | 'plan' | 'question'

const PENDING_LABEL: Readonly<Record<PendingKind, string>> = {
  approval: '等待审批',
  plan: '计划待审',
  question: '等待回答',
}

const PENDING_COMPACT: Readonly<Record<PendingKind, string>> = {
  approval: '待审批',
  plan: '计划待审',
  question: '待回答',
}

function pendingOf(value: string | null | undefined): PendingKind | null {
  return value === 'approval' || value === 'plan' || value === 'question' ? value : null
}

interface RenameTarget {
  readonly threadId: string
  readonly title: string
}

export function Sidebar(props: SidebarProps) {
  const menu = signal<ThreadMenu | null>(null)
  const rename = signal<RenameTarget | null>(null)
  const renameText = signal('')
  /* 搜索展开时「项目」标题让位（threads-header.css 的 data-searching）。 */
  const searching = signal(false)
  const query = signal('')
  const collapsed = signal<ReadonlySet<string>>(new Set())
  const groupBy = signal<GroupBy>('workspace')
  /* 默认隐藏已归档：与原版 ARCHIVED_FILTER.hide 同一档。 */
  const archivedFilter = signal<ArchivedFilter>('hide')
  const activeId = () => props.activeThreadId

  const groups = (): readonly SidebarThreadGroup[] => {
    const needle = query().trim().toLowerCase()
    const filter = archivedFilter()
    const visibleThreads = props.threads.filter(
      (thread) =>
        (filter === 'only' ? thread.archived : filter === 'show' ? true : !thread.archived) &&
        (needle === '' || thread.title.toLowerCase().includes(needle)),
    )

    if (groupBy() === 'flat') {
      if (visibleThreads.length === 0) return []
      return [
        {
          id: FLAT_GROUP_ID,
          workspace: null,
          threads: [...visibleThreads].sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0)),
        },
      ]
    }

    /* 组序 = 组内最近活动倒序，空项目按工作区表原序接在后面（原版 groupByWorkspace + 空项目补齐）。 */
    const allByWorkspace = new Map<string, SidebarThread[]>()
    for (const thread of props.threads) {
      const held = allByWorkspace.get(thread.workspaceId)
      if (held === undefined) allByWorkspace.set(thread.workspaceId, [thread])
      else held.push(thread)
    }
    const latestOf = (workspaceId: string): number =>
      Math.max(0, ...(allByWorkspace.get(workspaceId) ?? []).map((thread) => thread.updatedAt ?? 0))
    const ordered = [
      ...props.workspaces
        .filter((workspace) => (allByWorkspace.get(workspace.id)?.length ?? 0) > 0)
        .sort((left, right) => latestOf(right.id) - latestOf(left.id)),
      ...props.workspaces.filter((workspace) => (allByWorkspace.get(workspace.id)?.length ?? 0) === 0),
    ]
    return ordered
      .map((workspace) => ({
        id: workspace.id,
        workspace,
        threads: visibleThreads.filter((thread) => thread.workspaceId === workspace.id),
      }))
      .filter((group) => group.threads.length > 0 || needle === '')
  }

  const toggleGroup = (workspaceId: string): void => {
    const held = new Set(collapsed())
    if (held.has(workspaceId)) held.delete(workspaceId)
    else held.add(workspaceId)
    collapsed.set(held)
  }

  return (
    <View testID="sidebar-content" style={{ flex: 1, minHeight: 0 }}>
      {/* 导航：padding-inline 8、padding-block 8/4。 */}
      {/* 导航行之间留 1px 缝（DOM 的 gap-px）：两行相邻的悬停底才不会被读成一整块。 */}
      <View style={{ paddingHorizontal: ROW_INSET, paddingTop: 8, paddingBottom: 4, gap: 1, flexShrink: 0 }}>
        <Each of={NAV_ROWS} key={(row) => row.id}>
          {(row) => (
            <NavItem
              row={row()}
              count={row().id === 'automations' ? props.automationCount : undefined}
              active={
                row().id === 'new'
                  ? activeId() === null && (props.surface ?? 'home') === 'home'
                  : row().id === props.surface
              }
              onPress={() => {
                const id = row().id
                if (id === 'new') props.onNewThread()
                else if (id === 'review' || id === 'automations') props.onNavigate?.(id)
              }}
            />
          )}
        </Each>
      </View>

      {/* 项目栏：标题在左，三枚 28 见方按钮靠右（搜索 → 视图选项 → 添加），间距 4。 */}
      <View
        testID="threads-header"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: HEADER_BUTTON_GAP,
          paddingHorizontal: ROW_INSET,
          flexShrink: 0,
        }}
      >
        <If when={!searching()}>
          <View
            style={{
              height: ROW_HEIGHT,
              flexDirection: 'row',
              alignItems: 'center',
              gap: ROW_GAP,
              paddingLeft: ROW_LEAD,
              paddingRight: ROW_TRAIL,
            }}
          >
            <Text style={{ fontSize: 13, lineHeight: 17.6, color: color('cp-ink') }}>项目</Text>
          </View>
        </If>

        <If when={searching()}>
          {/* 搜索展开：吃掉整条栏，标题与另两枚让位；底色读输入框那一档，只给底不画边。 */}
          <View
            style={{
              flex: 1,
              minWidth: 0,
              height: HEADER_BUTTON,
              flexDirection: 'row',
              alignItems: 'center',
              borderRadius: points('radius-sm'),
              paddingHorizontal: 1,
              backgroundColor: color('input-surface'),
            }}
          >
            <HeaderButton icon="Search" label="搜索会话" active onPress={() => searching.set(false)} />
            <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
              <TextField
                testID="threads-search"
                value={query()}
                autoFocus
                placeholder="搜索会话名称"
                onChange={(value) => query.set(value)}
                onSubmit={() => searching.set(false)}
                style={{
                  minHeight: HEADER_BUTTON - 8,
                  paddingVertical: 0,
                  paddingHorizontal: 0,
                  borderWidth: 0,
                  backgroundColor: 'transparent',
                  fontSize: 13,
                }}
              />
            </View>
            <View
              role="button"
              accessibilityLabel="清除搜索"
              onPress={() => {
                query.set('')
                searching.set(false)
              }}
              hoverStyle={{ backgroundColor: color('sidebar-accent') }}
              style={{
                width: HEADER_BUTTON - 4,
                height: HEADER_BUTTON - 4,
                marginRight: 2,
                borderRadius: points('radius-md'),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="X" color={color('cp-ink-muted')} />
            </View>
          </View>
        </If>

        <If when={!searching()}>
          <View style={{ flex: 1 }} />
          <HeaderButton icon="Search" label="搜索" active={false} onPress={() => searching.set(true)} />
          <ViewOptionsButton
            groupBy={() => groupBy()}
            archivedFilter={() => archivedFilter()}
            onGroupByChange={(value) => groupBy.set(value)}
            onArchivedFilterChange={(value) => archivedFilter.set(value)}
          />
          <HeaderButton icon="Plus" label="添加工作区" active={false} onPress={() => props.onAddWorkspace?.()} />
        </If>
      </View>

      {/* 会话列表：唯一滚动盒（滚动条只作用于它，「项目」那一栏在它外面）。 */}
      <ScrollArea style={{ flex: 1, minHeight: 0 }} showBar={false}>
        <View style={{ paddingHorizontal: ROW_INSET, paddingBottom: 8 }}>
          <Each of={groups()} key={(group) => group.id}>
            {(group) => (
              <View style={{ gap: SECTION_GAP }}>
                <If when={group().workspace}>
                  {(workspace) => (
                    <WorkspaceHeader
                      workspace={workspace()}
                      open={!collapsed().has(group().id)}
                      onToggle={() => toggleGroup(group().id)}
                      onPress={() => props.onSelectWorkspace?.(workspace().id)}
                      onCreate={() => props.onCreateThreadIn?.(workspace().id)}
                      onRemove={
                        props.onRemoveWorkspace === undefined
                          ? undefined
                          : () => props.onRemoveWorkspace?.(workspace().id)
                      }
                    />
                  )}
                </If>
                <If when={group().workspace === null || !collapsed().has(group().id)}>
                  <View style={{ gap: SECTION_GAP }}>
                    <Each of={group().threads} key={(thread) => thread.id}>
                      {(thread) => (
                        <ThreadItem
                          thread={thread()}
                          active={activeId() === thread().id}
                          onPress={() => props.onOpenThread(thread().id)}
                          onPin={(pinned) => props.onSetPinned?.(thread().id, pinned)}
                          onArchive={() => props.onArchive?.(thread().id)}
                          onMenu={(x, y) =>
                            menu.set({
                              threadId: thread().id,
                              title: thread().title,
                              pinned: thread().pinned === true,
                              x,
                              y,
                            })
                          }
                        />
                      )}
                    </Each>
                  </View>
                </If>
              </View>
            )}
          </Each>
        </View>
      </ScrollArea>

      <If when={menu()}>
        {(current) => (
          <ThreadContextMenu
            menu={current()}
            onClose={() => menu.set(null)}
            onRename={() => {
              renameText.set(current().title)
              rename.set({ threadId: current().threadId, title: current().title })
              menu.set(null)
            }}
            onSetPinned={(pinned) => {
              props.onSetPinned?.(current().threadId, pinned)
              menu.set(null)
            }}
            onArchive={() => {
              props.onArchive?.(current().threadId)
              menu.set(null)
            }}
            onDelete={() => {
              props.onDelete?.(current().threadId)
              menu.set(null)
            }}
          />
        )}
      </If>

      {/* 底部行：px 8 py 6、间距 4、两枚 28 见方（sidebar-footer.tsx）。 */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: ROW_INSET,
          paddingVertical: 6,
          flexShrink: 0,
        }}
      >
        <View style={{ flex: 1 }} />
        <HelpMenu
          docsUrl={props.docsUrl ?? ''}
          repositoryUrl={props.repositoryUrl ?? ''}
          updatePhase={() => props.updatePhase?.() ?? 'idle'}
          onCheckUpdate={() => props.onCheckUpdate?.()}
          onOpenDevtools={() => props.onOpenDevtools?.()}
          onOpenUrl={(url) => props.onOpenUrl?.(url)}
        />
        <HeaderButton
          icon="Settings"
          label="设置"
          active={props.surface === 'settings'}
          onPress={() => props.onNavigate?.('settings')}
        />
      </View>

      <If when={rename()}>
        {(target) => (
          <AppDialog
            open
            title="重命名对话"
            testID="thread-rename-dialog"
            onOpenChange={(event) => event.open === false && rename.set(null)}
          >
            <View style={{ gap: 12 }}>
              <TextField
                testID="thread-rename"
                value={renameText()}
                autoFocus
                onChange={(value) => renameText.set(value)}
                onSubmit={() => {
                  const title = renameText().trim()
                  if (title === '') return
                  props.onRename?.(target().threadId, title)
                  rename.set(null)
                }}
              />
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                <Button variant="ghost" size="sm" testID="thread-rename-cancel" onPress={() => rename.set(null)}>
                  <Text>取消</Text>
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  testID="thread-rename-save"
                  disabled={renameText().trim() === ''}
                  onPress={() => {
                    const title = renameText().trim()
                    if (title === '') return
                    props.onRename?.(target().threadId, title)
                    rename.set(null)
                  }}
                >
                  <Text>保存</Text>
                </Button>
              </View>
            </View>
          </AppDialog>
        )}
      </If>
    </View>
  )
}

/* 导航行：32 高、圆角 lg、前导 8 / 行尾 8、间距 8、12px 字重 500、悬停 sidebar-accent。 */
function NavItem(props: {
  readonly row: NavRow
  readonly count?: () => number
  readonly active: boolean
  readonly onPress: () => void
}) {
  const count = () => (props.count === undefined ? 0 : props.count())
  return (
    <View
      testID={`nav-${props.row.id}`}
      role="button"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
      style={{
        height: ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        gap: ROW_GAP,
        paddingLeft: ROW_LEAD,
        paddingRight: ROW_TRAIL,
        borderRadius: points('radius-lg'),
        backgroundColor: props.active ? color('sidebar-accent') : 'transparent',
      }}
    >
      <Icon name={props.row.icon} color={color('muted-foreground')} />
      <Text
        style={{
          flexShrink: 1,
          fontSize: 12,
          lineHeight: 16,
          numberOfLines: 1,
          fontWeight: '500',
          color: props.active ? color('foreground') : color('muted-foreground'),
        }}
      >
        {props.row.label}
      </Text>
      <If when={count() > 0}>
        <Text
          testID={`nav-count-${props.row.id}`}
          style={{
            marginLeft: 'auto',
            flexShrink: 0,
            fontSize: 12,
            lineHeight: 16,
            fontVariant: ['tabular-nums'],
            color: color('muted-foreground'),
          }}
        >
          {String(count())}
        </Text>
      </If>
    </View>
  )
}

/* 项目栏与底部那几枚：28 见方、圆角 md；静息 ink-muted，悬停铺 sidebar-accent 并提亮到 foreground。 */
function HeaderButton(props: {
  readonly icon: IconName
  readonly label: string
  readonly active: boolean
  readonly onPress: () => void
}) {
  const hovering = signal(false)
  const lit = (): boolean => hovering() || props.active
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.active }}
      onPress={props.onPress}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
      style={{
        width: HEADER_BUTTON,
        height: HEADER_BUTTON,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: points('radius-md'),
        backgroundColor: props.active ? color('sidebar-accent') : 'transparent',
      }}
    >
      <Icon name={props.icon} color={lit() ? color('foreground') : color('cp-ink-muted')} />
    </View>
  )
}

/* 视图选项：分组方式与归档筛选（照 threads-header.tsx 与 thread-view.ts）。 */
function ViewOptionsButton(props: {
  readonly groupBy: () => GroupBy
  readonly archivedFilter: () => ArchivedFilter
  readonly onGroupByChange: (value: GroupBy) => void
  readonly onArchivedFilterChange: (value: ArchivedFilter) => void
}) {
  const open = signal(false)
  return (
    <AppMenu
      testID="threads-view-options"
      align="end"
      popupStyle={{ minWidth: 200 }}
      onOpenChange={(event) => open.set(event.open)}
      trigger={
        <View
          role="button"
          accessibilityLabel="视图选项"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('sidebar-accent') }}
          style={{
            width: HEADER_BUTTON,
            height: HEADER_BUTTON,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: points('radius-md'),
            backgroundColor: open() ? color('sidebar-accent') : 'transparent',
          }}
        >
          <Icon name="Menu" color={open() ? color('foreground') : color('cp-ink-muted')} />
        </View>
      }
    >
      <MenuLabel text="分组方式" />
      <AppMenuItem checked={props.groupBy() === 'workspace'} onSelect={() => props.onGroupByChange('workspace')}>
        <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>按工作区</Text>
      </AppMenuItem>
      <AppMenuItem checked={props.groupBy() === 'flat'} onSelect={() => props.onGroupByChange('flat')}>
        <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>单列表</Text>
      </AppMenuItem>
      <MenuLabel text="筛选会话" />
      <AppMenuItem checked={props.archivedFilter() === 'hide'} onSelect={() => props.onArchivedFilterChange('hide')}>
        <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>隐藏已归档</Text>
      </AppMenuItem>
      <AppMenuItem checked={props.archivedFilter() === 'show'} onSelect={() => props.onArchivedFilterChange('show')}>
        <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>全部对话（显示已归档）</Text>
      </AppMenuItem>
      <AppMenuItem checked={props.archivedFilter() === 'only'} onSelect={() => props.onArchivedFilterChange('only')}>
        <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>仅显示已归档</Text>
      </AppMenuItem>
    </AppMenu>
  )
}

/* 菜单组标题：更弱的一级（11px / 常规字重），与 13px 的选项一眼分得开。 */
function MenuLabel(props: { readonly text: string }) {
  return (
    <View style={{ paddingVertical: 4, paddingHorizontal: 8 }}>
      <Text style={{ fontSize: 11, lineHeight: 16, fontWeight: '400', color: color('muted-foreground') }}>
        {props.text}
      </Text>
    </View>
  )
}

/*
 * 工作区组头：这一列里的另一行 —— 行高/缩进/圆角/间距与会话行同一批令牌。
 * 文件夹字形 + 名字（吃省略号），目录缺失时补一枚警告字形。
 */
function WorkspaceHeader(props: {
  readonly workspace: SidebarWorkspace
  readonly open: boolean
  readonly onToggle: () => void
  readonly onPress: () => void
  readonly onCreate: () => void
  readonly onRemove?: () => void
}) {
  const label = props.workspace.exists === false ? `${props.workspace.name}（目录缺失）` : props.workspace.name
  const hovering = signal(false)
  return (
    <View
      testID={`workspace-${props.workspace.id}`}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
      style={{
        height: ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 0,
        paddingRight: ROW_TRAIL,
        gap: 0,
        borderRadius: points('radius-lg'),
      }}
    >
      <View
        role="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: props.open }}
        onPress={() => {
          props.onToggle()
          props.onPress()
        }}
        style={{
          flex: 1,
          minWidth: 0,
          height: ROW_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          gap: ROW_GAP,
          paddingLeft: ROW_LEAD,
        }}
      >
        <Icon name={props.open ? 'FolderOpen' : 'FolderClosed'} color={color('cp-ink-muted')} />
        <Text
          style={{
            flexShrink: 1,
            fontSize: 13,
            lineHeight: 17.6,
            numberOfLines: 1,
            color: props.workspace.exists === false ? color('cp-ink-subtle') : color('cp-ink'),
          }}
        >
          {label}
        </Text>
        <If when={props.workspace.exists === false}>
          <Icon name="CircleAlert" color={color('cp-ink-subtle')} />
        </If>
      </View>

      {/* 组头按住/悬停才现的两枚动作：与 DOM 版读同一个 20 见方动作格，静息 opacity 0 仍占位。 */}
      <View
        role="button"
        testID={`workspace-create-${props.workspace.id}`}
        accessibilityLabel={`在${label}中新建对话`}
        onPress={props.onCreate}
        hoverStyle={{ backgroundColor: color('cp-hover') }}
        style={{
          width: ROW_ACTION,
          height: ROW_ACTION,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: points('radius-md'),
          opacity: hovering() ? 1 : 0,
          pointerEvents: hovering() ? 'auto' : 'none',
        }}
      >
        <Icon name="SquarePen" color={color('cp-ink-muted')} size={14} />
      </View>

      <If when={props.onRemove !== undefined}>
        <AppMenu
          testID={`workspace-menu-${props.workspace.id}`}
          placement="bottom"
          align="end"
          offset={6}
          popupStyle={{ minWidth: 184 }}
          trigger={
            <View
              role="button"
              testID={`workspace-more-${props.workspace.id}`}
              accessibilityLabel={`项目操作：${props.workspace.name}`}
              hoverStyle={{ backgroundColor: color('cp-hover') }}
              style={{
                width: ROW_ACTION,
                height: ROW_ACTION,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: points('radius-md'),
                opacity: hovering() ? 1 : 0,
                pointerEvents: hovering() ? 'auto' : 'none',
              }}
            >
              <Icon name="MoreHorizontal" color={color('cp-ink-muted')} size={14} />
            </View>
          }
        >
          <AppMenuItem testID={`workspace-remove-${props.workspace.id}`} onSelect={() => props.onRemove?.()}>
            <Icon name="Trash2" color={color('destructive')} size={14} />
            <Text style={{ fontSize: 13, lineHeight: 18, color: color('destructive') }}>删除项目</Text>
          </AppMenuItem>
        </AppMenu>
      </If>
    </View>
  )
}

/*
 * 会话行：32 高、前导 32（状态点绝对定位进前导那一格）、行尾 8；
 * 时间与两枚动作叠在同一格（静息说时间、指针进来换成置顶/归档），与 assistant-threads.css 同一套编排。
 */
function ThreadItem(props: {
  readonly thread: SidebarThread
  readonly active: boolean
  readonly onPress: () => void
  readonly onPin: (pinned: boolean) => void
  readonly onArchive: () => void
  readonly onMenu: (x: number, y: number) => void
}) {
  const hovering = signal(false)
  const pending = (): PendingKind | null => pendingOf(props.thread.pendingInteraction)
  return (
    <View
      testID={`thread-${props.thread.id}`}
      role="button"
      onPress={props.onPress}
      onContextMenu={(event) => props.onMenu(event.pagePosition.x, event.pagePosition.y)}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
      style={{
        position: 'relative',
        height: ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: THREAD_LEAD,
        paddingRight: ROW_TRAIL,
        borderRadius: points('radius-lg'),
        backgroundColor: props.active ? color('sidebar-accent') : 'transparent',
      }}
    >
      <ThreadLeadMark thread={props.thread} />
      <Text
        style={{
          flexShrink: 1,
          fontSize: 13,
          lineHeight: 17.6,
          numberOfLines: 1,
          color: color('cp-ink'),
        }}
      >
        {props.thread.title}
      </Text>
      <View style={{ flex: 1 }} />
      <View style={{ width: ROW_ACTION * 2 + 8, height: ROW_ACTION, justifyContent: 'center' }}>
        <If when={hovering()}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <RowAction
              icon={props.thread.pinned === true ? 'PinOff' : 'Pin'}
              label={props.thread.pinned === true ? '取消固定' : '固定'}
              onPress={() => props.onPin(props.thread.pinned !== true)}
            />
            <RowAction icon="Archive" label="归档" onPress={props.onArchive} />
          </View>
        </If>
        <If when={!hovering()}>
          <If when={pending()}>
            {(current) => (
              <Text
                style={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  bottom: 0,
                  fontSize: 12,
                  lineHeight: ROW_ACTION,
                  color: color('warning'),
                }}
              >
                {PENDING_COMPACT[current()]}
              </Text>
            )}
          </If>
          <If when={pending() === null && (props.thread.elapsed ?? '') !== ''}>
            <Text
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                bottom: 0,
                fontSize: 12,
                lineHeight: ROW_ACTION,
                color: color('cp-ink-subtle'),
              }}
            >
              {props.thread.elapsed ?? ''}
            </Text>
          </If>
        </If>
      </View>
    </View>
  )
}

/* 行首状态记号：待答 > 运行中 > 跑完未看 > 定时任务来历（与原版 leadMarkOf 同一条优先级）。 */
function ThreadLeadMark(props: { readonly thread: SidebarThread }) {
  const pending = (): PendingKind | null => pendingOf(props.thread.pendingInteraction)
  const running = (): boolean =>
    pending() === null && (props.thread.state === 'running' || props.thread.state === 'awaiting')
  const done = (): boolean => pending() === null && !running() && props.thread.doneUnread === true
  const automation = (): boolean => pending() === null && !running() && !done() && props.thread.origin === 'automation'

  return (
    <>
      <If when={pending()}>
        {(current) => (
          <View
            accessibilityLabel={PENDING_LABEL[current()]}
            style={{ position: 'absolute', left: 11, top: 11, width: 10, height: 10 }}
          >
            <StateDot state="warning" testID="thread-status-pending" />
          </View>
        )}
      </If>
      <If when={running()}>
        <View accessibilityLabel="进行中" style={{ position: 'absolute', left: 9, top: 9, width: 14, height: 14 }}>
          <StateDot state="ongoing" testID="thread-status-running" />
        </View>
      </If>
      <If when={done()}>
        <View
          accessibilityLabel="已完成，尚未查看"
          style={{ position: 'absolute', left: 11, top: 11, width: 10, height: 10 }}
        >
          <StateDot state="done" testID="thread-status-done" />
        </View>
      </If>
      <If when={automation()}>
        <View accessibilityLabel="定时任务" style={{ position: 'absolute', left: 8, top: 8, width: 16, height: 16 }}>
          <Icon name="AlarmClock" color={color('cp-ink-subtle')} />
        </View>
      </If>
    </>
  )
}

function RowAction(props: { readonly icon: IconName; readonly label: string; readonly onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('cp-hover') }}
      style={{
        width: ROW_ACTION,
        height: ROW_ACTION,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: points('radius-md'),
      }}
    >
      <Icon name={props.icon} color={color('cp-ink-muted')} />
    </View>
  )
}

function ThreadContextMenu(props: {
  readonly menu: ThreadMenu
  readonly onClose: () => void
  readonly onRename: () => void
  readonly onSetPinned: (pinned: boolean) => void
  readonly onArchive: () => void
  readonly onDelete: () => void
}) {
  return (
    <Overlay
      anchor={{ x: props.menu.x, y: props.menu.y }}
      placement="bottom"
      align="start"
      offset={2}
      onPressOutside={() => props.onClose()}
      onCancel={() => props.onClose()}
      style={{
        width: 184,
        padding: 4,
        borderWidth: 1,
        borderColor: color('menu-border'),
        borderRadius: 8,
        backgroundColor: color('menu'),
      }}
    >
      <MenuRow label="重命名" testID="thread-menu-rename" onPress={() => props.onRename()} />
      <MenuRow
        label={props.menu.pinned ? '取消置顶' : '置顶'}
        testID="thread-menu-pin"
        onPress={() => props.onSetPinned(!props.menu.pinned)}
      />
      <MenuRow label="归档" testID="thread-menu-archive" onPress={() => props.onArchive()} />
      <View style={{ height: 0.5, marginVertical: 4, backgroundColor: color('menu-border') }} />
      <MenuRow label="删除" testID="thread-menu-delete" destructive onPress={() => props.onDelete()} />
    </Overlay>
  )
}

function MenuRow(props: {
  readonly label: string
  readonly testID: string
  readonly destructive?: boolean
  readonly onPress: () => void
}) {
  return (
    <View
      testID={props.testID}
      role="menuitem"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: props.destructive === true ? color('destructive-soft') : color('menu-hover') }}
      style={{ minHeight: 28, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 6 }}
    >
      <Text
        style={{
          fontSize: 13,
          lineHeight: 18,
          color: props.destructive === true ? color('destructive') : color('foreground'),
        }}
      >
        {props.label}
      </Text>
    </View>
  )
}
