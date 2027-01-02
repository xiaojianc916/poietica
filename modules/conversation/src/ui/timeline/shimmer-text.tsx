import type { StyleProp, TextStyle } from 'nsh'
import { Animated, createAnimatedValue, Easing, effect, reduceMotion, Text, View } from 'nsh'
import { Shimmer, ThemeScope } from 'nsh-ui'

export interface ShimmerTextProps {
  readonly active: boolean
  readonly base: string
  readonly sweep: string
  readonly shrink?: boolean
  readonly text: string
  readonly testID?: string
  readonly textStyle: StyleProp<TextStyle>
}

const PULSE_MS = 800

function numberOfLinesOf(style: StyleProp<TextStyle>): number | undefined {
  if (Array.isArray(style)) {
    let lines: number | undefined
    for (const part of style) {
      const value = numberOfLinesOf(part)
      if (value !== undefined) lines = value
    }
    return lines
  }
  if (typeof style !== 'object' || style === null) return undefined
  return (style as TextStyle).numberOfLines
}

export function ShimmerText(props: ShimmerTextProps) {
  const singleLine = numberOfLinesOf(props.textStyle) === 1
  if (!singleLine) {
    return (
      <ThemeScope
        tokens={{
          'shimmer-foreground': props.base,
          'shimmer-highlight-foreground': props.sweep,
          'shimmer-animate': props.active ? 1 : 0,
        }}
        style={{
          flexDirection: 'row',
          ...(props.shrink === true ? { flexShrink: 1, minWidth: 0 } : { alignSelf: 'flex-start' }),
        }}
      >
        <Shimmer testID={props.testID} style={[props.textStyle, { flexShrink: 1, minWidth: 0 }]}>
          {props.text}
        </Shimmer>
      </ThemeScope>
    )
  }

  const pulse = createAnimatedValue(0)
  let loop: ReturnType<typeof Animated.loop> | null = null
  const stopPulse = (): void => {
    if (loop !== null) {
      loop.stop()
      loop = null
    }
    pulse.set(0)
  }
  const syncPulse = (): void => {
    if (!props.active || reduceMotion()) {
      stopPulse()
      return
    }
    if (loop !== null) return
    loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: PULSE_MS, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(pulse, { toValue: 0, duration: PULSE_MS, easing: Easing.inOut(Easing.ease) }),
      ]),
    )
    void loop.start()
  }
  effect(() => {
    void props.active
    void reduceMotion()
    syncPulse()
    return stopPulse
  })
  const shrink = props.shrink === true
  const textStyle: StyleProp<TextStyle> = [props.textStyle, { flexShrink: 1, minWidth: 0, textOverflow: 'ellipsis' }]
  return (
    <View
      style={{
        position: 'relative',
        ...(shrink ? { flexShrink: 1, minWidth: 0 } : { alignSelf: 'flex-start' }),
      }}
    >
      <Text testID={props.testID} style={[textStyle, { color: props.base }]}>
        {props.text}
      </Text>
      <If when={props.active && !reduceMotion()}>
        <View
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
            opacity: pulse,
            pointerEvents: 'none',
          }}
        >
          <Text accessible={false} style={[textStyle, { color: props.sweep }]}>
            {props.text}
          </Text>
        </View>
      </If>
    </View>
  )
}
