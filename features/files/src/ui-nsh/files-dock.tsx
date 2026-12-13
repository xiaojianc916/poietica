import { color, Icon, TextField } from '@poietica/design-system/nsh'
import { colorScheme, Scroll, signal, Text, View } from 'nsh'
import type { FileEntryView, FilesSession } from './files-session'

/*
 * 右坞「文件」：当前工作区的整棵目录树（单列，占满这一格）。
 *
 * 照 features/files/src/ui/tree-pane.tsx 与 packages/design-system/src/tree/file-tree.tsx：
 * - 树头 32 高、px 10、下缘一条坞内细线：FolderTree 五成不透明 + 工作区名 12px/500/七成，
 *   右侧三枚 24 见方按钮（定位 / 全部折叠 / 刷新），静息六成不透明、悬停铺坞悬停底。
 * - 筛选药丸：外框 px 8 py 8，药丸 28 高、圆角 full、一圈坞内细线、内边距 10/8。
 * - 树行 28 高、圆角 md、行尾 8、行内间距 6；缩进 16 一档，文件比同级目录少缩一格；
 *   引导线只在这一格悬停时亮；选中行比悬停深一档。
 *
 * 文件预览是**另一格**（files.viewer），点文件时开成坞里的另一个标签 —— 不在这里左右分栏。
 */

/* 树行高与缩进：与 file-tree.tsx 的 ROW_PX / INDENT 同一个数。 */
const ROW_PX = 28
const INDENT = 16
const HEADER_HEIGHT = 32
const HEADER_ACTION = 24
const FILTER_HEIGHT = 28

export interface FilesDockPanelProps {
  readonly session: FilesSession
  readonly workspaceName: string | null
  /** 点一个文件：由装配层把它开进预览那一格。 */
  readonly onOpenFile?: (path: string) => void
}

export function FilesDockPanel(props: FilesDockPanelProps) {
  const query = signal('')
  const session = props.session
  const file = () => session.file()
  const treeHover = signal(false)
  const collapsed = signal<ReadonlySet<string>>(new Set())

  return (
    <View testID="files-dock" style={{ flex: 1, minHeight: 0, flexDirection: 'column' }}>
      {/* 树头：32 高、px 10、下缘细线；三枚按钮 24 见方、六成 → 全不透明。 */}
      <View
        style={{
          height: HEADER_HEIGHT,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 10,
          borderBottomWidth: 1,
          borderBottomColor: dockRule(),
        }}
      >
        <View style={{ opacity: 0.5 }}>
          <Icon name="FolderTree" color={color('foreground')} />
        </View>
        <Text
          style={{
            flexShrink: 1,
            fontSize: 12,
            lineHeight: 16,
            fontWeight: '500',
            numberOfLines: 1,
            opacity: 0.7,
            color: color('foreground'),
          }}
        >
          {props.workspaceName ?? '工作区'}
        </Text>
        <View style={{ flex: 1 }} />
        <HeaderAction
          icon="Crosshair"
          label="在树中定位当前文件"
          disabled={file() === null}
          onPress={() => undefined}
        />
        <HeaderAction icon="ListCollapse" label="全部折叠" onPress={() => collapsed.set(new Set())} />
        <HeaderAction icon="RefreshCw" label="刷新" onPress={() => void session.loadDir('')} />
      </View>

      {/* 筛选药丸：外框 px 8 py 8；药丸 28 高、圆角 full、一圈细线。 */}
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
            borderWidth: 1,
            borderColor: dockRule(),
            borderRadius: 999,
          }}
        >
          <Icon name="Search" color={color('placeholder')} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <TextField
              testID="files-tree-filter"
              value={query()}
              placeholder="筛选文件…"
              onChange={(value) => query.set(value)}
              style={{
                minHeight: 24,
                paddingVertical: 0,
                borderWidth: 0,
                backgroundColor: 'transparent',
                fontSize: 12,
              }}
            />
          </View>
        </View>
      </View>

      <Scroll
        style={{ flex: 1, minHeight: 0 }}
        onMouseEnter={() => treeHover.set(true)}
        onMouseLeave={() => treeHover.set(false)}
      >
        <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
          <TreeRows
            session={session}
            path=""
            depth={0}
            query={query}
            guides={treeHover}
            collapsed={collapsed}
            onOpenFile={(path) => props.onOpenFile?.(path)}
          />
        </View>
      </Scroll>
    </View>
  )
}

