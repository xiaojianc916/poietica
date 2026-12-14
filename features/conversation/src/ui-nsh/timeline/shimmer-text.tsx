import type { StyleProp, TextStyle } from 'nsh'
import { Animated, createAnimatedValue, Easing, effect, reduceMotion, signal, Text, View } from 'nsh'

/*
 * 原版 `.timeline-shimmer` 的原生实现：一条从透明→亮墨→透明的光带，2 秒从左往右扫过字面。
 *
 * Windows 的开发宿主在当前环境不画 GPU Shader（已用最小红色 Shader 探针确认），所以不用 ShaderEffect：
 * 底下画一枚 base 色文字，上面叠一份同字形的 sweep 色副本；副本被一条 50% 字宽的移动窗口裁切，窗口带左右渐隐的
 * maskImage，并随原生 AnimatedValue 平移（副本反向平移，始终与底字逐字对齐）。只动 transform，不改布局，也不碰图标。
 * 降动效时不挂副本，只画 base 色。
 */

export interface ShimmerTextProps {
  readonly active: boolean
  readonly base: string
  readonly sweep: string
  /** 行内标签（工具行 / 组头）随 flex 收缩；状态行不需要。 */
  readonly shrink?: boolean
  readonly text: string
  readonly testID?: string
  readonly textStyle: StyleProp<TextStyle>
}

export function ShimmerText(props: ShimmerTextProps) {
  const width = signal(0)
  const sweepX = createAnimatedValue(0)
  const counterX = sweepX.mul(-1)
  const animating = () => props.active && !reduceMotion() && width() > 0
  let measured = 0
  let loop: ReturnType<typeof Animated.loop> | null = null

  const stop = (): void => {
    if (loop !== null) {
      loop.stop()
      loop = null
    }
  }
  const sync = (): void => {
    if (!props.active || reduceMotion() || measured <= 0) {
      stop()
      sweepX.set(0)
      return
    }
    if (loop !== null) return
    sweepX.set(-measured * 0.5)
    loop = Animated.loop(Animated.timing(sweepX, { toValue: measured, duration: 2000, easing: Easing.linear }))
    void loop.start()
  }

  effect(() => {
    /* 只跟「是否该动」；宽度由 onLayout 记账，状态行秒数的小幅等宽变化不打断 2s 那一趟扫光。 */
    void props.active
    void reduceMotion()
    sync()
    return stop
  })

  const wrapper: Record<string, unknown> = { position: 'relative' }
  if (props.shrink === true) {
    wrapper.flexShrink = 1
    wrapper.minWidth = 0
  } else {
    wrapper.alignSelf = 'flex-start'
  }

  return (
    <View
      onLayout={(event) => {
        const next = event.bounds.size.width
        const old = measured
        measured = next
        width.set(next)
        if (loop !== null && Math.abs(next - old) > Math.max(24, old * 0.3)) stop()
        sync()
      }}
      style={wrapper}
    >
      <Text testID={props.testID} style={[props.textStyle, { color: props.base }]}>
        {props.text}
      </Text>
      <If when={animating()}>
        <View
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: width() * 0.5,
            height: '100%',
            overflow: 'hidden',
            maskImage: 'linear-gradient(to right, rgb(0 0 0 / 0) 0%, rgb(0 0 0 / 1) 50%, rgb(0 0 0 / 0) 100%)',
            transform: [{ translateX: sweepX }],
            pointerEvents: 'none',
          }}
        >
          <View style={{ width: width(), transform: [{ translateX: counterX }] }}>
            <Text style={[props.textStyle, { color: props.sweep, width: width() }]}>{props.text}</Text>
          </View>
        </View>
      </If>
    </View>
  )
}
