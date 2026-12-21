import { Animated, Canvas, createAnimatedValue, Easing, effect, reduceMotion, token, View } from 'nsh'

export type StateDotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle'

const ONGOING_EDGE = 14
const DOT_EDGE = 10
const VIEW_BOX = 24
const RING_RADIUS = 9.5
const RING_STROKE = 2
const CYCLE_MS = 1500

export function StateDot(props: { readonly state: StateDotState; readonly testID?: string }) {
  if (props.state === 'ongoing') return <OngoingDot testID={props.testID} />
  const edge = DOT_EDGE
  const ink =
    props.state === 'done'
      ? token('success')
      : props.state === 'warning'
        ? token('warning')
        : props.state === 'error'
          ? token('destructive')
          : token('muted-foreground')
  return (
    <View testID={props.testID} style={{ width: edge, height: edge, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: edge * 0.6,
          height: edge * 0.6,
          borderRadius: token('radius-full'),
          borderCurve: 'circular',
          backgroundColor: ink,
        }}
      />
    </View>
  )
}

function OngoingDot(props: { readonly testID?: string }) {
  const spin = createAnimatedValue(0)
  const arcStart = createAnimatedValue(3)
  const arcLength = createAnimatedValue(18)
  const startAngle = arcStart.div(RING_RADIUS).sub(Math.PI / 2)
  const endAngle = startAngle.add(arcLength.div(RING_RADIUS))

  effect(() => {
    if (reduceMotion()) {
      spin.set(0)
      arcStart.set(3)
      arcLength.set(18)
      return undefined
    }
    spin.set(0)
    arcStart.set(0)
    arcLength.set(12)
    const rotate = Animated.keyframes(spin, {
      keyframes: [0, Math.PI * 2],
      duration: CYCLE_MS,
      easing: Easing.linear,
      iterations: 'infinite',
    })
    const breatheStart = Animated.keyframes(arcStart, {
      keyframes: [0, 6, 0],
      duration: CYCLE_MS,
      easing: Easing.inOut(Easing.ease),
      iterations: 'infinite',
    })
    const breatheLength = Animated.keyframes(arcLength, {
      keyframes: [12, 24, 12],
      duration: CYCLE_MS,
      easing: Easing.inOut(Easing.ease),
      iterations: 'infinite',
    })
    void rotate.start()
    void breatheStart.start()
    void breatheLength.start()
    return () => {
      rotate.stop()
      breatheStart.stop()
      breatheLength.stop()
    }
  })

  return (
    <Canvas
      testID={props.testID}
      style={{ width: ONGOING_EDGE, height: ONGOING_EDGE }}
      draw={(cx, size) => {
        const center = size.width / 2
        const radius = size.width * (RING_RADIUS / VIEW_BOX)
        const tint = token('muted-foreground')
        cx.clearRect(0, 0, size.width, size.height)
        cx.lineWidth = size.width * (RING_STROKE / VIEW_BOX)
        cx.lineCap = 'round'
        cx.strokeStyle = tint
        cx.globalAlpha = 0.25
        cx.beginPath()
        cx.arc(center, center, radius, 0, Math.PI * 2)
        cx.stroke()
        cx.globalAlpha = 1
        cx.save()
        cx.translate(center, center)
        cx.rotate(spin)
        cx.beginPath()
        cx.arc(0, 0, radius, startAngle, endAngle)
        cx.stroke()
        cx.restore()
      }}
    />
  )
}
