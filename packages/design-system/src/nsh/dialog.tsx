import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { Dialog } from 'nsh/base'
import { color, points, shadow } from './theme'

/*
 * 对话框：遮罩 black/24、卡 16pt 圆角、1px 线、popover 实底、16 内边距、shadow md。
 * 行为（焦点圈定、Escape、遮罩点击）交给 nsh/base 的 Dialog。
 */

export interface AppDialogProps {
  open: boolean
  onOpenChange?: (event: { open: boolean; reason: string }) => void
  title?: string
  children?: JSX.Element
  style?: StyleProp<ViewStyle>
  testID?: string
  closeOnBackdropPress?: boolean
}

export function AppDialog(props: AppDialogProps) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(event) => props.onOpenChange?.(event)}
      accessibilityLabel={props.title}
      animation="fade"
      closeOnBackdropPress={props.closeOnBackdropPress}
      testID={props.testID}
      backdropStyle={{ backgroundColor: 'rgba(0, 0, 0, 0.24)' }}
      style={[
        {
          margin: 'auto',
          width: '100%',
          maxWidth: 512,
          padding: 16,
          gap: 16,
          borderWidth: 1,
          borderColor: color('border'),
          borderRadius: points('radius-2xl'),
          backgroundColor: color('popover'),
          boxShadow: shadow('md'),
        },
        props.style,
      ]}
    >
      {props.children}
    </Dialog>
  )
}
