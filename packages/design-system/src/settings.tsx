import { type JSX, Scroll, type StyleProp, Text, token, View, type ViewStyle } from 'nsh'
import { Select } from 'nsh/base'
import { Button } from './button'
import { Icon } from './icon'
import { Switch } from './switch'
import { hairline } from './theme'

export interface SettingsContentProps {
  readonly title: string
  readonly testID?: string
  readonly overlay?: JSX.Element | undefined
  readonly children: JSX.Element
}

export function SettingsContent(props: SettingsContentProps) {
  return (
    <View
      testID={props.testID}
      style={{ position: 'relative', flex: 1, minHeight: 0, backgroundColor: token('background') }}
    >
      {props.overlay}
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
            style={{ fontSize: 19, lineHeight: 23.75, fontWeight: '640', color: token('foreground'), marginBottom: 22 }}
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
              color: token('muted-foreground'),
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
            borderColor: token('card-frame'),
            borderRadius: token('radius-lg'),
            borderCurve: 'continuous',
            backgroundColor: token('card'),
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
            backgroundColor: token('settings-divider'),
            pointerEvents: 'none',
          }}
        />
      ) : null}
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, lineHeight: 17.55, fontWeight: '500', color: token('foreground') }}>
          {props.label}
        </Text>
        {props.description === undefined ? null : (
          <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('muted-foreground') }}>{props.description}</Text>
        )}
        {props.warning === undefined ? null : (
          <Text style={{ fontSize: 11, lineHeight: 15.4, color: token('destructive') }}>{props.warning}</Text>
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
  readonly onChange: (event: { checked: boolean }) => void
}) {
  return (
    <SettingsRow label={props.label} description={props.description} divided={props.divided}>
      <Switch
        testID={props.testID}
        size="sm"
        checked={props.checked}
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
  readonly style?: StyleProp<ViewStyle>
  readonly onChange: (event: { value: string }) => void
}) {
  const label = () => props.options.find((option) => option.value === props.value)?.label ?? props.value
  return (
    <Select
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      items={props.options.map((option) => ({ value: option.value, title: option.label }))}
      value={props.value}
      onChange={(event) => {
        if (event.value !== null) props.onChange({ value: event.value })
      }}
      popupClass="shadow-md dark:shadow-md-dark"
      popupStyle={{
        minWidth: 190,
        maxWidth: 280,
        padding: 4,
        borderWidth: 1,
        borderColor: token('menu-border'),
        borderRadius: token('radius-md'),
        borderCurve: 'continuous',
        backgroundColor: token('menu'),
      }}
      listStyle={{ maxHeight: 256 }}
      itemClass="min-h-7 flex-row items-center gap-2 rounded px-2 py-1 text-foreground hover:bg-menu-hover focus:bg-menu-hover corner-squircle"
      itemStyle={{ fontSize: 13, lineHeight: 18 }}
      trigger={
        <Button
          variant="outline"
          class="h-7 w-47.5 justify-between gap-1.5 px-2 py-0 font-normal shadow-none dark:shadow-none"
          style={[
            {
              height: 28,
              paddingLeft: 8,
              paddingRight: 4,
              borderWidth: 1,
              borderColor: token('input-border'),
              borderRadius: token('radius-md'),
              borderCurve: 'continuous',
              backgroundColor: token('input-surface'),
            },
            props.style,
          ]}
        >
          <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, numberOfLines: 1, color: token('foreground') }}>
            {label()}
          </Text>
          <Icon name="ChevronDown" color={token('muted-foreground')} size={14} />
        </Button>
      }
    />
  )
}
