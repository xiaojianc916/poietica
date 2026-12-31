import { Clipboard, type ContextMenuEvent } from 'nsh'
import { command, type RichEditorSession } from 'nsh/base'
import { Menu, type MenuItem } from 'nsh/desktop'

function selectedTextOf(editor: RichEditorSession): string {
  const selection = editor.selection
  if (selection.type === 'all') return editor.textBetween()
  if (selection.type !== 'text') return ''
  const { anchor, head } = selection
  if (typeof anchor !== 'number' || typeof head !== 'number' || anchor === head) return ''
  return editor.textBetween(Math.min(anchor, head), Math.max(anchor, head))
}

export function openComposerContextMenu(event: ContextMenuEvent, editor: RichEditorSession, onDone: () => void): void {
  const selected = selectedTextOf(editor)
  const items: MenuItem[] = []
  if (selected !== '') {
    items.push({
      label: '剪切',
      shortcut: 'mod+x',
      onSelect: () => {
        void Clipboard.writeText(selected)
        editor.run(command('deleteSelection'))
        onDone()
      },
    })
    items.push({
      label: '复制',
      shortcut: 'mod+c',
      onSelect: () => {
        void Clipboard.writeText(selected)
        onDone()
      },
    })
  }
  items.push({
    label: '粘贴',
    shortcut: 'mod+v',
    onSelect: () => {
      void Clipboard.readText()
        .then((text) => {
          if (text !== '') editor.pasteText(text)
          onDone()
        })
        .catch(() => undefined)
    },
  })
  if (!editor.isEmpty && editor.selection.type !== 'all') {
    items.push({
      label: '全选',
      shortcut: 'mod+a',
      onSelect: () => {
        editor.run(command('selectAll'))
        onDone()
      },
    })
  }
  void Menu.popup(items, event.pagePosition)
}
