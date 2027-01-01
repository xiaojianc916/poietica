import { relativeTime } from '@poietica/foundation'
import { Icon, type IconName, liveNow, SIDEBAR_ROW, StateDot, TextField } from '@poietica/ui/controls'
import {
  type ContextMenuEvent,
  computed,
  effect,
  type LayoutAnimationAnimation,
  List,
  reduceMotion,
  type ScrollEvent,
  signal,
  Text,
  token,
  View,
  type ViewRef,
} from 'nsh'
import { Menu, type MenuItem } from 'nsh/desktop'
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from 'nsh-ui'
import { HelpMenu, type UpdatePhase } from './help-menu'

interface NavRow {
  readonly id: string
  readonly label: string
  readonly icon: IconName
}

const NAV_ROWS: readonly NavRow[] = [
  { id: 'new', label: '新建对话', icon: 'SquarePen' },
  { id: 'plugins', label: '插件', icon: 'Orbit' },
  { id: 'automations', label: '自动化', icon: 'AlarmClock' },
]

const { inset: ROW_INSET, lead: ROW_LEAD, gap: ROW_GAP, icon: ROW_ICON, height: ROW_HEIGHT } = SIDEBAR_ROW
const SCROLLBAR_HIT = 16
const SCROLLBAR_INSET = 3
const MIN_THUMB = 32
const ROW_TRAIL = 8

const SECTION_GAP = 2
const THREAD_LEAD = ROW_LEAD + ROW_ICON + ROW_GAP
const HEADER_BUTTON = 28
const HEADER_BUTTON_GAP = ROW_GAP / 2
const ROW_ACTION = 20
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
const SEARCH_TITLE_MAX = 160
const SEARCH_ACTIONS_MAX = HEADER_BUTTON * 2 + HEADER_BUTTON_GAP
const SEARCH_LAYOUT: LayoutAnimationAnimation = {
  type: 'bezier',
  duration: 180,
  bezier: [0.2, 0, 0, 1],
}
const EASE_STANDARD = 'cubic-bezier(0.2, 0, 0, 1)'

export interface SidebarThread {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly archived: boolean
  readonly pinned?: boolean
  readonly updatedAt?: number
  readonly state?: string
  readonly pendingInteraction?: string | null
  readonly origin?: string
  readonly doneUnread?: boolean
}

export interface SidebarWorkspace {
  readonly id: string
  readonly name: string
  readonly exists?: boolean
  readonly mode?: 'local' | 'isolated'
}

type SidebarRow =
  | { readonly kind: 'workspace'; readonly key: string; readonly workspace: SidebarWorkspace; readonly open: boolean }
  | { readonly kind: 'thread'; readonly key: string; readonly thread: SidebarThread }

export interface SidebarProps {
  readonly workspaces: readonly SidebarWorkspace[]
  readonly threads: readonly SidebarThread[]
  readonly activeThreadId: string | null
  readonly activeWorkspaceId?: string | null
  readonly surface?: string
  readonly onOpenThread: (threadId: string) => void
  readonly onNewThread: () => void
  readonly onSelectWorkspace?: (workspaceId: string) => void
  readonly onAddWorkspace?: () => void
  readonly onCreateThreadIn?: (workspaceId: string) => void
  readonly onRemoveWorkspace?: (workspaceId: string) => void
  readonly onIsolateWorkspace?: (workspaceId: string) => void
  readonly onDeliverWorkspace?: (workspaceId: string) => void
  readonly onDiscardWorkspace?: (workspaceId: string) => void
  readonly onRename?: (threadId: string, title: string) => void
  readonly onSetPinned?: (threadId: string, pinned: boolean) => void
  readonly onArchive?: (threadId: string) => void
  readonly onDelete?: (threadId: string) => void
  readonly docsUrl?: string
  readonly repositoryUrl?: string
  readonly updatePhase?: () => UpdatePhase
  readonly onCheckUpdate?: () => void
  readonly onOpenDevtools?: () => void
  readonly onOpenUrl?: (url: string) => void
  readonly onNavigate?: (
    surface: 'plugins' | 'automations' | 'files' | 'usage' | 'browser' | 'models' | 'settings',
  ) => void
  readonly automationCount?: () => number
}

type GroupBy = 'workspace' | 'flat'
type ArchivedFilter = 'hide' | 'show' | 'only'

interface SidebarThreadGroup {
  readonly id: string
  readonly workspace: SidebarWorkspace | null
  readonly threads: readonly SidebarThread[]
}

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

function matchesFilter(thread: SidebarThread, filter: ArchivedFilter, needle: string): boolean {
  if (filter === 'hide' && thread.archived) return false
  if (filter === 'only' && !thread.archived) return false
  return needle === '' || thread.title.toLowerCase().includes(needle)
}

function visibleThreadsOf(
  threads: readonly SidebarThread[],
  filter: ArchivedFilter,
  needle: string,
): readonly SidebarThread[] {
  const out: SidebarThread[] = []
  for (const thread of threads) {
    if (matchesFilter(thread, filter, needle)) out.push(thread)
  }
  return out
}

