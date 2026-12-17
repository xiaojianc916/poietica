import { Animated, createAnimatedValue, Easing, effect, signal, View } from 'nsh'
import { color } from './theme'

export type SwitchSize = 'sm' | 'md'

interface SwitchDims {
  readonly width: number
  readonly height: number
  readonly thumb: number
  readonly pad: number
}

const DIMS: Readonly<Record<SwitchSize, SwitchDims>> = {
  sm: { width: 32, height: 18, thumb: 14, pad: 2 },
  md: { width: 42, height: 24, thumb: 18, pad: 3 },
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
  const travel = () => (checked() ? dims.width - dims.thumb - dims.pad : dims.pad)
  const offset = createAnimatedValue(travel())

  effect(() => {
    if (props.value !== undefined && props.value !== checked()) checked.set(props.value)
  })
  effect(() => {
    const animation = Animated.timing(offset, {
      toValue: travel(),
      duration: 140,
      easing: Easing.inOut(Easing.ease),
    })
    animation.start()
    return () => animation.stop()
  })

  const toggle = () => {
    if (props.disabled === true) return
    const next = !checked()
    if (props.value === undefined) checked.set(next)
    props.onChange?.(next)
  }

  return (
    <View
      testID={props.testID}
      role="switch"
      focusable
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ checked: checked(), disabled: props.disabled === true }}
      onPress={toggle}
      style={{
        width: dims.width,
        height: dims.height,
        borderRadius: 999,
        justifyContent: 'center',
        backgroundColor: checked() ? color('switch-checked') : color('input'),
        opacity: props.disabled === true ? 0.45 : 1,
      }}
    >
      <View
        style={{
          width: dims.thumb,
          height: dims.thumb,
          borderRadius: 999,
          backgroundColor: '#ffffff',
          translate: offset,
        }}
      />
    </View>
  )
}
