import { type JSX, Text, token, View } from 'nsh'
import { Tree, type TreeEntry, type TreeItem, type TreeRef } from 'nsh-ui'
import { FileTypeMark } from './file-type-mark'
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

function RowContent(
  props: {
    readonly entry: TreeEntry
    readonly appearance: FileTreeAppearance
  } & Pick<FileTreeProps, 'dimmed' | 'trailing'>,
) {
  const entry = props.entry
  const dimmed = props.dimmed?.(entry.id) === true
  if (props.appearance === 'workspace') {
    return (
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <If when={!entry.folder}>
          <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
            <FileTypeMark name={entry.id} />
          </View>
        </If>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 14,
            lineHeight: 20,
            numberOfLines: 1,
            color: dimmed ? token('placeholder') : token('foreground'),
          }}
        >
          {entry.label}
        </Text>
        {props.trailing?.(entry.id) ?? null}
      </View>
    )
  }
  return (
    <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <If when={!entry.folder}>
        <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
          <FileTypeMark name={entry.id} />
        </View>
      </If>
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: entry.folder ? 13 : 12,
          lineHeight: entry.folder ? 17.6 : 16,
          fontWeight: entry.folder ? '500' : '400',
          numberOfLines: 1,
          opacity: entry.folder ? 0.7 : dimmed ? 0.5 : 1,
          color: token('foreground'),
        }}
      >
        {entry.label}
      </Text>
      {props.trailing?.(entry.id) ?? null}
    </View>
  )
}

export function FileTree(props: FileTreeProps) {
  const appearance = props.appearance ?? 'default'
  const itemClass =
    appearance === 'workspace'
      ? 'h-7 rounded-md select-none border-transparent enabled:hover:bg-dock-hover enabled:active:bg-dock-hover aria-selected:bg-transparent aria-selected:border-input-border-hover transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary corner-squircle'
      : 'h-7 rounded-md select-none enabled:hover:bg-file-tree-row-hover enabled:active:bg-file-tree-row-hover aria-selected:bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary corner-squircle'
  return (
    <Tree
      testID={props.testID}
      ref={props.ref}
      items={props.items}
      expanded={props.expanded}
      defaultExpanded={props.defaultExpanded}
      selected={props.selected}
      size="md"
      guides={props.guides}
      accessibilityLabel={props.accessibilityLabel}
      class={props.class ?? 'flex-1 min-h-0 select-none'}
      listClass={props.listClass}
      itemClass={itemClass}
      itemStyle={appearance === 'workspace' ? { borderWidth: hairline() } : undefined}
      renderItem={(entry) => (
        <RowContent entry={entry} appearance={appearance} dimmed={props.dimmed} trailing={props.trailing} />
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
