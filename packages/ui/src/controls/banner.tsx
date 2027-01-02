import { effect, reduceMotion, type Signal, signal, Text, token, View } from 'nsh'
import { Button, Progress, Spinner } from 'nsh-ui'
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
          <Spinner size="sm" class="text-warning" />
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
  const actions = (): readonly BannerAction[] => props.actions?.() ?? []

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

          <View
            style={{
              flexShrink: 1,
              minWidth: 0,
              flexDirection: 'row',
              alignItems: 'center',
              flexWrap: 'wrap',
              columnGap: 4,
            }}
          >
            <Text style={{ fontSize: 14, lineHeight: 22, color: token('banner-label') }}>{props.text()}</Text>
            <If when={actions().length > 0}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  columnGap: 12,
                  rowGap: 4,
                }}
              >
                <Each of={actions()} key={(action) => action.label}>
                  {(action) => (
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      {action().prefix === undefined ? null : (
                        <Text style={{ fontSize: 14, lineHeight: 22, color: token('banner-label') }}>
                          {action().prefix}
                        </Text>
                      )}
                      <Button
                        variant="link"
                        size="xs"
                        accessibilityLabel={action().label}
                        onPress={() => action().onClick()}
                        class="h-auto px-0 py-0"
                      >
                        {action().label}
                      </Button>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>

          <If when={progress() !== undefined}>
            <Progress
              value={progress() ?? 0}
              accessibilityLabel="进度"
              class="absolute right-4 bottom-1.5 left-4"
              trackClass="h-[3px] rounded-full bg-banner-progress-track"
              indicatorClass="rounded-full bg-primary"
            />
          </If>
        </View>
      </View>
    </View>
  )
}