/* 树头那三枚：24 见方、圆角 md；静息六成不透明，悬停铺坞悬停底并回到全不透明（DOM 的 opacity-60 → 100）。 */
function HeaderAction(props: {
  readonly icon: 'Crosshair' | 'ListCollapse' | 'RefreshCw'
  readonly label: string
  readonly disabled?: boolean
  readonly onPress: () => void
}) {
  const hovering = signal(false)
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      onMouseEnter={() => hovering.set(true)}
      onMouseLeave={() => hovering.set(false)}
      hoverStyle={{ backgroundColor: color('dock-hover') }}
      style={{
        width: HEADER_ACTION,
        height: HEADER_ACTION,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        opacity: props.disabled === true ? 0.3 : hovering() ? 1 : 0.6,
      }}
    >
      <Icon name={props.icon} color={color('foreground')} />
    </View>
  )
}

/* 目录先序展开：缩进 16 一档，文件比同级目录少缩一格（文件图标占掉箭头那一格）。 */
function paddingStart(depth: number, folder: boolean): number {
  if (folder || depth === 0) return 8 + depth * INDENT
  return 8 + (depth - 1) * INDENT
}

function TreeRows(props: {
  readonly session: FilesSession
  readonly path: string
  readonly depth: number
  readonly query: () => string
  readonly guides: () => boolean
  readonly collapsed: { (): ReadonlySet<string>; set: (value: ReadonlySet<string>) => void }
  readonly onOpenFile: (path: string) => void
}) {
  const needle = (): string => props.query().trim().toLowerCase()
  const entries = () => {
    const held = props.session.entriesOf(props.path)
    const text = needle()
    return text === '' ? held : held.filter((entry) => entry.name.toLowerCase().includes(text))
  }
  const isOpen = (path: string): boolean =>
    props.session.expanded().has(path) && !props.collapsed().has(path)
  return (
    <Each of={entries()} key={(entry) => entry.path}>
      {(entry) => (
        <View>
          <TreeRow
            entry={entry()}
            depth={props.depth}
            expanded={isOpen(entry().path)}
            selected={props.session.file()?.path === entry().path}
            guides={props.guides}
            onPress={() => {
              if (entry().kind === 'directory') void props.session.toggleDir(entry().path)
              else {
                void props.session.openFile(entry().path)
                props.onOpenFile(entry().path)
              }
            }}
          />
          {entry().kind === 'directory' && isOpen(entry().path) ? (
            <TreeRows
              session={props.session}
              path={entry().path}
              depth={props.depth + 1}
              query={props.query}
              guides={props.guides}
              collapsed={props.collapsed}
              onOpenFile={props.onOpenFile}
            />
          ) : null}
        </View>
      )}
    </Each>
  )
}

function TreeRow(props: {
  readonly entry: FileEntryView
  readonly depth: number
  readonly expanded: boolean
  readonly selected: boolean
  readonly guides: () => boolean
  readonly onPress: () => void
}) {
  const folder = props.entry.kind === 'directory'
  const guides = Array.from({ length: props.depth }, (_, index) => index)
  return (
    <View
      testID={`tree-${props.entry.path}`}
      role="button"
      accessibilityLabel={props.entry.name}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: color('sunken') }}
      style={{
        height: ROW_PX,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingLeft: paddingStart(props.depth, folder),
        paddingRight: 8,
        borderRadius: 6,
        backgroundColor: props.selected ? color('cp-hover') : 'transparent',
      }}
    >
      <Each of={guides} key={(index) => index}>
        {(index) => (
          <View
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 8 + index() * INDENT + 8,
              width: 1,
              backgroundColor: color('divider-subtle'),
              opacity: props.guides() ? 1 : 0,
            }}
          />
        )}
      </Each>
      <If when={folder}>
        <View style={{ opacity: 0.4 }}>
          <Icon name={props.expanded ? 'ChevronDown' : 'ChevronRight'} color={color('foreground')} />
        </View>
        <Text
          style={{
            flexShrink: 1,
            fontSize: 13,
            lineHeight: 17.6,
            fontWeight: '500',
            numberOfLines: 1,
            opacity: 0.7,
            color: color('foreground'),
          }}
        >
          {props.entry.name}
        </Text>
      </If>
      <If when={!folder}>
        <If when={props.depth > 0}>
          <View style={{ width: 16 }} />
        </If>
        <Icon name="FileText" color={color('muted-foreground')} />
        <Text
          style={{
            flexShrink: 1,
            fontSize: 12,
            lineHeight: 16,
            numberOfLines: 1,
            color: color('foreground'),
            opacity: props.entry.ignored ? 0.5 : 1,
          }}
        >
          {props.entry.name}
        </Text>
      </If>
    </View>
  )
}

/* 右坞工具格那一条线：浅色是卡内线（--ui-card-divider），深色换成跟字走的墨（同 --ui-dock-rule）。 */
export function dockRule(): string {
  if (colorScheme() !== 'dark') return color('card-divider')
  return `color-mix(in srgb, ${color('foreground')} 10%, transparent)`
}
