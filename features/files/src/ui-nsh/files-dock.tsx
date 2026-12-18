import { FileTree, Hint, hairline, Icon, IconButton, type IconName, TextField } from '@poietica/design-system/nsh'
import { effect, signal, Text, token, View } from 'nsh'
import type { TreeRef } from 'nsh/base'
import type { FilesSession } from './files-session'

const HEADER_HEIGHT = 32
const FILTER_HEIGHT = 28

export interface FilesDockPanelProps {
  readonly session: FilesSession
  readonly workspaceName: string | null
  readonly onOpenFile?: (path: string) => void
}

export function FilesDockPanel(props: FilesDockPanelProps) {
  const session = props.session
  const treeGuides = signal(false)
  const treeSelected = signal<string | null>(null)
  const treeRef = signal<TreeRef | null>(null)

  effect(() => {
    const target = session.revealTarget()
    const ref = treeRef()
    if (target === null || ref === null) return
    ref.revealItem(target)
    void Promise.resolve().then(() => session.revealed(target))
  })

  const query = (): string => session.query()
  const filtering = (): boolean => query().trim() !== ''
  const activePath = (): string | null => session.activeTab()?.path ?? null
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

  const openFile = (path: string): void => {
    if (props.onOpenFile !== undefined) props.onOpenFile(path)
    else void session.openFile(path)
  }

  return (
    <View testID="files-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      <View
        style={{
          height: HEADER_HEIGHT,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 10,
          borderBottomWidth: hairline(),
          borderBottomColor: dockRule(),
        }}
      >
        <View style={{ opacity: 0.5 }}>
          <Icon name="FolderTree" color={token('foreground')} />
        </View>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            lineHeight: 16,
            fontWeight: '500',
            numberOfLines: 1,
            opacity: 0.7,
            color: token('foreground'),
          }}
        >
          {props.workspaceName ?? '工作区'}
        </Text>
        <DockIconAction
          testID="files-reveal"
          icon="Crosshair"
          label="在树中定位当前文件"
          disabled={activePath() === null}
          onPress={() => {
            const path = activePath()
            if (path !== null) void session.reveal(path)
          }}
        />
        <DockIconAction
          testID="files-collapse-all"
          icon="ListCollapse"
          label="全部折叠"
          onPress={() => session.collapseAll()}
        />
        <DockIconAction testID="files-refresh" icon="RefreshCw" label="刷新" onPress={() => void session.reload()} />
      </View>

      <View style={{ flexShrink: 0, flexDirection: 'row', paddingHorizontal: 8, paddingVertical: 8 }}>
        <View
          style={{
            height: FILTER_HEIGHT,
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingLeft: 10,
            paddingRight: 8,
            borderWidth: hairline(),
            borderColor: dockRule(),
            borderRadius: 999,
          }}
        >
          <Icon name="Search" color={token('placeholder')} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <TextField
              testID="files-tree-filter"
              variant="bare"
              value={query()}
              placeholder="筛选文件…"
              onChange={(value) => session.setQuery(value)}
              onKeyPress={(event) => {
                if (event.key === 'Escape' && query() !== '') session.clearQuery()
              }}
              style={{
                flex: 1,
                minWidth: 0,
                minHeight: 24,
                paddingVertical: 0,
                fontSize: 12,
                lineHeight: 16,
              }}
            />
          </View>
          <View testID="files-tree-clear-wrap" classList={{ invisible: query() === '' }}>
            <DockIconAction
              testID="files-tree-clear"
              icon="X"
              label="清除筛选"
              disabled={query() === ''}
              onPress={() => session.clearQuery()}
            />
          </View>
        </View>
      </View>

      <If when={hasRows()} else={<Note>{note()}</Note>}>
        <FileTree
          ref={(node) => treeRef.set(node)}
          testID="files-tree"
          items={session.treeItems()}
          expanded={session.expandedIds()}
          selected={treeSelected()}
          activeId={activePath()}
          accessibilityLabel="工作区文件"
          guides={treeGuides()}
          dimmed={(id) => session.isDimmed(id)}
          onExpandedChange={({ expanded }) => session.setTreeExpanded(expanded)}
          onSelectedChange={({ selected }) => treeSelected.set(selected)}
          onAction={({ id }) => {
            if (!session.isTreeFolder(id)) openFile(id)
          }}
          onMouseEnter={() => treeGuides.set(true)}
          onMouseLeave={() => treeGuides.set(false)}
        />
      </If>

      <If when={footer() !== null}>
        <Note>{footer() ?? ''}</Note>
      </If>
    </View>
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
  readonly onPress: () => void
}) {
  return (
    <IconButton
      testID={props.testID}
      label={props.label}
      disabled={props.disabled}
      variant="ghost"
      size="icon"
      tooltip={<Hint text={props.label} />}
      accessibilityState={{ pressed: props.active === true }}
      class="size-6 shrink-0 rounded-md p-0 opacity-60 transition-none hover:opacity-100 disabled:opacity-30 aria-pressed:bg-dock-hover aria-pressed:opacity-100"
      hoverStyle={{ backgroundColor: token('dock-hover') }}
      onPress={props.onPress}
    >
      <Icon name={props.icon} color={token('foreground')} />
    </IconButton>
  )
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
