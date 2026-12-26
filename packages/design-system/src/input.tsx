import type { InputStyle, JSX, StyleProp } from 'nsh'
import { token, View } from 'nsh'
import { Input, type InputProps } from 'nsh/base'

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

export function TextField(props: TextFieldProps) {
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
          ref={props.inputRef}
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
          onChange={(event) => props.onChange?.(event.value)}
          onSubmit={() => props.onSubmit?.()}
          onFocus={props.onFocus}
          onBlur={props.onBlur}
          onKeyPress={props.onKeyPress}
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
  const bare = props.variant === 'bare'
  return (
    <Input
      ref={props.inputRef}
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
      onChange={(event) => props.onChange?.(event.value)}
      onSubmit={() => props.onSubmit?.()}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      onKeyPress={props.onKeyPress}
      onCompositionChange={props.onCompositionChange}
      style={[bare ? bareStyle() : outlinedStyle(), props.style]}
      focusStyle={props.focusStyle ?? (bare ? undefined : { borderColor: token('settings-input-focus') })}
      disabledStyle={{ opacity: 0.45 }}
    />
  )
}
