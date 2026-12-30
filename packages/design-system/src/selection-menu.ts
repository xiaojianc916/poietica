import type { TextViewMenuItem, TextViewRef } from 'nsh/base'
import type { MenuItem } from 'nsh/desktop'

export const SELECTION_CONTEXT_MENU: MenuItem[] = [
  { role: 'copy', label: '复制' },
  { role: 'selectAll', label: '全选' },
]

const TEXT_VIEW_CONTEXT_MENU: TextViewMenuItem[] = [
  { id: 'copy', label: '复制' },
  { id: 'selectAll', label: '全选' },
]

export interface TextSelectionMenuBinding {
  readonly ref: (node: TextViewRef | null) => void
  readonly contextMenu: TextViewMenuItem[]
  readonly onContextMenuSelect: (event: { readonly id: string }) => void
}

export function textSelectionMenu(): TextSelectionMenuBinding {
  let view: TextViewRef | null = null
  return {
    ref: (node) => {
      view = node
    },
    contextMenu: TEXT_VIEW_CONTEXT_MENU,
    onContextMenuSelect: (event) => {
      if (event.id === 'selectAll') view?.node.selectAll()
    },
  }
}
