import { type JSX, Scroll, type StyleProp, Text, View, type ViewStyle } from 'nsh'
import { Icon } from './icon'
import { AppMenu, AppMenuItem } from './menu'
import { Switch } from './switch'
import { color, hairline, points } from './theme'

/*
 * 设置页的排版词汇（照 design-system/settings.css）：
 * 内容 720 居中、28/32/56 内边距、19 号标题；页 24 间距；组 8 间距、卡 1px 边 + 10 圆角；
 * 行 11/14 内边距、标题 13/500、说明 11/1.4、控件右对齐。
 */

export interface SettingsContentProps {
  readonly title: string
  readonly testID?: string
  readonly children: JSX.Element
}

export function SettingsContent(props: SettingsContentProps) {
  return (
    <View testID={props.testID} style={{ flex: 1, minHeight: 0, backgroundColor: color('background') }}>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            width: '100%',
            maxWidth: 720,
            alignSelf: 'center',
            paddingTop: 28,
            paddingHorizontal: 32,
            paddingBottom: 56,
          }}
        >
          <Text
            style={{ fontSize: 19, lineHeight: 23.75, fontWeight: '640', color: color('foreground'), marginBottom: 22 }}
          >
            {props.title}
          </Text>
          {props.children}
        </View>
      </Scroll>
    </View>
  )
}

export function SettingsPage(props: { children: JSX.Element }) {
  return <View style={{ gap: 24 }}>{props.children}</View>
}

export function SettingsGroup(props: {
  title?: string
  headerAction?: JSX.Element
  /** 只要表头、不要卡面（如已归档的筛选组：内容自己铺开）。 */
  plain?: boolean
  children: JSX.Element
}) {
  return (
    <View style={{ gap: 8 }}>
      {props.title === undefined ? null : (
        <View
          style={{
            paddingRight: 15,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <Text
            style={{
              fontSize: 11,
              lineHeight: 15.4,
              fontWeight: '600',
              letterSpacing: 0.44,
              color: color('muted-foreground'),
            }}
          >
            {props.title.toUpperCase()}
          </Text>
          {props.headerAction}
        </View>
      )}
      {props.plain === true ? (
        props.children
      ) : (
        <View
          style={{
            borderWidth: hairline(),
            borderColor: color('settings-frame'),
            borderRadius: 10,
            backgroundColor: color('card'),
            overflow: 'hidden',
          }}
        >
          {props.children}
        </View>
      )}
    </View>
  )
}

export interface SettingsRowProps {
  readonly label: string
  readonly description?: string
  readonly warning?: string
  /** 卡里第二行之后的行画一条两侧内缩的分隔线。 */
  readonly divided?: boolean
  readonly children?: JSX.Element
}

export function SettingsRow(props: SettingsRowProps) {
  return (
    <View
      style={{
        position: 'relative',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        paddingVertical: 11,
        paddingHorizontal: 14,
      }}
    >
      {props.divided === true ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 14,
            right: 14,
            height: hairline(),
            backgroundColor: color('settings-divider'),
            pointerEvents: 'none',
          }}
        />
      ) : null}
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, lineHeight: 17.55, fontWeight: '500', color: color('foreground') }}>
          {props.label}
        </Text>
        {props.description === undefined ? null : (
          <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('muted-foreground') }}>{props.description}</Text>
        )}
        {props.warning === undefined ? null : (
          <Text style={{ fontSize: 11, lineHeight: 15.4, color: color('destructive') }}>{props.warning}</Text>
        )}
      </View>
      <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
        {props.children}
      </View>
    </View>
  )
}

export function ToggleRow(props: {
  readonly label: string
  readonly description?: string
  readonly checked: boolean
  readonly divided?: boolean
  readonly testID?: string
  readonly onChange: (checked: boolean) => void
}) {
  return (
    <SettingsRow label={props.label} description={props.description} divided={props.divided}>
      <Switch
        testID={props.testID}
        size="sm"
        value={props.checked}
        accessibilityLabel={props.label}
        onChange={props.onChange}
      />
    </SettingsRow>
  )
}

export interface SettingsSelectOption {
  readonly value: string
  readonly label: string
}

export function SettingsSelect(props: {
  readonly value: string
  readonly options: readonly SettingsSelectOption[]
  readonly accessibilityLabel: string
  readonly testID?: string
  /** 触发器的尺寸覆盖（默认 190×28；已归档的筛选下拉按原版自适应 88–190）。 */
  readonly style?: StyleProp<ViewStyle>
  readonly onChange: (value: string) => void
}) {
  const label = () => props.options.find((option) => option.value === props.value)?.label ?? props.value
  return (
    <AppMenu
      align="end"
      trigger={
        <View
          testID={props.testID}
          role="button"
          accessibilityLabel={props.accessibilityLabel}
          style={[
            {
              width: 190,
              height: 28,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              paddingLeft: 8,
              paddingRight: 4,
              borderWidth: 1,
              borderColor: color('input-border'),
              borderRadius: points('radius-md'),
              backgroundColor: color('input-surface'),
            },
            props.style,
          ]}
        >
          <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, numberOfLines: 1, color: color('foreground') }}>
            {label()}
          </Text>
          <Icon name="ChevronDown" color={color('muted-foreground')} size={14} />
        </View>
      }
    >
      <Each of={props.options} key={(option) => option.value}>
        {(option) => (
          <AppMenuItem checked={option().value === props.value} onSelect={() => props.onChange(option().value)}>
            <Text style={{ fontSize: 13, lineHeight: 18, color: color('foreground') }}>{option().label}</Text>
          </AppMenuItem>
        )}
      </Each>
    </AppMenu>
  )
}
