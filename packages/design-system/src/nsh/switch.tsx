import { Animated, createAnimatedValue, Easing, effect, signal, View } from 'nsh'
import { color } from './theme'

/*
 * 开关：轨道 18/24 高、滑块 14/18、行程 = 轨道宽 - 滑块 - 两侧留白（照 DOM 版 switch.tsx 那张表）。
 * 轨道用 input 的 70% 档，开启走 switch-checked；滑块两套主题都是白的（跟随主题会在深色下缩成洞）。
 */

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

  /* 受控用法：父层的值变了就同步过来；不受控时自己记。 */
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
