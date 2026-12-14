import { AppMenu, AppMenuItem, color, Icon } from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'
import type { PostureView } from './automation-view'

/*
 * 自动化编辑器的批准方式：照 `ui/automation-composer.tsx` 的 POSTURE_OPTIONS 与
 * `permission-picker` 的观感（cp-pill 26 高、13 号字、告警档整颗染橙、弹层两行字 + 字形 + 勾）。
 *
 * 为什么不直接用 composer 的 PermissionPicker：那一枚的文案是会话的三档（请求批准 / 帮我批准 /
 * 完全访问权限），自动化的三档是产品自己的说法（每次询问 / 自动编辑 / 完全放行），两处不能互换。
 */

/** 需要提醒的那一档（完全放行）：橙色。 */
const ALERT_INK = '#e46620'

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
        <View
          testID="automation-posture-trigger"
          role="button"
          accessibilityLabel="批准方式"
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('cp-input-hover') }}
          style={{
            height: 26,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingLeft: 6,
            paddingRight: 10,
            borderRadius: 999,
            backgroundColor: open() ? color('cp-input-hover') : 'transparent',
          }}
        >
          <Icon
            name={current()?.icon ?? 'ShieldAlert'}
            color={current()?.alert === true ? ALERT_INK : color('cp-ink-muted')}
            size={14}
          />
          <Text
            style={{
              fontSize: 13,
              lineHeight: 13,
              color: current()?.alert === true ? ALERT_INK : color('cp-ink-muted'),
            }}
          >
            {current()?.pill ?? ''}
          </Text>
        </View>
      }
    >
      <Each of={AUTOMATION_POSTURES} key={(option) => option.value}>
        {(option) => (
          <AppMenuItem
            testID={`automation-posture-${option().value}`}
            checked={option().value === props.posture}
            onSelect={() => {
              open.set(false)
              props.onChange(option().value)
            }}
          >
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name={option().icon} color={option().alert ? ALERT_INK : color('popup-icon')} size={16} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    color: option().alert ? ALERT_INK : color('foreground'),
                  }}
                >
                  {option().title}
                </Text>
                <Text style={{ fontSize: 12, lineHeight: 16, color: color('cp-ink-subtle') }}>{option().detail}</Text>
              </View>
            </View>
          </AppMenuItem>
        )}
      </Each>
    </AppMenu>
  )
}
