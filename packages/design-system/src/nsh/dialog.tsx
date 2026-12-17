import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { Text, View } from 'nsh'
import { Dialog } from 'nsh/base'
import { Icon } from './icon'
import { color, points, shadow } from './theme'

export interface AppDialogProps {
  open: boolean
  onOpenChange?: (event: { open: boolean; reason: string }) => void
  title?: string
  headerTitle?: string | (() => string)
  headerExtra?: () => JSX.Element | null
  children?: JSX.Element
  footer?: JSX.Element
  showCloseButton?: boolean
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
              color: color('foreground'),
            }}
          >
            {typeof props.headerTitle === 'function' ? props.headerTitle() : props.headerTitle}
          </Text>
          <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {props.headerExtra?.() ?? null}
            {props.showCloseButton === false ? null : (
              <View
                role="button"
                accessibilityLabel="关闭"
                onPress={() => props.onOpenChange?.({ open: false, reason: 'close' })}
                hoverStyle={{ backgroundColor: color('control-hover') }}
                style={{ width: 24, height: 24, borderRadius: 8, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="X" color={color('muted-foreground')} size={16} />
              </View>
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