function threadStatsOf(threads: readonly SidebarThread[]): {
  readonly counts: ReadonlyMap<string, number>
  readonly latest: ReadonlyMap<string, number>
} {
  const counts = new Map<string, number>()
  const latest = new Map<string, number>()
  for (const thread of threads) {
    counts.set(thread.workspaceId, (counts.get(thread.workspaceId) ?? 0) + 1)
    const at = thread.updatedAt ?? 0
    const held = latest.get(thread.workspaceId)
    if (held === undefined || at > held) latest.set(thread.workspaceId, at)
  }
  return { counts, latest }
}

function threadsByWorkspace(threads: readonly SidebarThread[]): ReadonlyMap<string, readonly SidebarThread[]> {
  const grouped = new Map<string, SidebarThread[]>()
  for (const thread of threads) {
    const held = grouped.get(thread.workspaceId)
    if (held === undefined) grouped.set(thread.workspaceId, [thread])
    else held.push(thread)
  }
  return grouped
}

function orderedWorkspaces(
  workspaces: readonly SidebarWorkspace[],
  stats: { readonly counts: ReadonlyMap<string, number>; readonly latest: ReadonlyMap<string, number> },
): readonly SidebarWorkspace[] {
  const filled: SidebarWorkspace[] = []
  const empty: SidebarWorkspace[] = []
  for (const workspace of workspaces) {
    if ((stats.counts.get(workspace.id) ?? 0) > 0) filled.push(workspace)
    else empty.push(workspace)
  }
  filled.sort((left, right) => (stats.latest.get(right.id) ?? 0) - (stats.latest.get(left.id) ?? 0))
  return [...filled, ...empty]
}

interface RenameTarget {
  readonly threadId: string
  readonly title: string
}

