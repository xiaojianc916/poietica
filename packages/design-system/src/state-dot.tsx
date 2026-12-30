import { token, View } from 'nsh'
import { Spinner } from 'nsh-ui'

export type StateDotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle'

const DOT_EDGE = 10

export function StateDot(props: { readonly state: StateDotState; readonly testID?: string }) {
  if (props.state === 'ongoing') {
    return <Spinner testID={props.testID} size="sm" class="text-muted-foreground" />
  }
  const ink =
    props.state === 'done'
      ? token('success')
      : props.state === 'warning'
        ? token('warning')
        : props.state === 'error'
          ? token('destructive')
          : token('muted-foreground')
  return (
    <View
      testID={props.testID}
      style={{ width: DOT_EDGE, height: DOT_EDGE, alignItems: 'center', justifyContent: 'center' }}
    >
      <View
        style={{
          width: DOT_EDGE * 0.6,
          height: DOT_EDGE * 0.6,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: ink,
        }}
      />
    </View>
  )
}
