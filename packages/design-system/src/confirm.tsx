import type { JSX } from 'nsh'
import { Text, token, View } from 'nsh'
import { Button } from './button'
import { cn } from './cn'
import { AppDialog } from './dialog'

export interface ConfirmDialogProps {
  readonly open: boolean
  readonly title: string
  readonly description?: string
  readonly confirmLabel?: string
  readonly cancelLabel?: string
  readonly destructive?: boolean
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
      description={props.description}
      role="alertdialog"
      testID={props.testID}
      class="shadow-xl dark:shadow-xl-dark"
      style={{
        maxWidth: 448,
        padding: 20,
        gap: 20,
        borderWidth: 0,
        backgroundColor: token('popover'),
      }}
      onOpenChange={(event) => event.open === false && props.busy !== true && props.onClose()}
    >
      <View style={{ gap: 0 }}>
        <View style={{ gap: 0 }}>
          <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: '600', color: token('foreground') }}>
            {props.title}
          </Text>
          {props.description === undefined ? null : (
            <Text style={{ fontSize: 14, lineHeight: 24, marginTop: 10, color: token('muted-foreground') }}>
              {props.description}
            </Text>
          )}
          {props.children}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
          <Button
            variant="secondary"
            class="shadow-none dark:shadow-none"
            testID="confirm-cancel"
            disabled={props.busy === true}
            onPress={() => props.onClose()}
          >
            <Text>{props.cancelLabel ?? '取消'}</Text>
          </Button>
          <Button
            variant={props.destructive === true ? 'destructive' : 'default'}
            class={cn(
              'shadow-none dark:shadow-none',
              props.destructive === true &&
                'dark:bg-destructive-soft dark:text-destructive dark:hover:bg-destructive-soft-hover',
            )}
            testID="confirm-accept"
            busy={props.busy === true}
            disabled={props.busy === true}
            onPress={() => props.onConfirm()}
          >
            <Text>{props.busy === true ? '处理中…' : (props.confirmLabel ?? '确认')}</Text>
          </Button>
        </View>
      </View>
    </AppDialog>
  )
}