export function Sidebar(props: SidebarProps) {
  const rename = signal<RenameTarget | null>(null)
  const renameText = signal('')
  const searching = signal(false)
  const query = signal('')
  const collapsed = signal<ReadonlySet<string>>(new Set())
  const groupBy = signal<GroupBy>('workspace')
  const archivedFilter = signal<ArchivedFilter>('hide')
  const activeId = () => props.activeThreadId
  const hovered = signal<string | null>(null)
  const now = liveNow()
  const groups = computed((): readonly SidebarThreadGroup[] => {
    const needle = query().trim().toLowerCase()
    const visible = visibleThreadsOf(props.threads, archivedFilter(), needle)
    if (groupBy() === 'flat') {
      if (visible.length === 0) return []
      return [
        {
          id: FLAT_GROUP_ID,
          workspace: null,
          threads: [...visible].sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0)),
        },
      ]
    }
    const byWorkspace = threadsByWorkspace(visible)
    return orderedWorkspaces(props.workspaces, threadStatsOf(props.threads))
      .map((workspace) => ({
        id: workspace.id,
        workspace,
        threads: byWorkspace.get(workspace.id) ?? [],
      }))
      .filter((group) => group.threads.length > 0 || needle === '')
  })

  const rows = computed((): readonly SidebarRow[] => {
    const out: SidebarRow[] = []
    const collapsedIds = collapsed()
    for (const group of groups()) {
      const open = !collapsedIds.has(group.id)
      if (group.workspace !== null) {
        out.push({
          kind: 'workspace',
          key: `workspace:${group.id}`,
          workspace: group.workspace,
          open,
        })
      }
      if (group.workspace === null || open) {
        for (const thread of group.threads) out.push({ kind: 'thread', key: thread.id, thread })
      }
    }
    return out
  })

  const toggleGroup = (workspaceId: string): void => {
    const held = new Set(collapsed())
    if (held.has(workspaceId)) held.delete(workspaceId)
    else held.add(workspaceId)
    collapsed.set(held)
  }

  let listBox: { readonly width: number; readonly height: number } = { width: 0, height: 0 }
  let scrollState: { readonly offset: number; readonly view: number; readonly content: number } | null = null
  let barPointer: { readonly x: number; readonly y: number; readonly pressed: boolean } | null = null
  const bubbleVisible = signal(false)
  const bubbleLabel = signal('')
  const bubbleY = signal(0)
  const groupLabelAt = (contentY: number): string => {
    const list = rows()
    if (list.length === 0) return ''
    const index = Math.max(0, Math.min(list.length - 1, Math.floor(contentY / (ROW_HEIGHT + SECTION_GAP))))
    for (let at = index; at >= 0; at -= 1) {
      const row = list[at]
      if (row !== undefined && row.kind === 'workspace') return row.workspace.name
    }
    return ''
  }
  const syncBubble = (): void => {
    const pointer = barPointer
    const box = listBox
    const metrics = scrollState
    if (pointer === null || metrics === null || box.height <= 0 || box.width <= 0) {
      bubbleVisible.set(false)
      return
    }
    const range = metrics.content - metrics.view
    const inLane =
      pointer.pressed && pointer.x >= box.width - SCROLLBAR_HIT && pointer.y >= 0 && pointer.y <= box.height
    if (!inLane || range <= 1 || groupBy() !== 'workspace') {
      bubbleVisible.set(false)
      return
    }
    const rail = Math.max(1, box.height - SCROLLBAR_INSET * 2)
    const thumb = Math.min(rail, Math.max(MIN_THUMB, (rail * metrics.view) / Math.max(1, metrics.content)))
    const ratio = Math.max(0, Math.min(1, metrics.offset / range))
    const centre = SCROLLBAR_INSET + (rail - thumb) * ratio + thumb / 2
    const label = groupLabelAt(((centre - SCROLLBAR_INSET) / rail) * metrics.content)
    if (label === '') {
      bubbleVisible.set(false)
      return
    }
    bubbleLabel.set(label)
    bubbleY.set(Math.max(20, Math.min(box.height - 20, centre)))
    bubbleVisible.set(true)
  }
  const trackScroll = (event: ScrollEvent): void => {
    scrollState = { offset: event.offset.y, view: event.size.height, content: event.contentSize.height }
    syncBubble()
  }
  const trackBarPointer = (x: number, y: number, pressed: boolean): void => {
    barPointer = { x, y, pressed }
    syncBubble()
  }

  return (
    <View testID="sidebar-content" style={{ flex: 1, minHeight: 0 }}>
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
                else if (id === 'plugins' || id === 'automations') props.onNavigate?.(id)
              }}
            />
          )}
        </Each>
      </View>

      <SidebarHeader
        searching={searching}
        query={query}
        onSearchingChange={(open) => searching.set(open)}
        onQueryChange={(value) => query.set(value)}
        groupBy={groupBy}
        archivedFilter={archivedFilter}
        onGroupByChange={(value) => groupBy.set(value)}
        onArchivedFilterChange={(value) => archivedFilter.set(value)}
        onAddWorkspace={props.onAddWorkspace}
      />

      <View
        testID="sidebar-list-area"
        style={{ flex: 1, minHeight: 0, position: 'relative' }}
        onLayout={(event) => {
          listBox = { width: event.bounds.size.width, height: event.bounds.size.height }
          syncBubble()
        }}
        onMouseMove={(event) => {
          trackBarPointer(event.position.x, event.position.y, event.pressedButton === 'left')
        }}
        onMouseLeave={() => {
          barPointer = null
          bubbleVisible.set(false)
        }}
        onMouseUp={() => {
          if (barPointer !== null) barPointer = { ...barPointer, pressed: false }
          bubbleVisible.set(false)
        }}
      >
        <List
          each={rows()}
          keyExtractor={(row) => row.key}
          estimatedItemSize={ROW_HEIGHT}
          onScroll={trackScroll}
          contentStyle={{ paddingHorizontal: ROW_INSET, paddingBottom: 8, gap: SECTION_GAP }}
          style={{ flex: 1, minHeight: 0 }}
        >
          {(row) => (
            <SidebarCell
              row={row}
              activeId={activeId}
              now={now}
              hovered={() => hovered()}
              onHover={(key) => hovered.set(key)}
              onToggleGroup={toggleGroup}
              onOpenThread={(id) => props.onOpenThread(id)}
              onSelectWorkspace={props.onSelectWorkspace}
              onCreateThreadIn={props.onCreateThreadIn}
              onRemoveWorkspace={props.onRemoveWorkspace}
              onIsolateWorkspace={props.onIsolateWorkspace}
              onDeliverWorkspace={props.onDeliverWorkspace}
              onDiscardWorkspace={props.onDiscardWorkspace}
              onSetPinned={props.onSetPinned}
              onArchive={props.onArchive}
              onDelete={props.onDelete}
              onRenameRequest={(threadId, title) => {
                renameText.set(title)
                rename.set({ threadId, title })
              }}
            />
          )}
        </List>
        <SidebarScrollBubble visible={bubbleVisible} label={bubbleLabel} y={bubbleY} />
      </View>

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
          <Dialog
            open
            accessibilityLabel="重命名对话"
            onOpenChange={(event) => event.open === false && rename.set(null)}
          >
            <DialogContent testID="thread-rename-dialog" closeButton>
              <DialogHeader>
                <DialogTitle>重命名对话</DialogTitle>
              </DialogHeader>
              <View style={{ gap: 12 }}>
                <TextField
                  testID="thread-rename"
                  value={renameText()}
                  autoFocus
                  onChange={({ value }) => renameText.set(value)}
                  onSubmit={() => {
                    const title = renameText().trim()
                    if (title === '') return
                    props.onRename?.(target().threadId, title)
                    rename.set(null)
                  }}
                />
                <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
                  <Button variant="ghost" size="sm" testID="thread-rename-cancel" onPress={() => rename.set(null)}>
                    取消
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
                    保存
                  </Button>
                </View>
              </View>
            </DialogContent>
          </Dialog>
        )}
      </If>
    </View>
  )
}

