import { type JSX, Text, token, View } from 'nsh'
import { Tree, type TreeEntry, type TreeItem, type TreeRef } from 'nsh/base'
import { FileTypeMark } from './file-type-mark'
import { Icon } from './icon'
import { hairline } from './theme'

export interface PathTreeFile {
  readonly kind: 'file'
  readonly key: string
  readonly label: string
  readonly depth: number
  readonly path: string
}

export interface PathTreeFolder {
  readonly kind: 'folder'
  readonly key: string
  readonly label: string
  readonly depth: number
}

export type PathTreeNode = PathTreeFile | PathTreeFolder

interface Branch {
  readonly folders: Map<string, Branch>
  readonly files: string[]
}

function branch(): Branch {
  return { files: [], folders: new Map() }
}

function basename(path: string): string {
  const tail = path.slice(path.lastIndexOf('/') + 1)
  return tail === '' ? path : tail
}

export function pathTreeRows(paths: readonly string[], collapsed: ReadonlySet<string>): readonly PathTreeNode[] {
  const tree = branch()
  for (const held of [...paths].sort((left, right) => left.localeCompare(right))) {
    let here = tree
    let from = 0
    for (;;) {
      const cut = held.indexOf('/', from)
      if (cut < 0) break
      const part = held.slice(from, cut)
      const next = here.folders.get(part) ?? branch()
      here.folders.set(part, next)
      here = next
      from = cut + 1
    }
    here.files.push(held)
  }
  const rows: PathTreeNode[] = []
  walk(tree, '', 0, collapsed, rows)
  return rows
}

function walk(here: Branch, prefix: string, depth: number, collapsed: ReadonlySet<string>, rows: PathTreeNode[]): void {
  for (const [name, child] of here.folders) {
    let folder = child
    let label = name
    let key = prefix === '' ? name : `${prefix}/${name}`
    while (folder.files.length === 0 && folder.folders.size === 1) {
      const only = folder.folders.entries().next().value
      if (only === undefined) break
      label = `${label}/${only[0]}`
      key = `${key}/${only[0]}`
      folder = only[1]
    }
    rows.push({ depth, key, kind: 'folder', label })
    if (!collapsed.has(key)) walk(folder, key, depth + 1, collapsed, rows)
  }
  for (const held of here.files) {
    rows.push({ depth, key: held, kind: 'file', label: basename(held), path: held })
  }
}

export function pathTreeItems(paths: readonly string[]): TreeItem[] {
  const rows = pathTreeRows(paths, new Set())
  const roots: TreeItem[] = []
  const stack: { readonly depth: number; readonly item: TreeItem }[] = []
  for (const row of rows) {
    const item: TreeItem =
      row.kind === 'folder' ? { id: row.key, label: row.label, children: [] } : { id: row.key, label: row.label }
    while (stack.length > 0 && (stack.at(-1)?.depth ?? -1) >= row.depth) stack.pop()
    const parent = stack.at(-1)
    if (parent === undefined) roots.push(item)
    else parent.item.children = [...(parent.item.children ?? []), item]
    if (row.kind === 'folder') stack.push({ depth: row.depth, item })
  }
  return roots
}

export type FileTreeAppearance = 'default' | 'workspace'

export interface FileTreeProps {
  readonly items: TreeItem[]
  readonly expanded?: string[] | null
  readonly defaultExpanded?: string[]
  readonly selected?: string | null
  readonly activeId?: string | null
  readonly accessibilityLabel: string
  readonly guides: boolean
  readonly appearance?: FileTreeAppearance
  readonly class?: string
  readonly listClass?: string
  readonly testID?: string
  readonly ref?: TreeRef | ((ref: TreeRef) => void)
  readonly onExpandedChange?: (event: { expanded: string[] }) => void
  readonly onSelectedChange?: (event: { selected: string }) => void
  readonly onExpand?: (event: { id: string }) => void
  readonly onAction?: (event: { id: string }) => void
  readonly dimmed?: (id: string) => boolean
  readonly trailing?: (id: string) => JSX.Element | null
  readonly onMouseEnter?: () => void
  readonly onMouseLeave?: () => void
}

const INDENT = 16
const WORKSPACE_INDENT = 12
const ROW_HEIGHT = 28

function paddingStart(depth: number, folder: boolean, appearance: FileTreeAppearance): number {
  if (appearance === 'workspace') return 8 + depth * WORKSPACE_INDENT
  if (folder || depth === 0) return 8 + depth * INDENT
  return 8 + (depth - 1) * INDENT
}

