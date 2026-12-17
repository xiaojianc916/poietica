import { token, View } from 'nsh'
import { Icon } from './icon'

export interface SpinnerProps {
  readonly size?: number
  readonly color?: string
  readonly testID?: string
  readonly accessibilityLabel?: string
}

export function Spinner(props: SpinnerProps) {
  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      class="animate-spin motion-reduce:animate-none"
      style={{
        width: props.size ?? 14,
        height: props.size ?? 14,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name="LoaderCircle" color={props.color ?? token('muted-foreground')} size={props.size ?? 14} />
    </View>
  )
}