function SidebarScrollBubble(props: {
  readonly visible: () => boolean
  readonly label: () => string
  readonly y: () => number
}) {
  return (
    <View
      testID="sidebar-scroll-bubble"
      accessibilityElementsHidden
      style={{
        position: 'absolute',
        right: SCROLLBAR_INSET + 4 + 5,
        top: 0,
        transform: [{ translateY: props.y() }],
        opacity: props.visible() ? 1 : 0,
        pointerEvents: 'none',
        zIndex: 4,
        transitionProperty: 'opacity',
        transitionDuration: reduceMotion() ? 0 : 140,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    >
      <View
        style={{
          translate: '0 -50%',
          paddingVertical: 9,
          paddingHorizontal: 14,
          maxWidth: 168,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: token('tooltip-surface'),
        }}
      >
        <Text
          style={{
            fontSize: 15,
            lineHeight: 20,
            fontWeight: '600',
            numberOfLines: 1,
            color: token('tooltip-ink'),
          }}
        >
          {props.label()}
        </Text>
      </View>
    </View>
  )
}

function SidebarCell(props: {
  readonly row: () => SidebarRow
  readonly activeId: () => string | null
  readonly now: () => number
  readonly hovered: () => string | null
  readonly onHover: (key: string | null) => void
  readonly onToggleGroup: (workspaceId: string) => void
  readonly onOpenThread: (threadId: string) => void
  readonly onSelectWorkspace?: (workspaceId: string) => void
  readonly onCreateThreadIn?: (workspaceId: string) => void
  readonly onRemoveWorkspace?: (workspaceId: string) => void
  readonly onIsolateWorkspace?: (workspaceId: string) => void
  readonly onDeliverWorkspace?: (workspaceId: string) => void
  readonly onDiscardWorkspace?: (workspaceId: string) => void
  readonly onSetPinned?: (threadId: string, pinned: boolean) => void
  readonly onArchive?: (threadId: string) => void
  readonly onDelete?: (threadId: string) => void
  readonly onRenameRequest?: (threadId: string, title: string) => void
}) {
  const isWorkspace = computed(() => props.row().kind === 'workspace')
  const workspace = computed(() => {
    const current = props.row()
    return current.kind === 'workspace' ? current.workspace : null
  })
  const open = computed(() => {
    const current = props.row()
    return current.kind === 'workspace' ? current.open : false
  })
  const currentKey = (): string => props.row().key
  const hovering = (): boolean => props.hovered() === currentKey()

  return (
    <If
      when={isWorkspace()}
      else={
        <ThreadRow
          row={props.row}
          activeId={props.activeId}
          now={props.now}
          hovered={props.hovered}
          onHover={props.onHover}
          onOpenThread={props.onOpenThread}
          onSetPinned={props.onSetPinned}
          onArchive={props.onArchive}
          onDelete={props.onDelete}
          onRenameRequest={props.onRenameRequest}
        />
      }
    >
      <If when={workspace()}>
        {(held) => (
          <WorkspaceHeader
            workspace={held}
            open={() => open()}
            hovering={hovering}
            onHover={(on) => props.onHover(on ? currentKey() : null)}
            onToggle={() => props.onToggleGroup(held().id)}
            onPress={() => props.onSelectWorkspace?.(held().id)}
            onCreate={() => props.onCreateThreadIn?.(held().id)}
            onRemove={props.onRemoveWorkspace === undefined ? undefined : () => props.onRemoveWorkspace?.(held().id)}
            onIsolate={props.onIsolateWorkspace === undefined ? undefined : () => props.onIsolateWorkspace?.(held().id)}
            onDeliver={props.onDeliverWorkspace === undefined ? undefined : () => props.onDeliverWorkspace?.(held().id)}
            onDiscard={props.onDiscardWorkspace === undefined ? undefined : () => props.onDiscardWorkspace?.(held().id)}
          />
        )}
      </If>
    </If>
  )
}

function ThreadRow(props: {
  readonly row: () => SidebarRow
  readonly activeId: () => string | null
  readonly now: () => number
  readonly hovered: () => string | null
  readonly onHover: (key: string | null) => void
  readonly onOpenThread: (threadId: string) => void
  readonly onSetPinned?: (threadId: string, pinned: boolean) => void
  readonly onArchive?: (threadId: string) => void
  readonly onDelete?: (threadId: string) => void
  readonly onRenameRequest?: (threadId: string, title: string) => void
}) {
  const thread = computed(() => {
    const current = props.row()
    return current.kind === 'thread' ? current.thread : null
  })
  const openMenu = (event: ContextMenuEvent): void => {
    const target = thread()
    if (target === null) return
    const items: MenuItem[] = [
      { label: '重命名', onSelect: () => props.onRenameRequest?.(target.id, target.title) },
      {
        label: target.pinned === true ? '取消置顶' : '置顶',
        onSelect: () => props.onSetPinned?.(target.id, target.pinned !== true),
      },
      { label: '归档', onSelect: () => props.onArchive?.(target.id) },
      { type: 'separator' },
      { label: '删除', destructive: true, onSelect: () => props.onDelete?.(target.id) },
    ]
    void Menu.popup(items, event.pagePosition)
  }
  return (
    <If when={thread()}>
      {(held) => (
        <ThreadItem
          thread={held}
          active={() => props.activeId() === held().id}
          now={props.now}
          hovering={() => props.hovered() === props.row().key}
          onHover={(on) => props.onHover(on ? props.row().key : null)}
          onPress={() => props.onOpenThread(held().id)}
          onPin={(pinned) => props.onSetPinned?.(held().id, pinned)}
          onArchive={() => props.onArchive?.(held().id)}
          onContextMenu={openMenu}
        />
      )}
    </If>
  )
}

function NavItem(props: {
  readonly row: NavRow
  readonly count?: () => number
  readonly active: boolean
  readonly onPress: () => void
}) {
  const count = () => (props.count === undefined ? 0 : props.count())
  return (
    <Button
      variant="ghost"
      testID={`nav-${props.row.id}`}
      class={`w-full justify-start rounded-lg p-0 ${props.active ? 'bg-sidebar-accent' : 'bg-transparent'} hover:bg-sidebar-accent active:bg-sidebar-accent ${FOCUS_RING}`}
      labelClass="truncate text-xs"
      labelStyle={{
        flexShrink: 1,
        minWidth: 0,
        color: props.active ? token('foreground') : token('muted-foreground'),
      }}
      onPress={props.onPress}
      style={{
        height: ROW_HEIGHT,
        gap: ROW_GAP,
        paddingLeft: ROW_LEAD,
        paddingRight: ROW_TRAIL,
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
      }}
    >
      <Icon name={props.row.icon} color={token('muted-foreground')} />
      {props.row.label}
      <If when={count() > 0}>
        <View style={{ marginLeft: 'auto', flexShrink: 0 }}>
          <Text
            testID={`nav-count-${props.row.id}`}
            style={{
              fontSize: 12,
              lineHeight: 16,
              fontVariant: ['tabular-nums'],
              color: token('muted-foreground'),
            }}
          >
            {String(count())}
          </Text>
        </View>
      </If>
    </Button>
  )
}

interface SidebarHeaderProps {
  readonly searching: () => boolean
  readonly query: () => string
  readonly onSearchingChange: (open: boolean) => void
  readonly onQueryChange: (value: string) => void
  readonly groupBy: () => GroupBy
  readonly archivedFilter: () => ArchivedFilter
  readonly onGroupByChange: (value: GroupBy) => void
  readonly onArchivedFilterChange: (value: ArchivedFilter) => void
  readonly onAddWorkspace?: () => void
}

function SidebarHeader(props: SidebarHeaderProps) {
  let searchInput: { focus(): void; blur(): void } | null = null
  let headerRef: ViewRef | null = null
  let wasSearching = false
  const setSearchOpen = (next: boolean): void => {
    if (next === props.searching()) return
    if (!reduceMotion()) headerRef?.animateLayout(SEARCH_LAYOUT)
    props.onSearchingChange(next)
    if (!next) props.onQueryChange('')
  }
  effect(() => {
    const open = props.searching()
    if (open && !wasSearching) searchInput?.focus()
    wasSearching = open
  })
  return (
    <View
      testID="threads-header"
      ref={(ref) => {
        headerRef = ref
      }}
      style={{
        height: ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        gap: SECTION_GAP,
        paddingHorizontal: ROW_INSET,
        flexShrink: 0,
      }}
    >
      <HeaderTitle searching={props.searching} />
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: HEADER_BUTTON_GAP,
        }}
      >
        <SearchBar
          searching={props.searching}
          query={props.query}
          onQueryChange={props.onQueryChange}
          onToggle={() => setSearchOpen(!props.searching())}
          onClose={() => setSearchOpen(false)}
          inputRef={(ref) => {
            searchInput = ref
          }}
        />
        <HeaderActions
          searching={props.searching}
          groupBy={props.groupBy}
          archivedFilter={props.archivedFilter}
          onGroupByChange={props.onGroupByChange}
          onArchivedFilterChange={props.onArchivedFilterChange}
          onAddWorkspace={props.onAddWorkspace}
        />
      </View>
    </View>
  )
}

