import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { Text, token, View } from 'nsh'
import { Dialog } from 'nsh/base'
import { IconButton } from './button'
import { cn } from './cn'
import { Icon } from './icon'

export interface AppDialogProps {
  open: boolean
  onOpenChange?: (event: { open: boolean; reason: string }) => void
  title?: string
  description?: string
  role?: 'dialog' | 'alertdialog'
  headerTitle?: string | (() => string)
  headerExtra?: () => JSX.Element | null
  children?: JSX.Element
  footer?: JSX.Element
  showCloseButton?: boolean
  class?: string
  style?: StyleProp<ViewStyle>
  testID?: string
  closeOnBackdropPress?: boolean
  backdropStyle?: StyleProp<ViewStyle>
}

export function AppDialog(props: AppDialogProps) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(event) => props.onOpenChange?.(event)}
      accessibilityLabel={props.title}
      accessibilityDescription={props.description}
      role={props.role}
      animation="fade"
      closeOnBackdropPress={props.closeOnBackdropPress}
      testID={props.testID}
      class={cn('shadow-md dark:shadow-md-dark', props.class)}
      backdropStyle={[{ backgroundColor: token('overlay-backdrop') }, props.backdropStyle]}
      style={[
        {
          margin: 'auto',
          width: '100%',
          maxWidth: 512,
          padding: 16,
          gap: 16,
          borderWidth: 1,
          borderColor: token('divider'),
          borderRadius: token('radius-2xl'),
          borderCurve: 'continuous',
          backgroundColor: token('popover'),
        },
        props.style,
      ]}
    >
      {props.headerTitle === undefined ? null : (
        <View
          style={{
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <Text
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 14,
              lineHeight: 22.75,
              fontWeight: '500',
              color: token('foreground'),
            }}
          >
            {typeof props.headerTitle === 'function' ? props.headerTitle() : props.headerTitle}
          </Text>
          <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {props.headerExtra?.() ?? null}
            {props.showCloseButton === false ? null : (
              <IconButton
                label="关闭"
                size="xs"
                class="size-6 p-0 hover:bg-control-hover"
                onPress={() => props.onOpenChange?.({ open: false, reason: 'close' })}
              >
                <Icon name="X" color={token('muted-foreground')} size={16} />
              </IconButton>
            )}
          </View>
        </View>
      )}
      {props.children}
      {props.footer === undefined ? null : (
        <View style={{ flexShrink: 0, flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>{props.footer}</View>
      )}
    </Dialog>
  )
}
