import { type ContextMenuEntry, openContextMenu } from '@poietica/design-system'
import { Clipboard, type ContextMenuEvent, keymap } from 'nsh'
import { command, type RichEditorSession } from 'nsh/base'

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
  const items: ContextMenuEntry[] = []
  if (selected !== '') {
    items.push({
      id: 'cut',
      label: '剪切',
      shortcut: keymap.label('mod+x'),
      onSelect: () => {
        void Clipboard.writeText(selected)
        editor.run(command('deleteSelection'))
        onDone()
      },
    })
    items.push({
      id: 'copy',
      label: '复制',
      shortcut: keymap.label('mod+c'),
      onSelect: () => {
        void Clipboard.writeText(selected)
        onDone()
      },
    })
  }
  items.push({
    id: 'paste',
    label: '粘贴',
    shortcut: keymap.label('mod+v'),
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
      id: 'select-all',
      label: '全选',
      shortcut: keymap.label('mod+a'),
      onSelect: () => {
        editor.run(command('selectAll'))
        onDone()
      },
    })
  }
  openContextMenu(event.pagePosition.x, event.pagePosition.y, items)
}