function HeaderTitle(props: { readonly searching: () => boolean }) {
  return (
    <View
      style={{
        height: ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        gap: ROW_GAP,
        paddingLeft: props.searching() ? 0 : ROW_LEAD,
        paddingRight: props.searching() ? 0 : ROW_TRAIL,
        maxWidth: props.searching() ? 0 : SEARCH_TITLE_MAX,
        minWidth: 0,
        flexShrink: 1,
        overflow: 'hidden',
        opacity: props.searching() ? 0 : 1,
        pointerEvents: props.searching() ? 'none' : 'auto',
        transitionProperty: 'opacity',
        transitionDuration: reduceMotion() ? 0 : 120,
        transitionTimingFunction: EASE_STANDARD,
      }}
    >
      <Text style={{ fontSize: 13, lineHeight: 17.6, color: token('foreground') }}>工作区</Text>
    </View>
  )
}

function SearchBar(props: {
  readonly searching: () => boolean
  readonly query: () => string
  readonly onQueryChange: (value: string) => void
  readonly onToggle: () => void
  readonly onClose: () => void
  readonly inputRef: (ref: { focus(): void; blur(): void }) => void
}) {
  return (
    <View
      style={{
        height: HEADER_BUTTON,
        minWidth: 0,
        flexGrow: props.searching() ? 1 : 0,
        flexShrink: 1,
        maxWidth: props.searching() ? '100%' : HEADER_BUTTON,
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        paddingHorizontal: props.searching() ? 1 : 0,
        backgroundColor: props.searching() ? token('input-surface') : 'transparent',
        overflow: 'hidden',
        transitionProperty: 'background-color',
        transitionDuration: reduceMotion() ? 0 : 180,
        transitionTimingFunction: EASE_STANDARD,
      }}
    >
      <HeaderButton
        icon="Search"
        label="搜索对话"
        active={false}
        expanded={props.searching()}
        hoverable={!props.searching()}
        onPress={props.onToggle}
      />
      <View
        style={{
          flex: 1,
          minWidth: 0,
          justifyContent: 'center',
          opacity: props.searching() ? 1 : 0,
          pointerEvents: props.searching() ? 'auto' : 'none',
          transitionProperty: 'opacity',
          transitionDuration: reduceMotion() ? 0 : 120,
          transitionTimingFunction: EASE_STANDARD,
        }}
      >
        <TextField
          variant="bare"
          testID="threads-search"
          inputRef={props.inputRef}
          value={props.query()}
          placeholder="搜索对话名称"
          onChange={({ value }) => props.onQueryChange(value)}
          onSubmit={props.onClose}
          onKeyPress={(event) => {
            if (event.key === 'Escape') props.onClose()
          }}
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
      <If when={props.searching()}>
        <Button
          variant="ghost"
          iconOnly
          accessibilityLabel="清除搜索"
          class={`size-6 rounded-md p-0 hover:bg-sidebar-accent active:bg-sidebar-accent ${FOCUS_RING}`}
          style={{ marginRight: 2, width: 24, height: 24 }}
          onPress={props.onClose}
        >
          <Icon name="X" color={token('muted-foreground')} />
        </Button>
      </If>
    </View>
  )
}

