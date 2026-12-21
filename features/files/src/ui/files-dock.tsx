import {
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  FileTree,
  Hint,
  hairline,
  Icon,
  IconButton,
  type IconName,
  Pressable,
  TextField,
} from '@poietica/design-system'
import { Clipboard, effect, linkedSignal, signal, Text, token, View } from 'nsh'
import type { TreeItem, TreeRef } from 'nsh/base'
import type { FilesSession } from './files-session'

const TOP_GAP = 8
const FILTER_HEIGHT = 28
const ICON_BUTTON = 24

export interface FilesDockPanelProps {
  readonly session: FilesSession
  readonly workspaceName: string | null
  readonly workspacePath?: string | null
  readonly onOpenWorkspace?: () => void
}

export function FilesDockPanel(props: FilesDockPanelProps) {
  const session = props.session
  const activePath = (): string | null => session.activeTab()?.path ?? null
  const treeSelected = linkedSignal<string | null>(() => activePath())
  const treeRef = signal<TreeRef | null>(null)
  const refreshing = signal(false)

  const query = (): string => session.query()
  const filtering = (): boolean => query().trim() !== ''
  const hasRows = (): boolean => session.treeItems().length > 0
  const note = (): string => {
    if (filtering()) {
      const state = session.searchState()
      if (state.phase === 'failed') return '筛选失败，稍后再试。'
      return state.phase === 'ready' ? '没有匹配的文件。' : '正在筛选…'
    }
    const phase = session.rootPhase()
    if (phase === 'failed') return '读不到这个工作区的目录。'
    return phase === 'ready' ? '这个工作区是空的。' : '正在读取…'
  }
  const footer = (): string | null => {
    if (filtering()) {
      const state = session.searchState()
      return state.phase === 'ready' && state.truncated
        ? `结果太多，只列出前 ${String(state.hits.length)} 个；再多打几个字。`
        : null
    }
    return session.anyTruncated() ? '有的目录条目太多，只列出了一部分；用上方的筛选找文件。' : null
  }

  effect(() => {
    const target = session.revealTarget()
    const ref = treeRef()
    const items = session.treeItems()
    if (target === null || ref === null) return
    if (!treeHasId(items, target)) return
    ref.revealItem(target)
    void Promise.resolve().then(() => session.revealed(target))
  })

  const openFile = (path: string): void => {
    void session.openFile(path)
  }

  const refresh = (): void => {
    if (refreshing()) return
    refreshing.set(true)
    void session
      .reload()
      .catch(() => undefined)
      .finally(() => refreshing.set(false))
  }

  return (
    <View testID="files-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View style={{ height: TOP_GAP, flexShrink: 0 }} />

      <View style={{ flexShrink: 0, paddingHorizontal: 8, paddingBottom: 8 }}>
        <View
          style={{
            height: FILTER_HEIGHT,
            flexDirection: 'row',
            alignItems: 'center',
            borderWidth: hairline(),
            borderColor: dockRule(),
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            backgroundColor: 'transparent',
          }}
          focusWithinStyle={{
            borderColor: token('input-border-hover'),
            backgroundColor: token('input-focused'),
          }}
        >
          <View
            style={{
              position: 'absolute',
              left: 8,
              top: 0,
              bottom: 0,
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <Icon name="Search" size={14} color={token('placeholder')} />
          </View>
          <TextField
            testID="files-tree-filter"
            variant="bare"
            value={query()}
            placeholder="搜索文件..."
            accessibilityLabel="搜索文件"
            onChange={(value) => session.setQuery(value)}
            onKeyPress={(event) => {
              if (event.key === 'Escape' && query() !== '') session.clearQuery()
            }}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 26,
              paddingLeft: 28,
              paddingRight: 28,
              paddingVertical: 0,
              fontSize: 14,
              lineHeight: 20,
            }}
          />
          <View
            testID="files-tree-clear-wrap"
            classList={{ invisible: query() === '' }}
            style={{ position: 'absolute', right: 4, top: 0, bottom: 0, justifyContent: 'center' }}
          >
            <Pressable
              testID="files-tree-clear"
              accessibilityLabel="清空文件搜索"
              disabled={query() === ''}
              hoverStyle={{ backgroundColor: token('dock-hover') }}
              style={{
                width: 20,
                height: 20,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: token('radius-sm'),
                borderCurve: 'continuous',
              }}
              onPress={() => session.clearQuery()}
            >
              <Icon name="X" size={12} color={token('placeholder')} />
            </Pressable>
          </View>
        </View>
      </View>

      <View
        style={{
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 8,
          paddingBottom: 8,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Text
            style={{
              flexShrink: 1,
              minWidth: 0,
              paddingLeft: 10,
              paddingRight: 2,
              paddingVertical: 4,
              fontSize: 14,
              lineHeight: 20,
              fontWeight: '500',
              numberOfLines: 1,
              color: token('placeholder'),
            }}
          >
            {props.workspaceName ?? '工作区'}
          </Text>
        </View>
        <TreeMenu
          activePath={activePath}
          workspacePath={props.workspacePath}
          onReveal={() => {
            const path = activePath()
            if (path !== null) void session.reveal(path)
          }}
          onCollapseAll={() => session.collapseAll()}
          onOpenWorkspace={props.onOpenWorkspace}
        />
        <DockIconAction
          testID="files-refresh"
          icon="RefreshCw"
          label="刷新文件树"
          size={14}
          spacing
          disabled={refreshing()}
          spinning={refreshing()}
          onPress={refresh}
        />
      </View>

      <If when={hasRows()} else={<Note>{note()}</Note>}>
        <FileTree
          ref={(node) => treeRef.set(node)}
          testID="files-tree"
          appearance="workspace"
          items={session.treeItems()}
          expanded={session.expandedIds()}
          selected={treeSelected()}
          activeId={activePath()}
          accessibilityLabel="工作区文件"
          guides
          listClass="px-3"
          dimmed={(id) => session.isDimmed(id)}
          onExpandedChange={({ expanded }) => session.setTreeExpanded(expanded)}
          onSelectedChange={({ selected }) => {
            treeSelected.set(selected)
            if (!session.isTreeFolder(selected)) openFile(selected)
          }}
          onAction={({ id }) => {
            if (!session.isTreeFolder(id)) openFile(id)
          }}
        />
      </If>

      <If when={footer() !== null}>
        <Note>{footer() ?? ''}</Note>
      </If>
    </View>
  )
}

function TreeMenu(props: {
  readonly activePath: () => string | null
  readonly workspacePath?: string | null
  readonly onReveal: () => void
  readonly onCollapseAll: () => void
  readonly onOpenWorkspace?: () => void
}) {
  const open = signal(false)
  const hovering = signal(false)
  const workspacePath = (): string => props.workspacePath ?? ''
  const hasWorkspacePath = (): boolean => workspacePath() !== ''
  return (
    <AppMenu
      testID="files-tree-menu"
      align="end"
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      popupStyle={{ width: 208, minWidth: 208 }}
      trigger={
        <Pressable
          testID="files-tree-menu-trigger"
          accessibilityLabel="更多操作"
          onMouseEnter={() => hovering.set(true)}
          onMouseLeave={() => hovering.set(false)}
          hoverStyle={{ backgroundColor: token('dock-hover') }}
          style={{
            width: ICON_BUTTON,
            height: ICON_BUTTON,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            opacity: hovering() || open() ? 1 : 0.6,
          }}
        >
          <Icon name="Ellipsis" size={14} color={token('foreground')} />
        </Pressable>
      }
    >
      <AppMenuItem
        testID="files-reveal"
        disabled={props.activePath() === null}
        onSelect={() => {
          props.onReveal()
        }}
      >
        <Icon name="Crosshair" size={16} color={token('muted-foreground')} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>在树中定位当前文件</Text>
      </AppMenuItem>
      <AppMenuItem
        testID="files-collapse-all"
        onSelect={() => {
          props.onCollapseAll()
        }}
      >
        <Icon name="ListCollapse" size={16} color={token('muted-foreground')} />
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>全部折叠</Text>
      </AppMenuItem>
      <If when={props.onOpenWorkspace !== undefined || hasWorkspacePath()}>
        <AppMenuSeparator />
      </If>
      <If when={props.onOpenWorkspace !== undefined}>
        <AppMenuItem
          testID="files-open-workspace"
          onSelect={() => {
            props.onOpenWorkspace?.()
          }}
        >
          <Icon name="FolderOpen" size={16} color={token('muted-foreground')} />
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>在文件管理器中显示</Text>
        </AppMenuItem>
      </If>
      <If when={hasWorkspacePath()}>
        <AppMenuItem
          testID="files-copy-workspace-path"
          onSelect={() => {
            void Clipboard.writeText(workspacePath())
          }}
        >
          <Icon name="Copy" size={16} color={token('muted-foreground')} />
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: token('foreground') }}>复制工作区路径</Text>
        </AppMenuItem>
      </If>
    </AppMenu>
  )
}

