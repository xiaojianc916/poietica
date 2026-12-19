import { Animated, createAnimatedValue, Easing, effect, reduceMotion, Text, token, View } from 'nsh'
import { Icon } from './icon'
import { Spinner } from './spinner'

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
    const reduced = reduceMotion()
    const duration = reduced ? 0 : ENTER_MS
    const animation = Animated.parallel([
      Animated.timing(phase, { toValue: 1, duration, easing: Easing.out(Easing.ease) }),
      Animated.timing(rise, { toValue: 0, duration, easing: Easing.out(Easing.ease) }),
    ])
    void animation.start()
    return () => animation.stop()
  })

  effect(() => {
    const hold = props.holdMs?.()
    if (hold === null) return
    const reduced = reduceMotion()
    const animation = Animated.sequence([
      Animated.delay(reduced ? 0 : (hold ?? 3000)),
      Animated.timing(phase, {
        toValue: 0,
        duration: reduced ? 0 : FADE_MS,
        easing: Easing.linear,
      }),
    ])
    void animation.start().then((result) => {
      if (result.finished) props.onDone()
    })
    return () => animation.stop()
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
        class="shadow-lg dark:shadow-lg-dark"
        style={{
          maxWidth: MAX_WIDTH,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: 12,
          paddingHorizontal: 16,
          borderRadius: 10,
          backgroundColor: token('foreground'),
          opacity: phase,
          transform: [{ translateY: rise }],
        }}
      >
        {props.tone?.() === 'success' ? (
          <Icon name="CheckCircle" color={token('success')} />
        ) : props.tone?.() === 'error' ? (
          <Icon name="TriangleAlert" color={token('destructive')} />
        ) : props.icon?.() === undefined ? null : props.icon() === 'LoaderCircle' ? (
          <Spinner size={16} color={token('warning')} />
        ) : (
          <Icon name={props.icon() ?? 'LoaderCircle'} color={token('warning')} />
        )}

        <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 22, color: token('background') }}>
          {props.text()}
          <Each of={props.actions?.() ?? []} key={(action) => action.label}>
            {(action) => (
              <Text
                role="button"
                accessibilityLabel={action().label}
                onPress={() => action().onClick()}
                class="text-(color:--inverse-link)"
                style={{ fontSize: 14, lineHeight: 22 }}
              >
                {`${action().prefix ?? ''}${action().label}`}
              </Text>
            )}
          </Each>
        </Text>

        <If when={progress() !== undefined}>
          <View
            accessibilityElementsHidden
            class="bg-(--inverse-track)"
            style={{
              position: 'absolute',
              right: 16,
              bottom: 6,
              left: 16,
              height: 3,
              borderRadius: 999,
              overflow: 'hidden',
            }}
          >
            <View
              class="bg-(--inverse-link)"
              style={{
                width: `${String(Math.round((progress() ?? 0) * 100))}%` as `${number}%`,
                height: 3,
              }}
            />
          </View>
        </If>
      </View>
    </View>
  )
}