function HeaderActions(props: {
  readonly searching: () => boolean
  readonly groupBy: () => GroupBy
  readonly archivedFilter: () => ArchivedFilter
  readonly onGroupByChange: (value: GroupBy) => void
  readonly onArchivedFilterChange: (value: ArchivedFilter) => void
  readonly onAddWorkspace?: () => void
}) {
  return (
    <View
      style={{
        maxWidth: props.searching() ? 0 : SEARCH_ACTIONS_MAX,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        overflow: 'hidden',
        opacity: props.searching() ? 0 : 1,
        pointerEvents: props.searching() ? 'none' : 'auto',
        transitionProperty: 'opacity',
        transitionDuration: reduceMotion() ? 0 : 120,
        transitionTimingFunction: EASE_STANDARD,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: HEADER_BUTTON_GAP,
          transform: [{ translateX: props.searching() ? 4 : 0 }],
          transitionProperty: 'transform',
          transitionDuration: reduceMotion() ? 0 : 180,
          transitionTimingFunction: EASE_STANDARD,
        }}
      >
        <ViewOptionsButton
          groupBy={props.groupBy}
          archivedFilter={props.archivedFilter}
          onGroupByChange={props.onGroupByChange}
          onArchivedFilterChange={props.onArchivedFilterChange}
        />
        <HeaderButton icon="Plus" label="添加工作区" active={false} onPress={() => props.onAddWorkspace?.()} />
      </View>
    </View>
  )
}

function HeaderButton(props: {
  readonly icon: IconName
  readonly label: string
  readonly active: boolean
  readonly expanded?: boolean
  readonly hoverable?: boolean
  readonly onPress: () => void
}) {
  const hovering = signal(false)
  const lit = (): boolean => (props.hoverable !== false && hovering()) || props.active
  return (
    <Button
      variant="ghost"
      iconOnly
      accessibilityLabel={props.label}
      expanded={props.expanded ?? props.active}
      class={`size-7 shrink-0 rounded-md p-0 ${props.active ? 'bg-sidebar-accent' : 'bg-transparent'} ${FOCUS_RING} ${props.hoverable === false ? 'hover:bg-transparent active:bg-transparent' : 'hover:bg-sidebar-accent active:bg-sidebar-accent'} ${props.active ? 'aria-expanded:bg-sidebar-accent' : 'aria-expanded:bg-transparent'}`}
      onPress={props.onPress}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      style={{
        width: HEADER_BUTTON,
        height: HEADER_BUTTON,
      }}
    >
      <Icon name={props.icon} color={lit() ? token('foreground') : token('muted-foreground')} />
    </Button>
  )
}

function ViewOptionsButton(props: {
  readonly groupBy: () => GroupBy
  readonly archivedFilter: () => ArchivedFilter
  readonly onGroupByChange: (value: GroupBy) => void
  readonly onArchivedFilterChange: (value: ArchivedFilter) => void
}) {
  const open = signal(false)
  return (
    <DropdownMenu
      testID="threads-view-options"
      align="end"
      contentStyle={{ minWidth: 200 }}
      onOpenChange={(event) => open.set(event.open)}
      trigger={
        <Button
          variant="ghost"
          iconOnly
          class={`size-7 rounded-md p-0 ${open() ? 'bg-sidebar-accent' : 'bg-transparent'} hover:bg-sidebar-accent active:bg-sidebar-accent aria-expanded:bg-sidebar-accent ${FOCUS_RING}`}
          accessibilityLabel="视图选项"
          expanded={open()}
          style={{
            width: HEADER_BUTTON,
            height: HEADER_BUTTON,
            flexShrink: 0,
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
          }}
        >
          <Icon name="Filter" color={open() ? token('foreground') : token('muted-foreground')} />
        </Button>
      }
    >
      <ViewOptionsGroupLabel label="分组方式" />
      <DropdownMenuRadioGroup value={props.groupBy()} onChange={({ value }) => props.onGroupByChange(value as GroupBy)}>
        <DropdownMenuRadioItem value="workspace">
          <Icon name="Folders" color={token('muted-foreground')} size={14} />
          按工作区
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="flat">
          <Icon name="List" color={token('muted-foreground')} size={14} />
          单列表
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <ViewOptionsGroupLabel label="筛选对话" />
      <DropdownMenuRadioGroup
        value={props.archivedFilter()}
        onChange={({ value }) => props.onArchivedFilterChange(value as ArchivedFilter)}
      >
        <DropdownMenuRadioItem value="hide">
          <Icon name="EyeOff" color={token('muted-foreground')} size={14} />
          隐藏已归档
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="show">
          <Icon name="Eye" color={token('muted-foreground')} size={14} />
          全部对话（显示已归档）
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="only">
          <Icon name="Archive" color={token('muted-foreground')} size={14} />
          仅显示已归档
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </DropdownMenu>
  )
}

