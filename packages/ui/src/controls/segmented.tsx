import { type JSX, token } from 'nsh'
import { ToggleGroup, ToggleGroupItem } from 'nsh-ui'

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
    <ToggleGroup
      testID={props.testID}
      variant="outline"
      size="sm"
      accessibilityLabel={props.accessibilityLabel}
      value={[props.value]}
      onChange={({ value }) => {
        const next = value[0]
        if (next !== undefined) props.onChange?.({ value: next as T })
      }}
      class="self-start rounded-full bg-toggle-outline p-0.75"
      style={{ borderRadius: token('radius-full'), borderCurve: 'circular' }}
    >
      <Each of={props.options} key={(option) => option.value}>
        {(option) => (
          <ToggleGroupItem
            value={option().value}
            testID={
              props.itemTestID?.(option().value) ??
              (props.testID === undefined ? undefined : `${props.testID}-${option().value}`)
            }
            class="rounded-full"
            labelClass="text-xs font-normal"
          >
            {option().label}
          </ToggleGroupItem>
        )}
      </Each>
    </ToggleGroup>
  )
}
