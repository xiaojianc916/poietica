import {
  AppDialog,
  Button,
  color,
  Icon,
  type IconName,
  points,
  ScrollArea,
  TextField,
} from '@poietica/design-system/nsh'
import { Overlay, signal, Text, View } from 'nsh'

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
]

export interface SidebarThread {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly archived: boolean
  readonly pinned?: boolean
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
  readonly onRename?: (threadId: string, title: string) => void
  readonly onSetPinned?: (threadId: string, pinned: boolean) => void
  readonly onArchive?: (threadId: string) => void
  readonly onDelete?: (threadId: string) => void
  readonly onHelp?: () => void
  readonly onNavigate?: (
    surface: 'review' | 'automations' | 'files' | 'usage' | 'browser' | 'models' | 'settings',
  ) => void
}

interface ThreadMenu {
  readonly threadId: string
  readonly title: string
  readonly pinned: boolean
  readonly x: number
  readonly y: number
}

interface RenameTarget {
  readonly threadId: string
  readonly title: string
}

export function Sidebar(props: SidebarProps) {
  const menu = signal<ThreadMenu | null>(null)
  const rename = signal<RenameTarget | null>(null)
  const renameText = signal('')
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
                else if (
                  id === 'review' ||
                  id === 'automations' ||
                  id === 'files' ||
                  id === 'usage' ||
                  id === 'browser' ||
                  id === 'models'
                )
                  props.onNavigate?.(id)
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

      <View
        style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 4, paddingHorizontal: 16, paddingBottom: 12 }}
      >
        <FooterButton icon="CircleQuestionMark" label="帮助" onPress={() => props.onHelp?.()} />
        <FooterButton icon="Settings" label="设置" onPress={() => props.onNavigate?.('settings')} />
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

function ThreadItem(props: {
  thread: SidebarThread
  active: boolean
  onPress: () => void
  onMenu: (x: number, y: number) => void
}) {
  return (
    <View
      testID={`thread-${props.thread.id}`}
      role="button"
      onPress={props.onPress}
      onContextMenu={(event) => props.onMenu(event.pagePosition.x, event.pagePosition.y)}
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

function ThreadContextMenu(props: {
  menu: ThreadMenu
  onClose: () => void
  onRename: () => void
  onSetPinned: (pinned: boolean) => void
  onArchive: () => void
  onDelete: () => void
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
        width: 168,
        padding: 4,
        borderWidth: 1,
        borderColor: color('menu-border'),
        borderRadius: 8,
        backgroundColor: color('menu'),
      }}
    >
      <MenuRow label="重命名" onPress={() => props.onRename()} />
      <MenuRow label={props.menu.pinned ? '取消置顶' : '置顶'} onPress={() => props.onSetPinned(!props.menu.pinned)} />
      <MenuRow label="归档" onPress={() => props.onArchive()} />
      <View style={{ height: 0.5, marginVertical: 4, backgroundColor: color('menu-border') }} />
      <MenuRow label="删除" destructive onPress={() => props.onDelete()} />
    </Overlay>
  )
}

function MenuRow(props: { label: string; destructive?: boolean; onPress: () => void }) {
  return (
    <View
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