export function FilesDockPlaceholder() {
  return (
    <View
      testID="files-placeholder"
      style={{ flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 24 }}
    >
      <View style={{ opacity: 0.3 }}>
        <Icon name="FolderTree" color={token('foreground')} />
      </View>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', color: token('foreground') }}>还没有工作区</Text>
      <Text
        style={{
          fontSize: 12,
          lineHeight: 16,
          opacity: 0.5,
          color: token('foreground'),
          textAlign: 'center',
        }}
      >
        先添加一个工作区，这里会列出它的文件。
      </Text>
    </View>
  )
}

export function DockIconAction(props: {
  readonly icon: IconName
  readonly label: string
  readonly testID?: string
  readonly disabled?: boolean
  readonly active?: boolean
  readonly size?: number
  readonly spacing?: boolean
  readonly spinning?: boolean
  readonly onPress: () => void
}) {
  const box = props.size ?? 16
  return (
    <IconButton
      testID={props.testID}
      label={props.label}
      disabled={props.disabled}
      variant="ghost"
      size="icon"
      tooltip={<Hint text={props.label} />}
      accessibilityState={{ pressed: props.active === true }}
      class="size-6 shrink-0 rounded-md p-0 opacity-60 transition-none hover:opacity-100 disabled:opacity-30 aria-pressed:bg-dock-hover aria-pressed:opacity-100 corner-squircle"
      style={props.spacing === true ? { marginLeft: 2 } : undefined}
      hoverStyle={{ backgroundColor: token('dock-hover') }}
      onPress={props.onPress}
    >
      <View
        classList={{ 'animate-spin motion-reduce:animate-none': props.spinning === true }}
        style={{ width: box, height: box, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name={props.icon} color={token('foreground')} size={props.size} />
      </View>
    </IconButton>
  )
}

function treeHasId(items: readonly TreeItem[], id: string): boolean {
  const stack = [...items]
  while (stack.length > 0) {
    const item = stack.pop()
    if (item === undefined) continue
    if (item.id === id) return true
    for (const child of item.children ?? []) stack.push(child)
  }
  return false
}

export function Note(props: { readonly children: string }) {
  return (
    <View style={{ flexShrink: 0, paddingHorizontal: 10, paddingVertical: 8 }}>
      <Text style={{ fontSize: 12, lineHeight: 16, opacity: 0.5, color: token('foreground') }}>{props.children}</Text>
    </View>
  )
}

export function dockRule(): string {
  return token('dock-rule')
}