function ViewOptionsGroupLabel(props: { readonly label: string }) {
  return (
    <View style={{ paddingHorizontal: 8, paddingTop: 6, paddingBottom: 2 }}>
      <Text style={{ fontSize: 11, lineHeight: 16, fontWeight: '500', color: token('muted-foreground') }}>
        {props.label}
      </Text>
    </View>
  )
}

function WorkspaceHeader(props: {
  readonly workspace: () => SidebarWorkspace
  readonly open: () => boolean
  readonly hovering: () => boolean
  readonly onHover: (hovering: boolean) => void
  readonly onToggle: () => void
  readonly onPress: () => void
  readonly onCreate: () => void
  readonly onRemove?: () => void
  readonly onIsolate?: () => void
  readonly onDeliver?: () => void
  readonly onDiscard?: () => void
}) {
  const label = (): string => {
    const workspace = props.workspace()
    return workspace.exists === false ? `${workspace.name}（目录缺失）` : workspace.name
  }
  const isolated = (): boolean => props.workspace().mode === 'isolated'
  const hasMenu = (): boolean =>
    props.onRemove !== undefined ||
    props.onIsolate !== undefined ||
    props.onDeliver !== undefined ||
    props.onDiscard !== undefined
  const showLocalActions = (): boolean => !isolated() && props.onIsolate !== undefined
  const showIsolatedActions = (): boolean =>
    isolated() && (props.onDeliver !== undefined || props.onDiscard !== undefined)
  const showRemove = (): boolean => props.onRemove !== undefined && (!isolated() || props.onDiscard === undefined)
  return (
    <View
      testID={`workspace-${props.workspace().id}`}
      onMouseEnter={() => props.onHover(true)}
      onMouseLeave={() => props.onHover(false)}
      hoverStyle={{ backgroundColor: token('sidebar-accent') }}
      style={{
        height: ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 0,
        paddingRight: ROW_TRAIL,
        gap: 0,
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
      }}
    >
      <Button
        variant="ghost"
        accessibilityLabel={label()}
        expandable
        expanded={props.open()}
        class={`min-w-0 flex-1 justify-start rounded-lg p-0 hover:bg-transparent active:bg-transparent aria-expanded:bg-transparent ${FOCUS_RING}`}
        labelClass="truncate"
        labelStyle={{
          flexShrink: 1,
          minWidth: 0,
          fontSize: 13,
          lineHeight: 17.6,
          color: props.workspace().exists === false ? token('cp-ink-subtle') : token('foreground'),
        }}
        onPress={() => {
          props.onToggle()
          props.onPress()
        }}
        style={{
          height: ROW_HEIGHT,
          gap: ROW_GAP,
          paddingLeft: ROW_LEAD,
          paddingRight: 0,
          borderRadius: token('radius-lg'),
          borderCurve: 'continuous',
        }}
      >
        <Icon name={props.open() ? 'FolderOpen' : 'Folder'} color={token('muted-foreground')} />
        {label()}
        <If when={props.workspace().exists === false}>
          <Icon name="CircleAlert" color={token('cp-ink-subtle')} />
        </If>
      </Button>

      <If when={props.hovering()}>
        <Button
          variant="ghost"
          iconOnly
          testID={`workspace-create-${props.workspace().id}`}
          accessibilityLabel={`在${label()}中新建对话`}
          class={`size-5 rounded-md p-0 hover:bg-cp-hover active:bg-cp-hover ${FOCUS_RING}`}
          onPress={props.onCreate}
          style={{
            width: ROW_ACTION,
            height: ROW_ACTION,
          }}
        >
          <Icon name="SquarePen" color={token('muted-foreground')} size={14} />
        </Button>

        <If when={hasMenu()}>
          <DropdownMenu
            testID={`workspace-menu-${props.workspace().id}`}
            placement="bottom"
            align="end"
            contentStyle={{ minWidth: 184 }}
            trigger={
              <Button
                variant="ghost"
                iconOnly
                class={`size-5 rounded-md p-0 hover:bg-cp-hover active:bg-cp-hover aria-expanded:bg-cp-hover ${FOCUS_RING}`}
                testID={`workspace-more-${props.workspace().id}`}
                accessibilityLabel={`工作区操作：${props.workspace().name}`}
                style={{
                  width: ROW_ACTION,
                  height: ROW_ACTION,
                  borderRadius: token('radius-md'),
                  borderCurve: 'continuous',
                }}
              >
                <Icon name="MoreHorizontal" color={token('muted-foreground')} size={14} />
              </Button>
            }
          >
            <If when={showLocalActions()}>
              <DropdownMenuItem
                testID={`workspace-isolate-${props.workspace().id}`}
                onSelect={() => props.onIsolate?.()}
              >
                <Icon name="GitBranch" color={token('muted-foreground')} size={14} />
                创建隔离副本
              </DropdownMenuItem>
            </If>
            <If when={isolated() && props.onDeliver !== undefined}>
              <DropdownMenuItem
                testID={`workspace-deliver-${props.workspace().id}`}
                onSelect={() => props.onDeliver?.()}
              >
                <Icon name="GitMerge" color={token('muted-foreground')} size={14} />
                交付到主仓库
              </DropdownMenuItem>
            </If>
            <If when={isolated() && props.onDiscard !== undefined}>
              <DropdownMenuItem
                testID={`workspace-discard-${props.workspace().id}`}
                variant="destructive"
                onSelect={() => props.onDiscard?.()}
              >
                <Icon name="Trash" color={token('destructive')} size={14} />
                丢弃隔离副本
              </DropdownMenuItem>
            </If>
            <If when={showRemove() && (showLocalActions() || showIsolatedActions())}>
              <DropdownMenuSeparator />
            </If>
            <If when={showRemove()}>
              <DropdownMenuItem
                testID={`workspace-remove-${props.workspace().id}`}
                variant="destructive"
                onSelect={() => props.onRemove?.()}
              >
                <Icon name="Trash" color={token('destructive')} size={14} />
                删除工作区
              </DropdownMenuItem>
            </If>
          </DropdownMenu>
        </If>
      </If>
      <If when={!props.hovering()}>
        <View style={{ width: hasMenu() ? ROW_ACTION * 2 : ROW_ACTION, flexShrink: 0 }} />
      </If>
    </View>
  )
}

