import { AppContextMenu, AppMenuItem } from '@poietica/design-system'
import { Clipboard, type JSX, keymap, Text, token, View } from 'nsh'
import { command, type RichEditorSession } from 'nsh/base'

export interface ComposerContextMenuProps {
  readonly editor: RichEditorSession
  readonly trigger: JSX.Element
  readonly onDone: () => void
}

function selectedTextOf(editor: RichEditorSession): string {
  const selection = editor.selection
  if (selection.type === 'all') return editor.textBetween()
  if (selection.type !== 'text') return ''
  const { anchor, head } = selection
  if (typeof anchor !== 'number' || typeof head !== 'number' || anchor === head) return ''
  return editor.textBetween(Math.min(anchor, head), Math.max(anchor, head))
}

export function ComposerContextMenu(props: ComposerContextMenuProps) {
  const editor = props.editor
  const finish = (action: () => void): void => {
    action()
    props.onDone()
  }
  const copy = (): void => {
    const text = selectedTextOf(editor)
    if (text !== '') void Clipboard.writeText(text)
  }
  const cut = (): void => {
    copy()
    editor.run(command('deleteSelection'))
  }
  const paste = (): void => {
    void Clipboard.readText().then((text) => {
      if (text !== '') editor.pasteText(text)
      props.onDone()
    })
  }
  const selectAll = (): void => {
    editor.run(command('selectAll'))
  }
  const hasSelection = (): boolean => selectedTextOf(editor) !== ''
  const canSelectAll = (): boolean => !editor.isEmpty && editor.selection.type !== 'all'
  return (
    <AppContextMenu trigger={props.trigger} popupStyle={{ width: 184, minWidth: 184 }} testID="composer-context-menu">
      {hasSelection() ? (
        <ContextMenuAction
          testID="composer-context-cut"
          label="剪切"
          shortcut={keymap.label('mod+x')}
          onSelect={() => finish(cut)}
        />
      ) : null}
      {hasSelection() ? (
        <ContextMenuAction
          testID="composer-context-copy"
          label="复制"
          shortcut={keymap.label('mod+c')}
          onSelect={() => finish(copy)}
        />
      ) : null}
      <ContextMenuAction
        testID="composer-context-paste"
        label="粘贴"
        shortcut={keymap.label('mod+v')}
        onSelect={() => finish(paste)}
      />
      {canSelectAll() ? (
        <ContextMenuAction
          testID="composer-context-select-all"
          label="全选"
          shortcut={keymap.label('mod+a')}
          onSelect={() => finish(selectAll)}
        />
      ) : null}
    </AppContextMenu>
  )
}

function ContextMenuAction(props: {
  readonly testID: string
  readonly label: string
  readonly shortcut: string
  readonly onSelect: () => void
}) {
  return (
    <AppMenuItem
      testID={props.testID}
      spacing={false}
      style={{ borderRadius: token('radius-md'), borderCurve: 'continuous' }}
      onSelect={props.onSelect}
    >
      <Text style={{ fontSize: 13, lineHeight: 18, color: token('foreground') }}>{props.label}</Text>
      <View style={{ flex: 1 }} />
      <Text style={{ fontSize: 12, lineHeight: 18, color: token('muted-foreground') }}>{props.shortcut}</Text>
    </AppMenuItem>
  )
}
