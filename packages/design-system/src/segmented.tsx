import { signal, Text } from 'nsh'
import { Tab, Tabs } from 'nsh/base'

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
  readonly onChange?: (event: { value: T }) => void
}

export function Segmented<T extends string>(props: SegmentedProps<T>) {
  const held = signal<T>(props.value ?? props.defaultValue ?? props.options[0]?.value ?? ('' as T))
  const current = (): T => props.value ?? held()
  const choose = (value: T) => {
    if (props.value === undefined) held.set(value)
    props.onChange?.({ value })
  }

  return (
    <Tabs
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      class={
        props.tone === 'raised'
          ? 'flex-row self-start rounded-full bg-segmented-track-raised p-0.75 corner-round'
          : 'flex-row self-start rounded-full bg-segmented-track p-0.75 corner-round'
      }
      indicatorClass={
        props.tone === 'raised'
          ? 'inset-y-0.75 rounded-full bg-segmented-thumb-raised shadow-sm dark:shadow-sm-dark corner-round'
          : 'inset-y-0.75 rounded-full bg-segmented-thumb shadow-sm dark:shadow-sm-dark corner-round'
      }
    >
      <Each of={props.options} key={(option) => option.value}>
        {(option) => (
          <Tab
            testID={props.testID === undefined ? undefined : `${props.testID}-${option().value}`}
            accessibilityLabel={option().label}
            selected={current() === option().value}
            onPress={() => choose(option().value)}
            class="group rounded-full px-3 py-1.25 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring corner-round"
          >
            <Text class="text-xs text-muted-foreground group-selected:text-foreground">{option().label}</Text>
          </Tab>
        )}
      </Each>
    </Tabs>
  )
}
