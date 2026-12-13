import type { JSX } from 'nsh'
import { Text, View } from 'nsh'
import { Button } from './button'
import { AppDialog } from './dialog'
import { color } from './theme'

/*
 * 确认框：标题 + 一句说明 + 取消/确认；确认可标记为危险动作（红按钮）。
 * 行为复用 AppDialog（焦点圈定、Escape、遮罩关）。
 */

export interface ConfirmDialogProps {
  readonly open: boolean
  readonly title: string
  readonly description?: string
  readonly confirmLabel?: string
  readonly cancelLabel?: string
  readonly destructive?: boolean
  readonly testID?: string
  readonly onConfirm: () => void
  readonly onClose: () => void
  readonly children?: JSX.Element
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  return (
    <AppDialog
      open={props.open}
      title={props.title}
      testID={props.testID}
      onOpenChange={(event) => event.open === false && props.onClose()}
    >
      <View style={{ gap: 12 }}>
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '600', color: color('foreground') }}>
            {props.title}
          </Text>
          {props.description === undefined ? null : (
            <Text style={{ fontSize: 13, lineHeight: 20, color: color('muted-foreground') }}>{props.description}</Text>
          )}
          {props.children}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" size="sm" testID="confirm-cancel" onPress={() => props.onClose()}>
            <Text>{props.cancelLabel ?? '取消'}</Text>
          </Button>
          <Button
            variant={props.destructive === true ? 'destructive' : 'default'}
            size="sm"
            testID="confirm-accept"
            onPress={() => props.onConfirm()}
          >
            <Text>{props.confirmLabel ?? '确认'}</Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  )
}
