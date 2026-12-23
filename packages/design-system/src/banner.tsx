import { Animated, createAnimatedValue, Easing, effect, reduceMotion, Text, token, View } from 'nsh'
import { Icon } from './icon'

const HOLD_MS = 3000
const FADE_MS = 1000
const ENTER_MS = 160
const ENTER_RISE = 6
const TOP = 40
const MAX_WIDTH = 640
const EDGE_GAP = 24
const ENTER_EASE = Easing.bezier(0, 0, 0.58, 1)
const FADE_EASE = Easing.bezier(0.25, 0.1, 0.25, 1)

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
  const initialReduced = reduceMotion()
  const phase = createAnimatedValue(initialReduced ? 1 : 0)
  const rise = createAnimatedValue(initialReduced ? 0 : -ENTER_RISE)

  effect(() => {
    if (reduceMotion()) {
      phase.set(1)
      rise.set(0)
      return
    }
    const animation = Animated.parallel([
      Animated.timing(phase, { toValue: 1, duration: ENTER_MS, easing: ENTER_EASE }),
      Animated.timing(rise, { toValue: 0, duration: ENTER_MS, easing: ENTER_EASE }),
    ])
    void animation.start()
    return () => animation.stop()
  })

  effect(() => {
    const hold = props.holdMs?.()
    if (hold === null) return
    const animation = Animated.sequence([
      Animated.delay(hold ?? HOLD_MS),
      Animated.timing(phase, {
        toValue: 0,
        duration: FADE_MS,
        easing: FADE_EASE,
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
        paddingHorizontal: EDGE_GAP,
        alignItems: 'center',
        pointerEvents: 'box-none',
        zIndex: token('z-banner'),
      }}
    >
      <View style={{ width: '100%', maxWidth: MAX_WIDTH, alignItems: 'center', pointerEvents: 'box-none' }}>
        <View
          role="alert"
          accessibilityLiveRegion="polite"
          testID="banner"
          class="shadow-lg dark:shadow-lg-dark"
          style={{
            width: 'max-content',
            maxWidth: '100%',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingVertical: 12,
            paddingHorizontal: 16,
            borderRadius: token('radius-lg'),
            borderCurve: 'continuous',
            backgroundColor: token('banner-fill'),
            opacity: phase,
            transform: [{ translateY: rise }],
            pointerEvents: 'box-none',
          }}
        >
          <If when={props.tone?.() !== undefined || props.icon?.() !== undefined}>
            <View
              accessibilityElementsHidden
              style={{
                width: 16,
                height: 16,
                flexShrink: 0,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {props.tone?.() === 'success' ? (
                <Icon name="CheckCircle" size={16} color={token('success')} />
              ) : props.tone?.() === 'error' ? (
                <Icon name="TriangleAlert" size={16} color={token('destructive')} />
              ) : props.icon?.() === 'LoaderCircle' ? (
                <View
                  class="animate-spin"
                  style={{ width: 16, height: 16, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Icon name="LoaderCircle" size={16} color={token('warning')} />
                </View>
              ) : (
                <Icon name={props.icon?.() ?? 'TriangleAlert'} size={16} color={token('warning')} />
              )}
            </View>
          </If>

          <Text style={{ flexShrink: 1, minWidth: 0, fontSize: 14, lineHeight: 22, color: token('banner-label') }}>
            {props.text()}
            <Each of={props.actions?.() ?? []} key={(action) => action.label}>
              {(action) => (
                <Text>
                  <Text>{action().prefix ?? ''}</Text>
                  <Text
                    role="button"
                    accessibilityLabel={action().label}
                    onPress={() => action().onClick()}
                    style={{
                      marginHorizontal: 3,
                      fontSize: 14,
                      lineHeight: 22,
                      color: token('ui-palette-blue-400'),
                      cursor: 'pointer',
                      pointerEvents: 'auto',
                    }}
                    hoverStyle={{ opacity: 0.8 }}
                  >
                    {action().label}
                  </Text>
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
                borderRadius: token('radius-full'),
                borderCurve: 'circular',
                backgroundColor: token('banner-progress-track'),
                overflow: 'hidden',
                pointerEvents: 'none',
              }}
            >
              <View
                style={{
                  width: '100%',
                  height: 3,
                  borderRadius: token('radius-full'),
                  borderCurve: 'circular',
                  backgroundColor: token('ui-palette-blue-400'),
                  transformOrigin: 'left center',
                  transform: [{ scaleX: (progress() ?? 0) / 100 }],
                  transitionProperty: 'transform',
                  transitionDuration: reduceMotion() ? 0 : 200,
                  transitionTimingFunction: 'ease',
                  pointerEvents: 'none',
                }}
              />
            </View>
          </If>
        </View>
      </View>
    </View>
  )
}
