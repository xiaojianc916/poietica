import type { JSX } from 'nsh'
import { Text, View } from 'nsh'
import { Button } from './button'
import { AppDialog } from './dialog'
import { color, shadow } from './theme'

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
  /** 操作在路上：两颗钮都置灰、不让人关掉弹窗。 */
  readonly busy?: boolean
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
      style={{
        maxWidth: 448,
        padding: 20,
        gap: 20,
        borderWidth: 0,
        backgroundColor: color('popover'),
        boxShadow: shadow('xl'),
      }}
      onOpenChange={(event) => event.open === false && props.busy !== true && props.onClose()}
    >
      <View style={{ gap: 0 }}>
        <View style={{ gap: 0 }}>
          <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '600', color: color('foreground') }}>
            {props.title}
          </Text>
          {props.description === undefined ? null : (
            <Text style={{ fontSize: 14, lineHeight: 24, marginTop: 10, color: color('muted-foreground') }}>
              {props.description}
            </Text>
          )}
          {props.children}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
          <Button
            variant="ghost"
            class="rounded-lg shadow-none"
            style={{ boxShadow: 'none' }}
            testID="confirm-cancel"
            disabled={props.busy === true}
            onPress={() => props.onClose()}
          >
            <Text>{props.cancelLabel ?? '取消'}</Text>
          </Button>
          <Button
            variant={props.destructive === true ? 'destructive' : 'default'}
            class="rounded-lg shadow-none"
            style={{ boxShadow: 'none' }}
            testID="confirm-accept"
            disabled={props.busy === true}
            onPress={() => props.onConfirm()}
          >
            <Text>{props.confirmLabel ?? '确认'}</Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  )
}
