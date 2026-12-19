import type { JSX, StyleProp, ViewStyle } from 'nsh'
import { Progress } from 'nsh/base'

export interface ProgressBarProps {
  readonly value?: number
  readonly indeterminate?: boolean
  readonly label: string
  readonly style?: StyleProp<ViewStyle>
  readonly trackStyle?: StyleProp<ViewStyle>
  readonly indicatorStyle?: StyleProp<ViewStyle>
  readonly testID?: string
}

export function ProgressBar(props: ProgressBarProps): JSX.Element {
  return (
    <Progress
      testID={props.testID}
      value={props.value}
      indeterminate={props.indeterminate}
      accessibilityLabel={props.label}
      style={props.style}
      trackStyle={props.trackStyle}
      indicatorStyle={props.indicatorStyle}
    />
  )
}