function RowContent(
  props: {
    readonly entry: TreeEntry
    readonly appearance: FileTreeAppearance
  } & Pick<FileTreeProps, 'activeId' | 'guides' | 'dimmed' | 'trailing'>,
) {
  const entry = props.entry
  const guides = Array.from({ length: entry.depth }, (_, index) => index)
  if (props.appearance === 'workspace') {
    return (
      <View
        class="border-transparent group-hover:bg-dock-hover group-selected:border-input-border-hover transition-colors motion-reduce:transition-none"
        style={{
          width: '100%',
          height: ROW_HEIGHT,
          cursor: 'pointer',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingLeft: paddingStart(entry.depth, entry.folder, 'workspace'),
          paddingRight: 8,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
          borderWidth: hairline(),
        }}
      >
        <Each of={guides} key={(index) => index}>
          {(index) => (
            <View
              style={{
                position: 'absolute',
                top: -1,
                height: ROW_HEIGHT + 2,
                left: 15 + index() * WORKSPACE_INDENT,
                width: hairline(),
                backgroundColor: token('guide-line'),
                opacity: props.guides ? 1 : 0,
                pointerEvents: 'none',
              }}
            />
          )}
        </Each>
        <If when={entry.folder}>
          <View
            class="group-aria-expanded:rotate-90 transition-transform motion-reduce:transition-none"
            style={{
              width: 16,
              height: 16,
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="ChevronRight" size={12} color={token('placeholder')} />
          </View>
          <Text
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 14,
              lineHeight: 20,
              numberOfLines: 1,
              color: props.dimmed?.(entry.id) === true ? token('placeholder') : token('foreground'),
            }}
          >
            {entry.label}
          </Text>
          {props.trailing?.(entry.id) ?? null}
        </If>
        <If when={!entry.folder}>
          <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
            <FileTypeMark name={entry.id} />
          </View>
          <Text
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 14,
              lineHeight: 20,
              numberOfLines: 1,
              color: props.dimmed?.(entry.id) === true ? token('placeholder') : token('foreground'),
            }}
          >
            {entry.label}
          </Text>
          {props.trailing?.(entry.id) ?? null}
        </If>
      </View>
    )
  }
  return (
    <View
      class="group-hover:bg-file-tree-row-hover"
      style={{
        flex: 1,
        width: '100%',
        height: ROW_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingLeft: paddingStart(entry.depth, entry.folder, 'default'),
        paddingRight: 8,
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        ...(props.activeId === entry.id ? { backgroundColor: token('cp-hover') } : {}),
      }}
    >
      <Each of={guides} key={(index) => index}>
        {(index) => (
          <View
            style={{
              position: 'absolute',
              top: -2,
              height: ROW_HEIGHT + 2,
              left: 16 + index() * INDENT,
              width: hairline(),
              backgroundColor: token('guide-line'),
              opacity: props.guides ? 1 : 0,
              pointerEvents: 'none',
            }}
          />
        )}
      </Each>
      <If when={entry.folder}>
        <View
          class="group-aria-expanded:rotate-90"
          style={{
            width: 16,
            height: 16,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: 0.4,
          }}
        >
          <Icon name="ChevronRight" color={token('foreground')} />
        </View>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 17.6,
            fontWeight: '500',
            numberOfLines: 1,
            opacity: 0.7,
            color: token('foreground'),
          }}
        >
          {entry.label}
        </Text>
        {props.trailing?.(entry.id) ?? null}
      </If>
      <If when={!entry.folder}>
        <If when={entry.depth > 0}>
          <View style={{ width: 16, flexShrink: 0 }} />
        </If>
        <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
          <FileTypeMark name={entry.id} />
        </View>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            lineHeight: 16,
            numberOfLines: 1,
            color: token('foreground'),
            opacity: props.dimmed?.(entry.id) === true ? 0.5 : 1,
          }}
        >
          {entry.label}
        </Text>
        {props.trailing?.(entry.id) ?? null}
      </If>
    </View>
  )
}

export function FileTree(props: FileTreeProps) {
  const appearance = props.appearance ?? 'default'
  const itemClass =
    appearance === 'workspace'
      ? 'group w-full h-7 flex-col items-stretch rounded-md select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cp-accent corner-squircle'
      : 'group w-full h-7 flex-row items-center rounded-md select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cp-accent corner-squircle'
  return (
    <Tree
      testID={props.testID}
      ref={props.ref}
      items={props.items}
      expanded={props.expanded}
      defaultExpanded={props.defaultExpanded}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      class={props.class ?? 'flex-1 min-h-0 select-none'}
      listClass={props.listClass}
      itemClass={itemClass}
      renderItem={(entry) => (
        <RowContent
          entry={entry}
          appearance={appearance}
          activeId={props.activeId}
          guides={props.guides}
          dimmed={props.dimmed}
          trailing={props.trailing}
        />
      )}
      onExpandedChange={props.onExpandedChange}
      onSelectedChange={props.onSelectedChange}
      onExpand={props.onExpand}
      onAction={props.onAction}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
    />
  )
}
