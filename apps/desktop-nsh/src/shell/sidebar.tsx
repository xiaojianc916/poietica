import { Text, View } from 'nsh'
import { color, points } from '../theme'
import { Icon, type IconName } from '../ui/icon'
import { ScrollArea } from '../ui/scroll-area'
import type { AppData, ThreadRow, WorkspaceRow } from './data'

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
  { id: 'new', label: '新建对话', icon: 'SquarePen', active: true },
  { id: 'review', label: '代码审查', icon: 'GitPullRequest' },
  { id: 'automations', label: '自动化', icon: 'AlarmClock' },
]

export function Sidebar(props: { data: AppData }) {
  const groups = () =>
    props.data.workspaces().map((workspace) => ({
      workspace,
      threads: props.data.threads().filter((thread) => thread.workspaceId === workspace.id && !thread.archived),
    }))

  return (
    <View testID="sidebar-content" style={{ flex: 1, minHeight: 0 }}>
      <View style={{ paddingHorizontal: 8, paddingTop: 8, gap: 2 }}>
        <Each of={NAV_ROWS} key={(row) => row.id}>
          {(row) => <NavItem row={row()} />}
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
        <Icon name="Plus" color={color('muted-foreground')} size={14} />
      </View>

      <ScrollArea style={{ flex: 1, minHeight: 0 }} showBar={false}>
        <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
          <Each of={groups()} key={(group) => group.workspace.id}>
            {(group) => (
              <View style={{ gap: 1 }}>
                <WorkspaceItem workspace={group().workspace} />
                <Each of={group().threads} key={(thread) => thread.id}>
                  {(thread) => <ThreadItem thread={thread()} />}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </ScrollArea>

      <View
        style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 4, paddingHorizontal: 16, paddingBottom: 12 }}
      >
        <FooterButton icon="CircleQuestionMark" label="帮助" />
        <FooterButton icon="Settings" label="设置" />
      </View>
    </View>
  )
}

function NavItem(props: { row: NavRow }) {
  return (
    <View
      testID={`nav-${props.row.id}`}
      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
      style={{
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 8,
        borderRadius: points('radius-lg'),
        backgroundColor: props.row.active ? color('sidebar-accent') : 'transparent',
      }}
    >
      <Icon name={props.row.icon} color={color('muted-foreground')} />
      <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: color('muted-foreground') }}>
        {props.row.label}
      </Text>
    </View>
  )
}

function WorkspaceItem(props: { workspace: WorkspaceRow }) {
  return (
    <View
      testID={`workspace-${props.workspace.id}`}
      hoverStyle={{ backgroundColor: color('sidebar-accent') }}
      style={{
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 8,
        borderRadius: points('radius-lg'),
      }}
    >
      <Icon name="FolderClosed" color={color('muted-foreground')} />
      <Text
        style={{
          flex: 1,
          fontSize: 12,
          lineHeight: 16,
          numberOfLines: 1,
          fontWeight: '500',
          color: color('foreground'),
        }}
      >
        {props.workspace.name}
      </Text>
      <Icon name="ChevronRight" color={color('muted-foreground')} size={14} />
    </View>
  )
}

function ThreadItem(props: { thread: ThreadRow }) {
  return (
    <View
      testID={`thread-${props.thread.id}`}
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
      }}
    >
      <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, numberOfLines: 1, color: color('muted-foreground') }}>
        {props.thread.title}
      </Text>
    </View>
  )
}

function FooterButton(props: { icon: IconName; label: string }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      hoverStyle={{ backgroundColor: color('control-hover') }}
      style={{ width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={props.icon} color={color('muted-foreground')} />
    </View>
  )
}
