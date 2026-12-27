import type { ContextMenuEvent, InputRef, InputStyle, JSX, StyleProp } from 'nsh'
import { Clipboard, effect, keymap, token, View } from 'nsh'
import { Input, type InputProps } from 'nsh/base'
import { type ContextMenuEntry, openContextMenu } from './context-menu'

export interface TextFieldProps {
  variant?: 'outlined' | 'bare'
  inputRef?: (ref: { focus(): void; blur(): void }) => void
  value?: string
  defaultValue?: string
  placeholder?: string
  multiline?: boolean
  disabled?: boolean
  masked?: boolean
  maxLength?: number
  autoFocus?: boolean
  selectTextOnFocus?: InputProps['selectTextOnFocus']
  submitBehavior?: InputProps['submitBehavior']
  leading?: JSX.Element
  style?: StyleProp<InputStyle>
  focusStyle?: InputProps['focusStyle']
  testID?: string
  accessibilityLabel?: string
  onChange?: (value: string) => void
  onSubmit?: () => void
  onFocus?: () => void
  onBlur?: () => void
  onKeyPress?: InputProps['onKeyPress']
  onCompositionChange?: (event: { composing: boolean; text: string }) => void
  onContentSizeChange?: InputProps['onContentSizeChange']
}

const bareStyle = (): InputStyle => ({
  paddingHorizontal: 0,
  paddingVertical: 0,
  borderWidth: 0,
  backgroundColor: 'transparent',
  color: token('foreground'),
  placeholderColor: token('placeholder'),
  caretColor: token('foreground'),
  selectionColor: token('selection-background'),
})

const outlinedStyle = (): InputStyle => ({
  width: '100%',
  minHeight: 32,
  paddingHorizontal: 10,
  paddingVertical: 7,
  borderWidth: 1,
  borderColor: token('settings-input-border'),
  borderRadius: token('radius-md'),
  borderCurve: 'continuous',
  backgroundColor: token('settings-input-surface'),
  color: token('foreground'),
  fontSize: 12,
  lineHeight: 16,
  placeholderColor: token('placeholder'),
  caretColor: token('foreground'),
  selectionColor: token('selection-background'),
})

interface FieldMenuState {
  readonly ref: InputRef
  readonly text: string
  readonly selectionStart: number
  readonly selectionEnd: number
  readonly editable: boolean
  readonly masked: boolean
}

function fieldContextMenuItems(state: FieldMenuState): ContextMenuEntry[] {
  const { ref, text, editable } = state
  const selected =
    state.masked || state.selectionEnd <= state.selectionStart
      ? ''
      : text.slice(state.selectionStart, state.selectionEnd)
  const items: ContextMenuEntry[] = []
  if (editable && selected !== '') {
    items.push({
      id: 'cut',
      label: '剪切',
      shortcut: keymap.label('mod+x'),
      onSelect: () => {
        void Clipboard.writeText(selected)
        ref.insertText('')
        ref.focus()
      },
    })
  }
  if (selected !== '') {
    items.push({
      id: 'copy',
      label: '复制',
      shortcut: keymap.label('mod+c'),
      onSelect: () => {
        void Clipboard.writeText(selected)
        if (editable) ref.focus()
      },
    })
  }
  if (editable) {
    items.push({
      id: 'paste',
      label: '粘贴',
      shortcut: keymap.label('mod+v'),
      onSelect: () => {
        void Clipboard.readText()
          .then((clip) => {
            if (clip !== '') ref.insertText(clip)
            ref.focus()
          })
          .catch(() => undefined)
      },
    })
  }
  if (editable && text !== '' && !(state.selectionStart === 0 && state.selectionEnd === text.length)) {
    items.push({
      id: 'select-all',
      label: '全选',
      shortcut: keymap.label('mod+a'),
      onSelect: () => {
        ref.setSelection(0, text.length)
        ref.focus()
      },
    })
  }
  return items
}

export function TextField(props: TextFieldProps) {
  let input: InputRef | null = null
  let text = props.value ?? props.defaultValue ?? ''
  let selectionStart = 0
  let selectionEnd = 0
  effect(() => {
    const value = props.value
    if (value !== undefined) text = value
  })
  const attach = (ref: InputRef | null): void => {
    input = ref
    if (ref !== null) props.inputRef?.(ref)
  }
  const handleChange = (value: string): void => {
    text = value
    props.onChange?.(value)
  }
  const handleSelectionChange = (event: { readonly start: number; readonly end: number }): void => {
    selectionStart = event.start
    selectionEnd = event.end
  }
  const handleContextMenu = (event: ContextMenuEvent): void => {
    const ref = input
    if (ref === null) return
    const items = fieldContextMenuItems({
      ref,
      text,
      selectionStart,
      selectionEnd,
      editable: props.disabled !== true,
      masked: props.masked === true,
    })
    openContextMenu(event.pagePosition.x, event.pagePosition.y, items)
  }
  if (props.leading !== undefined) {
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          minHeight: 32,
          paddingHorizontal: 10,
          borderWidth: 1,
          borderColor: token('settings-input-border'),
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
          backgroundColor: token('settings-input-surface'),
        }}
        focusWithinStyle={{ borderColor: token('settings-input-focus') }}
      >
        {props.leading}
        <Input
          ref={attach}
          value={props.value}
          defaultValue={props.defaultValue}
          placeholder={props.placeholder}
          disabled={props.disabled}
          maxLength={props.maxLength}
          autoFocus={props.autoFocus}
          autoCorrect={false}
          selectTextOnFocus={props.selectTextOnFocus}
          submitBehavior={props.submitBehavior}
          testID={props.testID}
          accessibilityLabel={props.accessibilityLabel}
          onChange={(event) => handleChange(event.value)}
          onSelectionChange={handleSelectionChange}
          onContextMenu={handleContextMenu}
          onSubmit={() => props.onSubmit?.()}
          onFocus={props.onFocus}
          onBlur={props.onBlur}
          onKeyPress={props.onKeyPress}
          onContentSizeChange={props.onContentSizeChange}
          style={[
            {
              flex: 1,
              minWidth: 0,
              paddingHorizontal: 0,
              paddingVertical: 7,
              borderWidth: 0,
              backgroundColor: 'transparent',
              color: token('foreground'),
              fontSize: 12,
              lineHeight: 16,
              placeholderColor: token('placeholder'),
              caretColor: token('foreground'),
              selectionColor: token('selection-background'),
            },
            props.style,
          ]}
          disabledStyle={{ opacity: 0.45 }}
        />
      </View>
    )
  }
  const bare = (): boolean => props.variant === 'bare'
  return (
    <Input
      ref={attach}
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      multiline={props.multiline}
      disabled={props.disabled}
      masked={props.masked}
      maxLength={props.maxLength}
      autoFocus={props.autoFocus}
      autoCorrect={false}
      selectTextOnFocus={props.selectTextOnFocus}
      submitBehavior={props.submitBehavior}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(event) => handleChange(event.value)}
      onSelectionChange={handleSelectionChange}
      onContextMenu={handleContextMenu}
      onSubmit={() => props.onSubmit?.()}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      onKeyPress={props.onKeyPress}
      onCompositionChange={props.onCompositionChange}
      onContentSizeChange={props.onContentSizeChange}
      style={[bare() ? bareStyle() : outlinedStyle(), props.style]}
      focusStyle={props.focusStyle ?? (bare() ? undefined : { borderColor: token('settings-input-focus') })}
      disabledStyle={{ opacity: 0.45 }}
    />
  )
}
