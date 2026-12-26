import {
  Clipboard,
  type ContextMenuEvent,
  type JSX,
  keymap,
  Overlay,
  signal,
  Text,
  token,
  View,
  type ViewRef,
} from 'nsh'
import { Button, type TextViewRef } from 'nsh/base'

export interface ContextMenuEntry {
  readonly id: string
  readonly label: string
  readonly shortcut?: string
  readonly disabled?: boolean
  readonly destructive?: boolean
  readonly onSelect: () => void
}

interface ContextMenuRequest {
  readonly x: number
  readonly y: number
  readonly items: readonly ContextMenuEntry[]
}

const current = signal<ContextMenuRequest | null>(null)
let sequence = 0

export function openContextMenu(x: number, y: number, items: readonly ContextMenuEntry[]): void {
  if (items.length === 0) return
  sequence += 1
  current.set({ x, y, items })
}

export function closeContextMenu(): void {
  current.set(null)
}

export function ContextMenuHost(): JSX.Element {
  return (
    <If when={current()}>
      {(request) => (
        <Overlay
          anchor={{ x: request().x, y: request().y }}
          placement="bottom"
          align="start"
          offset={2}
          margin={8}
          onPressOutside={() => closeContextMenu()}
          onCancel={() => closeContextMenu()}
        >
          <View
            testID="app-context-menu"
            class="shadow-md dark:shadow-md-dark"
            style={{
              width: 184,
              padding: 4,
              borderRadius: token('radius-md'),
              borderCurve: 'continuous',
              borderWidth: 1,
              borderColor: token('menu-border'),
              backgroundColor: token('menu'),
            }}
          >
            <Each of={request().items} key={(item) => item.id}>
              {(item) => <ContextMenuRow item={item} />}
            </Each>
          </View>
        </Overlay>
      )}
    </If>
  )
}

function ContextMenuRow(props: { readonly item: () => ContextMenuEntry }) {
  const item = props.item
  return (
    <Button
      testID={`app-context-menu-${item().id}`}
      role="menuitem"
      accessibilityLabel={item().label}
      disabled={item().disabled === true}
      onPress={() => {
        if (item().disabled === true) return
        const select = item().onSelect
        closeContextMenu()
        select()
      }}
      hoverStyle={{
        backgroundColor: item().destructive === true ? token('destructive-soft') : token('menu-hover'),
      }}
      style={{
        minHeight: 28,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: token('radius-sm'),
        borderCurve: 'continuous',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        opacity: item().disabled === true ? 0.4 : 1,
      }}
    >
      <Text
        style={{
          fontSize: 13,
          lineHeight: 18,
          color: item().destructive === true ? token('destructive') : token('foreground'),
        }}
      >
        {item().label}
      </Text>
      {item().shortcut === undefined ? null : <View style={{ flex: 1 }} />}
      {item().shortcut === undefined ? null : (
        <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>{item().shortcut}</Text>
      )}
    </Button>
  )
}

export interface TextSelectionMenuBinding {
  readonly ref: (node: TextViewRef | null) => void
  readonly onContextMenu: (event: ContextMenuEvent) => void
}

export function textSelectionMenu(): TextSelectionMenuBinding {
  let view: TextViewRef | null = null
  return {
    ref: (node) => {
      view = node
    },
    onContextMenu: (event) => openTextSelectionMenu(event, view),
  }
}

export function openTextSelectionMenu(event: ContextMenuEvent, view: TextViewRef | null): void {
  if (view === null) return
  const { x, y } = event.pagePosition
  const seq = ++sequence
  void view
    .selectedText()
    .then((text) => {
      if (seq !== sequence) return
      openContextMenu(
        x,
        y,
        selectionMenuItems(text, () => view.node.selectAll()),
      )
    })
    .catch(() => undefined)
}

export interface SelectableAreaMenuBinding {
  readonly ref: (node: ViewRef | null) => void
  readonly onSelectionChange: (event: { readonly text: string }) => void
  readonly onContextMenu: (event: ContextMenuEvent) => void
}

export function selectableAreaMenu(): SelectableAreaMenuBinding {
  let view: ViewRef | null = null
  let selected = ''
  return {
    ref: (node) => {
      view = node
    },
    onSelectionChange: (event) => {
      selected = event.text
    },
    onContextMenu: (event) => {
      const { x, y } = event.pagePosition
      openContextMenu(
        x,
        y,
        selectionMenuItems(selected, () => view?.selectAll()),
      )
    },
  }
}

function selectionMenuItems(text: string, selectAll: () => void): ContextMenuEntry[] {
  const items: ContextMenuEntry[] = []
  if (text !== '') {
    items.push({
      id: 'copy',
      label: '复制',
      shortcut: keymap.label('mod+c'),
      onSelect: () => {
        void Clipboard.writeText(text)
      },
    })
  }
  items.push({
    id: 'select-all',
    label: '全选',
    shortcut: keymap.label('mod+a'),
    onSelect: selectAll,
  })
  return items
}
