import { AppMenu, AppMenuItem, color, Icon, points, raw } from '@poietica/design-system/nsh'
import { signal, Text, View } from 'nsh'
import type { SessionConfigControl } from './controls'

/*
 * 批准方式胶囊与弹层。几何照 DOM 版 permission-picker.css 与 session-controls.css 的弹层：
 *
 *   胶囊   cp-pill（26）高、cp-pill-lead（6）/cp-pill-trail（10）左右、cp-pill-gap（6）、13 号字、
 *          静息透明、悬停 / 展开 cp-input-hover；橙色告警那一档（完全访问）字形与字都染橙
 *   弹层   21rem 宽、8 圆角、1px 菜单线、实色菜单底、shadow md；行两行字（名 + 说明）+ 字形 + 勾，
 *          危险档整行一色橙、图标跟随行色
 *
 * 档位是产品封闭取值域（manual / yolo / auto）与 agent 可选值的交集；字形按产品档位取，不按引擎 id。
 *
 * 组件只跑一次：`controls()` 在首帧可能是空表（Core 还没就绪），所以「有没有这一格」由外层
 * <If> 判、菜单体在绑定里读 `control()` —— 不能在函数体里 `if (control === undefined) return null`，
 * 那会把整颗胶囊冻在「不存在」上。
 */

/** 需要提醒的那一档（完全访问）：橙色。 */
const ALERT_INK = '#e46620'

interface PostureOption {
  readonly value: string
  readonly title: string
  /** 胶囊上的短名。 */
  readonly pill: string
  readonly detail: string
  readonly alert: boolean
  readonly icon: Parameters<typeof Icon>[0]['name']
}

/* 产品档位 → 字形 + 文案。agent 报了但不在表里的档位不画。 */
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
  /** 只画字形，不画档位名（辅助对话那一栏最窄只有 320）。 */
  readonly iconOnly?: boolean
}

export function PermissionPicker(props: PermissionPickerProps) {
  const control = () => props.controls().find((candidate) => candidate.purpose === 'permission')
  return <If when={control()}>{(held) => <PermissionMenu control={held} {...props} />}</If>
}

function PermissionMenu(props: PermissionPickerProps & { readonly control: () => SessionConfigControl }) {
  const open = signal(false)
  /* 档位是产品封闭取值域与 agent 可选值的交集。 */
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

/* 两行字（名 + 说明）+ 字形 + 勾：字形跨两行、勾贴右端。 */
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
