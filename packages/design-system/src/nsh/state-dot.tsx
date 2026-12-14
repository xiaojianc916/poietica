import { Canvas, View } from 'nsh'
import { color } from './theme'

/*
 * 状态点（照 DOM 版 state-dot.tsx / state-dot.css）：
 * 四档实心点共用 10pt 布局格，只画中心 60% 的点；ongoing 是唯一非点状态：一圈 25% 透明度的
 * 底环加一段呼吸弧，整组旋转。nsh 这边先保留同一几何、颜色与弧长；旋转留给时间线里那类
 * 逐帧动画统一定时器后再补（与其它加载态同一档记录）。
 *
 * 颜色全读语义令牌（success / warning / destructive / muted-foreground），换主题时点跟着走。
 */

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
          /* 底环 25% 透明度；弧长取原版 stroke-dasharray 12 / 周长 59.69 ≈ 20.1%。 */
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
