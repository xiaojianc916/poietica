import { type JSX, Scroll, type StyleProp, Text, token, View, type ViewStyle } from 'nsh'
import { Select, Switch } from 'nsh-ui'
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
  return (
    <Select
      testID={props.testID}
      class="w-[190px]"
      style={props.style}
      size="sm"
      accessibilityLabel={props.accessibilityLabel}
      items={props.options.map((option) => ({ value: option.value, title: option.label }))}
      value={props.value}
      onChange={(event) => {
        if (event.value !== null) props.onChange({ value: event.value })
      }}
    />
  )
}
