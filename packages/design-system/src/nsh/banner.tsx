import { Animated, createAnimatedValue, Easing, effect, Text, View } from 'nsh'
import { Icon } from './icon'
import { Spinner } from './spinner'
import { color, shadow } from './theme'

const FADE_MS = 1000
const ENTER_MS = 160
const ENTER_RISE = 6
const TOP = 40
const MAX_WIDTH = 640

export interface BannerAction {
  readonly prefix?: string
  readonly label: string
  readonly onClick: () => void
}

export interface BannerProps {
  readonly text: () => string
  readonly tone?: () => 'success' | 'error' | undefined
  readonly icon?: () => 'LoaderCircle' | 'TriangleAlert' | 'Info' | undefined
  readonly actions?: () => readonly BannerAction[]
  readonly holdMs?: () => number | null | undefined
  readonly progress?: () => number | undefined
  readonly onDone: () => void
}

export function Banner(props: BannerProps) {
  const phase = createAnimatedValue(0)
  const rise = createAnimatedValue(ENTER_RISE)

  effect(() => {
    const animation = Animated.parallel([
      Animated.timing(phase, { toValue: 1, duration: ENTER_MS, easing: Easing.out(Easing.ease) }),
      Animated.timing(rise, { toValue: 0, duration: ENTER_MS, easing: Easing.out(Easing.ease) }),
    ])
    animation.start()
    return () => animation.stop()
  })

  effect(() => {
    const hold = props.holdMs?.()
    if (hold === null) return
    const timer = setTimeout(() => {
      const fade = Animated.timing(phase, { toValue: 0, duration: FADE_MS, easing: Easing.linear })
      void fade.start().then(() => props.onDone())
    }, hold ?? 3000)
    return () => clearTimeout(timer)
  })

  const progress = (): number | undefined => props.progress?.()

  return (
    <View
      style={{
        position: 'absolute',
        top: TOP,
        right: 0,
        left: 0,
        alignItems: 'center',
        pointerEvents: 'box-none',
        zIndex: 120,
      }}
    >
      <View
        role="alert"
        testID="banner"
        style={{
          maxWidth: MAX_WIDTH,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: 12,
          paddingHorizontal: 16,
          borderRadius: 10,
          backgroundColor: color('foreground'),
          boxShadow: shadow('lg'),
          opacity: phase,
          transform: [{ translateY: rise }],
        }}
      >
        {props.tone?.() === 'success' ? (
          <Icon name="CheckCircle" color={color('success')} />
        ) : props.tone?.() === 'error' ? (
          <Icon name="TriangleAlert" color={color('destructive')} />
        ) : props.icon?.() === undefined ? null : props.icon() === 'LoaderCircle' ? (
          <Spinner size={16} color={color('warning')} />
        ) : (
          <Icon name={props.icon() ?? 'LoaderCircle'} color={color('warning')} />
        )}

        <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 22, color: color('background') }}>
          {props.text()}
          <Each of={props.actions?.() ?? []} key={(action) => action.label}>
            {(action) => (
              <Text
                role="button"
                accessibilityLabel={action().label}
                onPress={() => action().onClick()}
                style={{ fontSize: 14, lineHeight: 22, color: '#5e9fe8' }}
              >
                {`${action().prefix ?? ''}${action().label}`}
              </Text>
            )}
          </Each>
        </Text>

        <If when={progress() !== undefined}>
          <View
            accessibilityElementsHidden
            style={{
              position: 'absolute',
              right: 16,
              bottom: 6,
              left: 16,
              height: 3,
              borderRadius: 999,
              backgroundColor: 'rgb(255 255 255 / 18%)',
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                width: `${String(Math.round((progress() ?? 0) * 100))}%` as `${number}%`,
                height: 3,
                backgroundColor: '#5e9fe8',
              }}
            />
          </View>
        </If>
      </View>
    </View>
  )
}
