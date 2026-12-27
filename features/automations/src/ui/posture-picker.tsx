import { AppMenu, AppMenuItem, Icon, Pressable } from '@poietica/design-system'
import { signal, Text, token, View } from 'nsh'
import type { PostureView } from './automation-view'

interface PostureOption {
  readonly value: PostureView
  readonly title: string
  readonly pill: string
  readonly detail: string
  readonly alert: boolean
  readonly icon: 'Hand' | 'ShieldCheck' | 'ShieldAlert'
}

export const AUTOMATION_POSTURES: readonly PostureOption[] = [
  {
    value: 'ask',
    title: '每次询问',
    pill: '每次询问',
    detail: '编辑外部文件和使用互联网时始终询问',
    alert: false,
    icon: 'Hand',
  },
  {
    value: 'auto-edit',
    title: '自动编辑',
    pill: '自动编辑',
    detail: '仅对检测到的风险操作请求批准',
    alert: false,
    icon: 'ShieldCheck',
  },
  {
    value: 'full-access',
    title: '完全放行',
    pill: '完全放行',
    detail: '可不受限制地访问互联网和您电脑上的任何文件',
    alert: true,
    icon: 'ShieldAlert',
  },
]

export interface PosturePickerProps {
  readonly posture: PostureView
  readonly onChange: (posture: PostureView) => void
}

export function PosturePicker(props: PosturePickerProps) {
  const open = signal(false)
  const current = () => AUTOMATION_POSTURES.find((option) => option.value === props.posture) ?? AUTOMATION_POSTURES[0]

  return (
    <AppMenu
      testID="automation-posture"
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="top"
      align="start"
      offset={6}
      popupStyle={{ width: 336 }}
      trigger={
        <Pressable
          testID="automation-posture-trigger"
          accessibilityLabel="批准方式"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: token('cp-input-hover') }}
          style={{
            height: 26,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingLeft: 6,
            paddingRight: 10,
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
            backgroundColor: open() ? token('cp-input-hover') : 'transparent',
          }}
        >
          <Icon
            name={current()?.icon ?? 'ShieldAlert'}
            color={current()?.alert === true ? token('caution-ink') : token('muted-foreground')}
            size={14}
          />
          <Text
            style={{
              fontSize: 13,
              lineHeight: 13,
              color: current()?.alert === true ? token('caution-ink') : token('muted-foreground'),
            }}
          >
            {current()?.pill ?? ''}
          </Text>
        </Pressable>
      }
    >
      <Each of={AUTOMATION_POSTURES} key={(option) => option.value}>
        {(option) => (
          <AppMenuItem
            testID={`automation-posture-${option().value}`}
            role="menuitemradio"
            checked={option().value === props.posture}
            onSelect={() => {
              open.set(false)
              props.onChange(option().value)
            }}
          >
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon
                name={option().icon}
                color={option().alert ? token('caution-ink') : token('popup-icon')}
                size={16}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    color: option().alert ? token('caution-ink') : token('foreground'),
                  }}
                >
                  {option().title}
                </Text>
                <Text style={{ fontSize: 12, lineHeight: 16, color: token('cp-ink-subtle') }}>{option().detail}</Text>
              </View>
            </View>
          </AppMenuItem>
        )}
      </Each>
    </AppMenu>
  )
}
