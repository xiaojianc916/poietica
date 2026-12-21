import type { JSX } from 'nsh'
import { Scroll, Text, token, View } from 'nsh'

export interface PageProps {
  readonly title: string
  readonly subtitle?: string
  readonly testID?: string
  readonly actions?: JSX.Element
  readonly children: JSX.Element
}

export function Page(props: PageProps) {
  return (
    <View testID={props.testID ?? 'page'} style={{ flex: 1, minHeight: 0, backgroundColor: token('cp-ground') }}>
      <View
        style={{
          height: token('cp-control') + 8,
          flexShrink: 0,
          flexDirection: 'row',
          alignItems: 'flex-end',
          paddingHorizontal: 24,
        }}
      >
        <View style={{ height: token('cp-control'), flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '600', color: token('cp-ink') }}>{props.title}</Text>
          {props.subtitle === undefined ? null : (
            <Text style={{ fontSize: 12, lineHeight: 20, color: token('muted-foreground') }}>{props.subtitle}</Text>
          )}
        </View>
        <View style={{ flex: 1 }} />
        {props.actions}
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            width: '100%',
            maxWidth: 768,
            alignSelf: 'center',
            paddingHorizontal: 24,
            paddingTop: 16,
            paddingBottom: 32,
            gap: 20,
          }}
        >
          {props.children}
        </View>
      </Scroll>
    </View>
  )
}

export interface SectionProps {
  readonly title?: string
  readonly children: JSX.Element
}

export function Section(props: SectionProps) {
  return (
    <View style={{ gap: 8 }}>
      {props.title === undefined ? null : (
        <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '500', color: token('muted-foreground') }}>
          {props.title}
        </Text>
      )}
      <View
        style={{
          borderWidth: 1,
          borderColor: token('border'),
          borderRadius: token('radius-lg'),
          borderCurve: 'continuous',
          backgroundColor: token('card'),
          overflow: 'hidden',
        }}
      >
        {props.children}
      </View>
    </View>
  )
}

export interface SettingRowProps {
  readonly title: string
  readonly description?: string
  readonly last?: boolean
  readonly children?: JSX.Element
}

export function SettingRow(props: SettingRowProps) {
  return (
    <View
      style={{
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderBottomWidth: props.last === true ? 0 : 1,
        borderBottomColor: token('cp-hairline'),
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 13, lineHeight: 18, color: token('foreground') }}>{props.title}</Text>
        {props.description === undefined ? null : (
          <Text style={{ fontSize: 12, lineHeight: 16, color: token('muted-foreground') }}>{props.description}</Text>
        )}
      </View>
      {props.children}
    </View>
  )
}
