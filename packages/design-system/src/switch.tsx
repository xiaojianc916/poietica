import { effect, reduceMotion, signal, token } from 'nsh'
import { Switch as BaseSwitch } from 'nsh/base'

export type SwitchSize = 'sm' | 'md'

interface SwitchDims {
  readonly width: number
  readonly height: number
  readonly thumb: number
  readonly pad: number
  readonly travel: number
}

const DIMS: Readonly<Record<SwitchSize, SwitchDims>> = {
  sm: { width: 32, height: 18, thumb: 14, pad: 2, travel: 14 },
  md: { width: 42, height: 24, thumb: 18, pad: 3, travel: 18 },
}

export interface SwitchProps {
  readonly value?: boolean
  readonly defaultValue?: boolean
  readonly disabled?: boolean
  readonly size?: SwitchSize
  readonly testID?: string
  readonly accessibilityLabel?: string
  readonly onChange?: (value: boolean) => void
}

export function Switch(props: SwitchProps) {
  const dims = DIMS[props.size ?? 'md']
  const checked = signal(props.value ?? props.defaultValue ?? false)

  effect(() => {
    if (props.value !== undefined && props.value !== checked()) checked.set(props.value)
  })

  return (
    <BaseSwitch
      testID={props.testID}
      checked={checked()}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      disabledStyle={{ opacity: 0.45 }}
      trackStyle={{
        width: dims.width,
        height: dims.height,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        padding: dims.pad,
        backgroundColor: checked() ? token('switch-checked') : token('input'),
      }}
      thumbStyle={{
        width: dims.thumb,
        height: dims.thumb,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        backgroundColor: token('switch-thumb'),
        translate: checked() ? dims.travel : 0,
        transitionProperty: 'transform',
        transitionDuration: reduceMotion() ? 0 : 140,
        transitionTimingFunction: 'ease-in-out',
      }}
      onChange={(event) => {
        if (props.value === undefined) checked.set(event.checked)
        props.onChange?.(event.checked)
      }}
    />
  )
}
