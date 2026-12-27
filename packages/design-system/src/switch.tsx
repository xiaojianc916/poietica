import { linkedSignal, reduceMotion, token } from 'nsh'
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
  readonly checked?: boolean
  readonly defaultChecked?: boolean
  readonly disabled?: boolean
  readonly size?: SwitchSize
  readonly testID?: string
  readonly accessibilityLabel?: string
  readonly onChange?: (event: { checked: boolean }) => void
}

export function Switch(props: SwitchProps) {
  const dims = (): SwitchDims => DIMS[props.size ?? 'md']
  const current = linkedSignal<boolean>(() => props.checked ?? props.defaultChecked ?? false)

  return (
    <BaseSwitch
      testID={props.testID}
      checked={current()}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      class="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      disabledStyle={{ opacity: 0.45 }}
      trackStyle={{
        width: dims().width,
        height: dims().height,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        padding: dims().pad,
        backgroundColor: current() ? token('switch-checked') : token('input'),
      }}
      thumbStyle={{
        width: dims().thumb,
        height: dims().thumb,
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
        backgroundColor: token('switch-thumb'),
        translate: current() ? dims().travel : 0,
        transitionProperty: 'transform',
        transitionDuration: reduceMotion() ? 0 : 140,
        transitionTimingFunction: 'ease-in-out',
      }}
      onChange={(event) => {
        if (props.checked === undefined) current.set(event.checked)
        props.onChange?.({ checked: event.checked })
      }}
    />
  )
}
