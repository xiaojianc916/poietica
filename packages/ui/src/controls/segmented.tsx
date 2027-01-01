import type { JSX } from 'nsh'
import { Tabs, TabsList, TabsTrigger } from 'nsh-ui'

export interface SegmentedOption<T extends string> {
  readonly value: T
  readonly label: string
}

export interface SegmentedProps<T extends string> {
  readonly options: readonly SegmentedOption<T>[]
  readonly value: T
  readonly testID?: string
  readonly accessibilityLabel?: string
  readonly itemTestID?: (value: T) => string | undefined
  readonly onChange?: (event: { value: T }) => void
}

export function Segmented<T extends string>(props: SegmentedProps<T>): JSX.Element {
  return (
    <Tabs
      testID={props.testID}
      value={props.value}
      onChange={({ value }) => props.onChange?.({ value: value as T })}
      class="self-start"
    >
      <TabsList
        variant="default"
        size="sm"
        role="radiogroup"
        accessibilityLabel={props.accessibilityLabel}
        style={{ borderCurve: 'circular' }}
      >
        <Each of={props.options} key={(option) => option.value}>
          {(option) => (
            <TabsTrigger
              value={option().value}
              testID={
                props.itemTestID?.(option().value) ??
                (props.testID === undefined ? undefined : `${props.testID}-${option().value}`)
              }
              labelClass="text-xs font-normal"
            >
              {option().label}
            </TabsTrigger>
          )}
        </Each>
      </TabsList>
    </Tabs>
  )
}
