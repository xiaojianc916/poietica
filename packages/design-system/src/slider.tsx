import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { token } from 'nsh'
import { Slider as BaseSlider } from 'nsh/base'

export interface SliderProps {
  readonly value?: number
  readonly defaultValue?: number
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly disabled?: boolean
  readonly accessibilityLabel?: string
  readonly testID?: string
  readonly style?: StyleProp<ViewStyle>
  readonly onChange?: (event: { value: number }) => void
}

export function Slider(props: SliderProps): JSX.Element {
  return (
    <BaseSlider
      testID={props.testID}
      value={props.value}
      defaultValue={props.defaultValue}
      min={props.min}
      max={props.max}
      step={props.step}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      style={[{ height: 24 }, props.style]}
      trackStyle={{ height: 24, justifyContent: 'center' }}
      indicatorStyle={{
        height: 4,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        backgroundColor: token('muted'),
      }}
      rangeStyle={{
        height: 4,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        backgroundColor: token('primary'),
      }}
      thumbClass="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      thumbStyle={{
        width: 14,
        height: 14,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        backgroundColor: token('primary'),
      }}
      onChange={(event) => {
        if (typeof event.value === 'number') props.onChange?.({ value: event.value })
      }}
    />
  )
}
