import { color } from '@poietica/design-system/nsh'
import { Animated, createAnimatedValue, Easing, effect, reduceMotion, signal, Text, View } from 'nsh'

/*
 * 组头那一句「正在思考」的滚动行（原版 ticker/rolling-line.tsx）。
 *
 * 思考句像显示屏一样往左滚：最新的字永远在右边缘以内、左边缘直接裁，不画渐隐。
 * 高度钉死一行是硬约束 —— 这些行挂着虚拟列表的测量，高度一变就是一次滚动补偿。
 *
 * 做法：文字先量出宽度，容器裁掉溢出；滚动量 = 文字宽 − 容器宽，只在放不下时才滚。
 * 放得下时不动（原版同理：`justify-content: flex-start` + 省略号那一档）。
 *
 * 偏差（已记 refactor-log）：原版「扫光」用 background-clip: text + background-position 动画，
 * nsh 的 Animated 只能动 opacity / transform，做不了裁进字形的扫光。这里只做滚动那一条。
 */

export interface RollingThoughtProps {
  /** 这一格的身份：它变了才重播一次。 */
  readonly contentKey: string
  readonly text: string
  /** 还有成员在动：滚动；落定的摘要从头显示。 */
  readonly following: boolean
}

/* 匀速滑行：每秒 40pt，与「像显示屏」同一档观感。 */
const SPEED_PX_PER_SEC = 40

export function RollingThought(props: RollingThoughtProps) {
  const shift = createAnimatedValue(0)
  const textWidth = signal(0)
  const boxWidth = signal(0)

  effect(() => {
    const overflow = textWidth() - boxWidth()
    shift.set(0)
    if (overflow <= 0 || reduceMotion() || !props.following) return
    const duration = Math.max(600, Math.round((overflow / SPEED_PX_PER_SEC) * 1000))
    const roll = Animated.loop(
      Animated.sequence([
        Animated.timing(shift, { toValue: -overflow, duration, easing: Easing.linear }),
        Animated.delay(900),
        /* 回位不算动画：下一轮从右端重新进，读起来是「又冒出一句」。 */
        Animated.timing(shift, { toValue: 0, duration: 0 }),
      ]),
    )
    void roll.start()
    return () => roll.stop()
  })

  return (
    <View
      testID={`rolling-${props.contentKey}`}
      onLayout={(event) => boxWidth.set(event.bounds.size.width)}
      style={{ flexShrink: 1, minWidth: 0, height: 23.1, overflow: 'hidden', justifyContent: 'center' }}
    >
      <View style={{ transform: [{ translateX: shift }] }}>
        <View onLayout={(event) => textWidth.set(event.bounds.size.width)} style={{ alignSelf: 'flex-start' }}>
          <Text
            style={{
              fontSize: 14,
              lineHeight: 23.1,
              numberOfLines: 1,
              color: color('cp-timeline-quiet-text'),
            }}
          >
            {props.text}
          </Text>
        </View>
      </View>
    </View>
  )
}