function ThreadItem(props: {
  readonly thread: () => SidebarThread
  readonly active: () => boolean
  readonly now: () => number
  readonly hovering: () => boolean
  readonly onHover: (hovering: boolean) => void
  readonly onPress: () => void
  readonly onPin: (pinned: boolean) => void
  readonly onArchive: () => void
  readonly onContextMenu: (event: ContextMenuEvent) => void
}) {
  const pending = (): PendingKind | null => pendingOf(props.thread().pendingInteraction)
  const elapsed = (): string => {
    const at = props.thread().updatedAt
    return at === undefined ? '' : relativeTime(at, props.now())
  }
  return (
    <Button
      variant="ghost"
      testID={`thread-${props.thread().id}`}
      class={`relative w-full justify-start rounded-lg p-0 ${props.active() ? 'bg-sidebar-accent' : 'bg-transparent'} hover:bg-sidebar-accent active:bg-sidebar-accent ${FOCUS_RING}`}
      labelClass="truncate"
      labelStyle={{
        flexShrink: 1,
        minWidth: 0,
        fontSize: 13,
        lineHeight: 17.6,
        color: token('foreground'),
      }}
      onPress={props.onPress}
      onMouseEnter={() => props.onHover(true)}
      onMouseLeave={() => props.onHover(false)}
      onContextMenu={props.onContextMenu}
      style={{
        position: 'relative',
        height: ROW_HEIGHT,
        gap: 0,
        paddingLeft: THREAD_LEAD,
        paddingRight: ROW_TRAIL,
        borderRadius: token('radius-lg'),
        borderCurve: 'continuous',
      }}
    >
      <ThreadLeadMark thread={props.thread} />
      {props.thread().title}
      <View style={{ flex: 1 }} />
      <View style={{ width: ROW_ACTION * 2 + 8, height: ROW_ACTION, justifyContent: 'center' }}>
        <If when={props.hovering()}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <RowAction
              icon={props.thread().pinned === true ? 'PinOff' : 'Pin'}
              label={props.thread().pinned === true ? '取消固定' : '固定'}
              onPress={() => props.onPin(props.thread().pinned !== true)}
            />
            <RowAction icon="Archive" label="归档" onPress={props.onArchive} />
          </View>
        </If>
        <If when={!props.hovering()}>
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
                  color: token('warning'),
                }}
              >
                {PENDING_COMPACT[current()]}
              </Text>
            )}
          </If>
          <If when={pending() === null && elapsed() !== ''}>
            <Text
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                bottom: 0,
                fontSize: 12,
                lineHeight: ROW_ACTION,
                fontVariant: ['tabular-nums'],
                color: token('cp-ink-subtle'),
              }}
            >
              {elapsed()}
            </Text>
          </If>
        </If>
      </View>
    </Button>
  )
}

function ThreadLeadMark(props: { readonly thread: () => SidebarThread }) {
  const pending = (): PendingKind | null => pendingOf(props.thread().pendingInteraction)
  const running = (): boolean =>
    pending() === null && (props.thread().state === 'running' || props.thread().state === 'awaiting')
  const done = (): boolean => pending() === null && !running() && props.thread().doneUnread === true
  const automation = (): boolean =>
    pending() === null && !running() && !done() && props.thread().origin === 'automation'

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
          <Icon name="AlarmClock" color={token('cp-ink-subtle')} />
        </View>
      </If>
    </>
  )
}

function RowAction(props: { readonly icon: IconName; readonly label: string; readonly onPress: () => void }) {
  return (
    <Button
      variant="ghost"
      iconOnly
      accessibilityLabel={props.label}
      class={`size-5 rounded-md p-0 hover:bg-cp-hover active:bg-cp-hover ${FOCUS_RING}`}
      onPress={props.onPress}
      style={{ width: ROW_ACTION, height: ROW_ACTION }}
    >
      <Icon name={props.icon} color={token('muted-foreground')} />
    </Button>
  )
}
