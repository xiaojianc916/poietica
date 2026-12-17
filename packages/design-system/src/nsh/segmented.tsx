import { colorScheme, signal, Text, View } from 'nsh'
import { color, shadow } from './theme'

export interface SegmentedOption<T extends string> {
  readonly value: T
  readonly label: string
}

export interface SegmentedProps<T extends string> {
  readonly options: readonly SegmentedOption<T>[]
  readonly value?: T
  readonly defaultValue?: T
  readonly testID?: string
  readonly accessibilityLabel?: string
  readonly tone?: 'default' | 'raised'
  readonly onChange?: (value: T) => void
}

export function Segmented<T extends string>(props: SegmentedProps<T>) {
  const held = signal<T>(props.value ?? props.defaultValue ?? props.options[0]?.value ?? ('' as T))
  const current = (): T => props.value ?? held()
  const choose = (value: T) => {
    if (props.value === undefined) held.set(value)
    props.onChange?.(value)
  }

  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      role="radiogroup"
      style={{
        flexDirection: 'row',
        alignSelf: 'flex-start',
        borderWidth: 3,
        borderColor: 'transparent',
        borderRadius: 999,
        backgroundColor: trackColor(props.tone),
      }}
    >
      <Each of={props.options} key={(option) => option.value}>
        {(option) => {
          const active = () => current() === option().value
          return (
            <View
              testID={props.testID === undefined ? undefined : `${props.testID}-${option().value}`}
              role="radio"
              accessibilityLabel={option().label}
              accessibilityState={{ selected: active() }}
              onPress={() => choose(option().value)}
              style={{
                paddingVertical: 5,
                paddingHorizontal: 12,
                borderRadius: 999,
                backgroundColor: active() ? thumbColor(props.tone) : 'transparent',
                boxShadow: active() ? shadow('sm') : undefined,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  color: active() ? color('foreground') : color('muted-foreground'),
                }}
              >
                {option().label}
              </Text>
            </View>
          )
        }}
      </Each>
    </View>
  )
}

function trackColor(tone: 'default' | 'raised' | undefined): string {
  if (colorScheme() === 'dark') return tone === 'raised' ? '#2e2e2e' : '#262626'
  return `color-mix(in oklab, ${color('divider')} 30%, ${color('card')})`
}

function thumbColor(tone: 'default' | 'raised' | undefined): string {
  if (colorScheme() === 'dark') return tone === 'raised' ? '#424242' : '#3a3a3a'
  return color('card')
}
