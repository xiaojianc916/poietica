import { AppMenu, AppMenuItem, color, Icon, points, raw } from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'
import type { SessionConfigControl } from './controls'

const ALERT_INK = '#e46620'

interface PostureOption {
  readonly value: string
  readonly title: string
  readonly pill: string
  readonly detail: string
  readonly alert: boolean
  readonly icon: Parameters<typeof Icon>[0]['name']
}

const POSTURES: readonly PostureOption[] = [
  {
    value: 'manual',
    title: '请求批准',
    detail: '编辑外部文件和使用互联网时始终询问',
    pill: '请求批准',
    alert: false,
    icon: 'Hand',
  },
  {
    value: 'yolo',
    title: '帮我批准',
    detail: '仅对检测到的风险操作请求批准',
    pill: '帮我批准',
    alert: false,
    icon: 'ShieldAlert',
  },
  {
    value: 'auto',
    title: '完全访问权限',
    detail: '可不受限制地访问互联网和您电脑上的任何文件',
    pill: '完全访问',
    alert: true,
    icon: 'ShieldCheck',
  },
]

export interface PermissionPickerProps {
  readonly controls: () => readonly SessionConfigControl[]
  readonly pending: () => boolean
  readonly onSelect: (controlId: string, value: string) => void
  readonly iconOnly?: boolean
}

export function PermissionPicker(props: PermissionPickerProps) {
  const control = () => props.controls().find((candidate) => candidate.purpose === 'permission')
  return <If when={control()}>{(held) => <PermissionMenu control={held} {...props} />}</If>
}

function PermissionMenu(props: PermissionPickerProps & { readonly control: () => SessionConfigControl }) {
  const open = signal(false)
  const available = () => {
    const choices = props.control().choices
    return POSTURES.filter((posture) => choices.some((choice) => choice.value === posture.value))
  }
  const current = () => available().find((posture) => posture.value === props.control().current) ?? available()[0]

  return (
    <AppMenu
      testID="composer-posture-menu"
      open={open()}
      onOpenChange={(event) => {
        if (props.pending()) return
        open.set(event.open)
      }}
      placement="top"
      offset={6}
      popupStyle={{
        width: 336,
        padding: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: color('menu-border'),
        backgroundColor: color('menu'),
        boxShadow: raw('shadow-md'),
      }}
      trigger={
        <View
          testID="composer-posture"
          role="button"
          accessibilityLabel="批准方式"
          accessibilityState={{ expanded: open(), disabled: props.pending() }}
          hoverStyle={{ backgroundColor: color('cp-input-hover') }}
          style={{
            height: points('cp-pill'),
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: points('cp-pill-gap'),
            paddingLeft: points('cp-pill-lead'),
            paddingRight: points('cp-pill-trail'),
            borderRadius: 999,
            backgroundColor: open() ? color('cp-input-hover') : 'transparent',
          }}
        >
          <Icon
            name={current()?.icon ?? 'ShieldAlert'}
            color={current()?.alert === true ? ALERT_INK : color('cp-ink-muted')}
          />
          {props.iconOnly === true ? null : (
            <Text
              testID="composer-posture-label"
              style={{
                fontSize: 13,
                lineHeight: 13,
                color: current()?.alert === true ? ALERT_INK : color('cp-ink-muted'),
              }}
            >
              {current()?.pill ?? ''}
            </Text>
          )}
        </View>
      }
    >
      <Each of={available()} key={(posture) => posture.value}>
        {(posture) => (
          <AppMenuItem
            testID={`posture-option-${posture().value}`}
            onSelect={() => {
              if (props.pending()) return
              if (posture().value !== props.control().current) props.onSelect(props.control().id, posture().value)
              open.set(false)
            }}
          >
            <PostureRow option={posture()} selected={posture().value === props.control().current} />
          </AppMenuItem>
        )}
      </Each>
    </AppMenu>
  )
}

function PostureRow(props: { readonly option: PostureOption; readonly selected: boolean }) {
  const ink = () => (props.option.alert ? ALERT_INK : color('foreground'))
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Icon name={props.option.icon} color={props.option.alert ? ALERT_INK : color('popup-icon')} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, color: ink() }}>{props.option.title}</Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: color('cp-ink-subtle') }}>{props.option.detail}</Text>
      </View>
      {props.selected ? <Icon name="Check" color={ink()} /> : null}
    </View>
  )
}
