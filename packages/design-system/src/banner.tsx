import { effect, reduceMotion, type Signal, signal, Text, token, View } from 'nsh'
import { Icon } from './icon'

const HOLD_MS = 3000
const ENTER_MS = 160
const FADE_MS = 1000
const ENTER_RISE = 6
const TOP = 40
const MAX_WIDTH = 640
const EDGE_GAP = 24

type BannerStage = 'enter' | 'shown' | 'leaving'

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

function scheduleBanner(stage: Signal<BannerStage>, props: BannerProps, reduced: boolean): () => void {
  const hold = props.holdMs?.()
  const frame = reduced
    ? undefined
    : requestAnimationFrame(() => {
        stage.set('shown')
      })
  if (hold === null) {
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }
  const delay = hold ?? HOLD_MS
  const leave = setTimeout(() => {
    stage.set('leaving')
  }, delay)
  const done = setTimeout(() => {
    props.onDone()
  }, delay + FADE_MS)
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    clearTimeout(leave)
    clearTimeout(done)
  }
}

function BannerGlyph(props: { readonly tone?: BannerProps['tone']; readonly icon?: BannerProps['icon'] }) {
  return (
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
          <Icon name="CircleCheck" size={16} color={token('success')} />
        ) : props.tone?.() === 'error' ? (
          <Icon name="TriangleAlert" size={16} color={token('destructive')} />
        ) : props.icon?.() === 'LoaderCircle' ? (
          <View
            class="animate-spin motion-reduce:animate-none"
            style={{ width: 16, height: 16, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="LoaderCircle" size={16} color={token('warning')} />
          </View>
        ) : (
          <Icon name={props.icon?.() ?? 'TriangleAlert'} size={16} color={token('warning')} />
        )}
      </View>
    </If>
  )
}

export function Banner(props: BannerProps) {
  const reduced = (): boolean => reduceMotion()
  const stage = signal<BannerStage>(reduceMotion() ? 'shown' : 'enter')

  effect(() => scheduleBanner(stage, props, reduced()))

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
            opacity: stage() === 'shown' ? 1 : 0,
            transform: [{ translateY: stage() === 'enter' ? -ENTER_RISE : 0 }],
            transitionProperty: 'opacity, transform',
            transitionDuration: `${stage() === 'leaving' ? FADE_MS : ENTER_MS}ms`,
            transitionTimingFunction: stage() === 'leaving' ? 'ease' : 'ease-out',
            pointerEvents: 'box-none',
          }}
        >
          <BannerGlyph tone={props.tone} icon={props.icon} />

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
                      color: token('primary'),
                      cursor: 'pointer',
                      pointerEvents: 'auto',
                    }}
                    hoverStyle={{ opacity: 0.8 }}
                    focusVisibleStyle={{ textDecorationLine: 'underline' }}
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
                  backgroundColor: token('primary'),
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
