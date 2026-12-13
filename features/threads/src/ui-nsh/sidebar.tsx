import { color, Icon, type IconName, points, ScrollArea } from '@poietica/design-system/nsh'
import { Text, View } from 'nsh'

/*
 * 侧栏：导航行、项目头、工作区/线程列表、底部帮助/设置。
 * 行几何照旧：32 高、8 内缩、16 图标、10 圆角、悬停 sidebar-accent。
 */

interface NavRow {
  readonly id: string
  readonly label: string
  readonly icon: IconName
  readonly active?: boolean
}

const NAV_ROWS: readonly NavRow[] = [
  { id: 'new', label: '新建对话', icon: 'SquarePen' },
  { id: 'review', label: '代码审查', icon: 'GitPullRequest' },
  { id: 'automations', label: '自动化', icon: 'AlarmClock' },
  { id: 'models', label: '模型', icon: 'Cpu' },
]

export interface SidebarThread {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly archived: boolean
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
  readonly onHelp?: () => void
  readonly onNavigate?: (surface: 'review' | 'automations' | 'models' | 'settings') => void
}

export function Sidebar(props: SidebarProps) {
  const groups = () =>
    props.workspaces.map((workspace) => ({
      workspace,
      threads: props.threads.filter((thread) => thread.workspaceId === workspace.id && !thread.archived),
    }))
  const activeId = () => props.activeThreadId

  return (
    <View testID="sidebar-content" style={{ flex: 1, minHeight: 0 }}>
      <View style={{ paddingHorizontal: 8, paddingTop: 8, gap: 2 }}>
        <Each of={NAV_ROWS} key={(row) => row.id}>
          {(row) => (
            <NavItem
              row={row()}
              active={
                row().id === 'new'
                  ? activeId() === null && (props.surface ?? 'home') === 'home'
                  : row().id === props.surface
              }
              onPress={() => {
                const id = row().id
                if (id === 'new') props.onNewThread()
                else if (id === 'review' || id === 'automations' || id === 'models') props.onNavigate?.(id)
              }}
            />
          )}
        </Each>
      </View>

      <View
        style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4 }}
      >
        <Text style={{ flex: 1, fontSize: 12, fontWeight: '500', color: color('foreground') }}>项目</Text>
        <Icon name="Search" color={color('muted-foreground')} size={14} />
        <View style={{ width: 6 }} />
        <Icon name="ListFilter" color={color('muted-foreground')} size={14} />
        <View style={{ width: 6 }} />
        <View
          role="button"
          accessibilityLabel="添加项目"
          onPress={() => props.onAddWorkspace?.()}
          hoverStyle={{ backgroundColor: color('control-hover') }}
          style={{ width: 20, height: 20, borderRadius: 5, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="Plus" color={color('muted-foreground')} size={14} />
        </View>
      </View>

      <ScrollArea style={{ flex: 1, minHeight: 0 }} showBar={false}>
        <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
          <Each of={groups()} key={(group) => group.workspace.id}>
            {(group) => (
              <View style={{ gap: 1 }}>
                <WorkspaceItem
                  workspace={group().workspace}
                  active={(props.activeWorkspaceId ?? null) === group().workspace.id}
                  onPress={() => props.onSelectWorkspace?.(group().workspace.id)}
                />
                <Each of={group().threads} key={(thread) => thread.id}>
                  {(thread) => (
                    <ThreadItem
                      thread={thread()}
                      active={activeId() === thread().id}
                      onPress={() => props.onOpenThread(thread().id)}
                    />
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </ScrollArea>

      <View
        style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 4, paddingHorizontal: 16, paddingBottom: 12 }}
      >
        <FooterButton icon="CircleQuestionMark" label="帮助" onPress={() => props.onHelp?.()} />
        <FooterButton icon="Settings" label="设置" onPress={() => props.onNavigate?.('settings')} />
      </View>
    </View>
  )
}

function NavItem(props: { row: NavRow; active: boolean; onPress: () => void }) {
  return (
    <View
      testID={`nav-${props.row.id}`}
      role="button"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
      style={{
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 8,
        borderRadius: points('radius-lg'),
        backgroundColor: props.active ? color('sidebar-accent') : 'transparent',
      }}
    >
      <Icon name={props.row.icon} color={color('muted-foreground')} />
      <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: color('muted-foreground') }}>
        {props.row.label}
      </Text>
    </View>
  )
}

function WorkspaceItem(props: { workspace: SidebarWorkspace; active?: boolean; onPress?: () => void }) {
  return (
    <View
      testID={`workspace-${props.workspace.id}`}
      role="button"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
      style={{
        backgroundColor: props.active === true ? color('sidebar-accent') : 'transparent',
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 8,
        borderRadius: points('radius-lg'),
      }}
    >
      <Icon
        name={props.workspace.exists === false ? 'AlertTriangle' : 'FolderClosed'}
        color={color('muted-foreground')}
      />
      <Text
        style={{
          flex: 1,
          fontSize: 12,
          lineHeight: 16,
          numberOfLines: 1,
          fontWeight: '500',
          color: props.workspace.exists === false ? color('muted-foreground') : color('foreground'),
        }}
      >
        {props.workspace.exists === false ? `${props.workspace.name}（目录缺失）` : props.workspace.name}
      </Text>
      <Icon name="ChevronRight" color={color('muted-foreground')} size={14} />
    </View>
  )
}

function ThreadItem(props: { thread: SidebarThread; active: boolean; onPress: () => void }) {
  return (
    <View
      testID={`thread-${props.thread.id}`}
      role="button"
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
      style={{
        height: 30,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginLeft: 22,
        paddingLeft: 8,
        paddingRight: 8,
        borderRadius: points('radius-md'),
        backgroundColor: props.active ? color('sidebar-accent') : 'transparent',
      }}
    >
      <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('muted-foreground') }}>
        {props.thread.title}
      </Text>
    </View>
  )
}

function FooterButton(props: { icon: IconName; label: string; onPress?: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('control-hover') }}
      style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={props.icon} color={color('muted-foreground')} />
    </View>
  )
}
