import { Canvas, View } from 'nsh'
import { color } from './theme'

export type StateDotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle'

export function StateDot(props: { readonly state: StateDotState; readonly testID?: string }) {
  const edge = props.state === 'ongoing' ? 14 : 10

  if (props.state === 'ongoing') {
    const tint = color('muted-foreground')
    return (
      <Canvas
        testID={props.testID}
        style={{ width: edge, height: edge }}
        draw={(cx, size) => {
          const center = size.width / 2
          const radius = size.width * (9.5 / 24)
          cx.clearRect(0, 0, size.width, size.height)
          cx.lineWidth = size.width * (2 / 24)
          cx.lineCap = 'round'
          cx.strokeStyle = tint
          cx.globalAlpha = 0.25
          cx.beginPath()
          cx.arc(center, center, radius, 0, Math.PI * 2)
          cx.stroke()
          cx.globalAlpha = 1
          cx.beginPath()
          cx.arc(center, center, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * 0.201)
          cx.stroke()
        }}
      />
    )
  }

  const ink =
    props.state === 'done'
      ? color('success')
      : props.state === 'warning'
        ? color('warning')
        : props.state === 'error'
          ? color('destructive')
          : color('muted-foreground')

  return (
    <View testID={props.testID} style={{ width: edge, height: edge, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: edge * 0.6, height: edge * 0.6, borderRadius: 999, backgroundColor: ink }} />
    </View>
  )
}
