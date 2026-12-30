import type { ContextMenuEvent, InputStyle, JSX, StyleProp } from 'nsh'
import { Clipboard, effect } from 'nsh'
import { Menu, type MenuItem } from 'nsh/desktop'
import { Input, InputGroup, InputGroupAddon, type InputProps, type InputRef, Textarea, type TextareaRef } from 'nsh-ui'

type FieldRef = InputRef | TextareaRef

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
  selectTextOnFocus?: boolean
  submitBehavior?: InputProps['submitBehavior']
  leading?: JSX.Element
  style?: StyleProp<InputStyle>
  testID?: string
  accessibilityLabel?: string
  onChange?: (event: { value: string }) => void
  onSubmit?: () => void
  onFocus?: () => void
  onBlur?: () => void
  onKeyPress?: InputProps['onKeyPress']
  onCompositionChange?: (event: { composing: boolean; text: string }) => void
  onContentSizeChange?: (event: { size: { readonly width: number; readonly height: number } }) => void
}

const bareStyle = {
  paddingHorizontal: 0,
  paddingVertical: 0,
  borderWidth: 0,
  backgroundColor: 'transparent',
}

interface FieldMenuState {
  readonly ref: FieldRef
  readonly text: string
  readonly selectionStart: number
  readonly selectionEnd: number
  readonly editable: boolean
  readonly masked: boolean
}

function fieldContextMenuItems(state: FieldMenuState): MenuItem[] {
  const { ref, text, editable } = state
  const selected =
    state.masked || state.selectionEnd <= state.selectionStart
      ? ''
      : text.slice(state.selectionStart, state.selectionEnd)
  const items: MenuItem[] = []
  if (editable && selected !== '') {
    items.push({
      label: '剪切',
      shortcut: 'mod+x',
      onSelect: () => {
        void Clipboard.writeText(selected)
        ref.insertText('')
        ref.focus()
      },
    })
  }
  if (selected !== '') {
    items.push({
      label: '复制',
      shortcut: 'mod+c',
      onSelect: () => {
        void Clipboard.writeText(selected)
        if (editable) ref.focus()
      },
    })
  }
  if (editable) {
    items.push({
      label: '粘贴',
      shortcut: 'mod+v',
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
      label: '全选',
      shortcut: 'mod+a',
      onSelect: () => {
        ref.setSelection(0, text.length)
        ref.focus()
      },
    })
  }
  return items
}

export function TextField(props: TextFieldProps) {
  let input: FieldRef | null = null
  let text = props.value ?? props.defaultValue ?? ''
  let selectionStart = 0
  let selectionEnd = 0
  effect(() => {
    const value = props.value
    if (value !== undefined) text = value
  })
  const attach = (ref: FieldRef | null): void => {
    input = ref
    if (ref !== null) props.inputRef?.(ref)
  }
  const changeText = (value: string): void => {
    text = value
    props.onChange?.({ value })
  }
  const trackSelection = (event: { readonly start: number; readonly end: number }): void => {
    selectionStart = event.start
    selectionEnd = event.end
  }
  const openFieldMenu = (event: ContextMenuEvent): void => {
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
    void Menu.popup(items, event.pagePosition)
  }
  const bare = (): boolean => props.variant === 'bare'
  const common = {
    placeholder: props.placeholder,
    disabled: props.disabled,
    maxLength: props.maxLength,
    autoFocus: props.autoFocus,
    autoCorrect: false,
    testID: props.testID,
    accessibilityLabel: props.accessibilityLabel,
    onChange: (event: { value: string }) => changeText(event.value),
    onSelectionChange: trackSelection,
    onContextMenu: openFieldMenu,
    onSubmit: () => props.onSubmit?.(),
    onFocus: props.onFocus,
    onBlur: props.onBlur,
    onKeyPress: props.onKeyPress,
    onCompositionChange: props.onCompositionChange,
    onContentSizeChange: props.onContentSizeChange as unknown as InputProps['onContentSizeChange'],
  }
  if (props.leading !== undefined) {
    return (
      <InputGroup class="w-full">
        <InputGroupAddon>{props.leading}</InputGroupAddon>
        <Input {...common} ref={attach} value={props.value} defaultValue={props.defaultValue} style={props.style} />
      </InputGroup>
    )
  }
  if (props.multiline === true) {
    return (
      <Textarea
        {...common}
        ref={attach}
        value={props.value}
        defaultValue={props.defaultValue}
        variant={bare() ? 'unstyled' : 'default'}
        submitBehavior={props.submitBehavior}
        style={[bare() ? bareStyle : {}, props.style]}
      />
    )
  }
  return (
    <Input
      {...common}
      ref={attach}
      value={props.value}
      defaultValue={props.defaultValue}
      variant={bare() ? 'unstyled' : 'default'}
      masked={props.masked}
      selectTextOnFocus={props.selectTextOnFocus}
      submitBehavior={props.submitBehavior}
      style={[bare() ? bareStyle : {}, props.style]}
    />
  )
}
