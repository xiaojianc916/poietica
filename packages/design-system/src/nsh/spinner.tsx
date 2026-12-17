import { reduceMotion, View } from 'nsh'
import { Icon } from './icon'
import { color } from './theme'

export interface SpinnerProps {
  readonly size?: number
  readonly color?: string
  readonly testID?: string
  readonly accessibilityLabel?: string
}

/** 行内忙碌图标：LoaderCircle 绕自身中心每秒一圈（原版 `animate-spin`）。 */
export function Spinner(props: SpinnerProps) {
  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      style={{
        width: props.size ?? 14,
        height: props.size ?? 14,
        alignItems: 'center',
        justifyContent: 'center',
        animationName: reduceMotion() ? 'none' : 'spin',
        animationDuration: '1000ms',
        animationTimingFunction: 'linear',
        animationIterationCount: 'infinite',
      }}
    >
      <Icon name="LoaderCircle" color={props.color ?? color('muted-foreground')} size={props.size ?? 14} />
    </View>
  )
}
