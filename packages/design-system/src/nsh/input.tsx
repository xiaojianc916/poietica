import type { InputStyle, JSX, StyleProp } from 'nsh'
import { View } from 'nsh'
import { Input } from 'nsh/base'
import { color, points } from './theme'

/*
 * 输入框：设计系统 `.settings-input` 的几何与四态（底、框、悬停、聚焦）。
 * 单行/多行同一个组件；多行高度由调用方给（输入器会按内容自适应）。
 */

export interface TextFieldProps {
  /** 打开后要主动聚焦地址栏等场景：把底层 Input 的 ref 交出来（只需 focus）。 */
  inputRef?: (ref: { focus(): void }) => void
  value?: string
  defaultValue?: string
  placeholder?: string
  multiline?: boolean
  disabled?: boolean
  masked?: boolean
  maxLength?: number
  autoFocus?: boolean
  /** 输入框左侧的字形（搜索框的放大镜）；给了之后框与字共用一个带图标的容器（照 `.settings-input--with-icon`）。 */
  leading?: JSX.Element
  style?: StyleProp<InputStyle>
  testID?: string
  accessibilityLabel?: string
  onChange?: (value: string) => void
  onSubmit?: () => void
  onFocus?: () => void
  onBlur?: () => void
  onCompositionChange?: (event: { composing: boolean; text: string }) => void
}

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
          borderColor: color('settings-input-border'),
          borderRadius: points('radius-md'),
          backgroundColor: color('settings-input-surface'),
        }}
        focusWithinStyle={{ borderColor: color('settings-input-focus') }}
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
          testID={props.testID}
          accessibilityLabel={props.accessibilityLabel}
          onChange={(event) => props.onChange?.(event.value)}
          onSubmit={() => props.onSubmit?.()}
          onFocus={props.onFocus}
          onBlur={props.onBlur}
          style={[
            {
              flex: 1,
              minWidth: 0,
              paddingHorizontal: 0,
              paddingVertical: 7,
              borderWidth: 0,
              backgroundColor: 'transparent',
              color: color('foreground'),
              fontSize: 12,
              lineHeight: 16,
              placeholderColor: color('placeholder'),
              caretColor: color('foreground'),
              selectionColor: color('selection-background'),
            },
            props.style,
          ]}
          disabledStyle={{ opacity: 0.45 }}
        />
      </View>
    )
  }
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
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(event) => props.onChange?.(event.value)}
      onSubmit={() => props.onSubmit?.()}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      onCompositionChange={props.onCompositionChange}
      style={[
        {
          width: '100%',
          minHeight: 32,
          paddingHorizontal: 10,
          paddingVertical: 7,
          borderWidth: 1,
          borderColor: color('settings-input-border'),
          borderRadius: points('radius-md'),
          backgroundColor: color('settings-input-surface'),
          color: color('foreground'),
          fontSize: 12,
          lineHeight: 16,
          placeholderColor: color('placeholder'),
          caretColor: color('foreground'),
          selectionColor: color('selection-background'),
        },
        props.style,
      ]}
      focusStyle={{ borderColor: color('settings-input-focus') }}
      disabledStyle={{ opacity: 0.45 }}
    />
  )
}
