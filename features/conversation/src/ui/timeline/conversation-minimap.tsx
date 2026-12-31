import {
  Animated,
  type AnimatedValue,
  computed,
  createAnimatedValue,
  Easing,
  effect,
  List,
  type ListRef,
  pixelRatio,
  reduceMotion,
  signal,
  Text,
  token,
  View,
} from 'nsh'
import { Button as BaseButton } from 'nsh/base'
import {
  RAIL_PITCH_PX,
  type RailPoint,
  railBarScale,
  railCentre,
  railPointerAnchor,
  railRunIn,
  railScrollTop,
  railTop,
  railViewportHeight,
  railWeightOf,
  railWidth,
} from './minimap-geometry'
import type { TurnMarkView } from './outline'

const CARD_WIDTH = 220
const LABEL_PROMPT_CHARS = 80
const UNNAMED = '未命名轮次'
const NO_REPLY = '暂无文本回复'

interface RailColors {
  readonly rest: string
  readonly active: string
  readonly aimed: string
  readonly cardEdge: string
  readonly cardFace: string
}

function railColors(): RailColors {
  return {
    rest: token('minimap-rest'),
    active: token('minimap-active'),
    aimed: token('minimap-aimed'),
    cardEdge: token('minimap-card-edge'),
    cardFace: token('minimap-card-face'),
  }
}

function labelOf(mark: TurnMarkView, index: number, count: number): string {
  const prompt = mark.prompt.trim()
  const shown = prompt.length > LABEL_PROMPT_CHARS ? `${prompt.slice(0, LABEL_PROMPT_CHARS)}…` : prompt
  return `第 ${String(index + 1)} 轮，共 ${String(count)} 轮：${shown || UNNAMED}`
}

export interface ConversationMinimapProps {
  readonly marks: () => readonly TurnMarkView[]
  readonly pointer?: () => RailPoint | null
  readonly activeId: () => string | undefined
  readonly busyId: () => string | null
  readonly onSelect: (mark: TurnMarkView) => void
}

export function ConversationMinimap(props: ConversationMinimapProps) {
  const marks = () => props.marks()
  const visible = computed(() => marks().length >= 2)
  return (
    <If when={visible()}>
      <MinimapRail {...props} />
    </If>
  )
}

function MinimapRail(props: ConversationMinimapProps) {
  const marks = () => props.marks()
  const activeIndex = computed(() => {
    const list = marks()
    const at = list.findIndex((mark) => mark.turnId === props.activeId())
    return at === -1 ? 0 : at
  })
  const colors = computed((): RailColors => railColors())
  const outerHeight = signal(0)
  const initialIndex = Math.floor(railScrollTop(activeIndex(), marks().length) / RAIL_PITCH_PX)
  const scrollY = signal(initialIndex * RAIL_PITCH_PX)
  const aimed = signal<number | null>(null)
  const shown = signal(-1)
  const scroller = signal<ListRef | null>(null)

  effect(() => {
    const index = activeIndex()
    const count = marks().length
    if (index >= count) return
    scroller()?.scrollToIndex({ index, viewPosition: 0.5, animated: false })
  })

  const pointerAnchor = computed((): number | null => {
    const point = props.pointer?.() ?? null
    if (point === null) return null
    return railPointerAnchor(point, outerHeight(), marks().length, scrollY(), pixelRatio())
  })
  const shownIndex = computed((): number => {
    const anchor = pointerAnchor()
    if (anchor !== null) return Math.floor(anchor / RAIL_PITCH_PX)
    return shown()
  })
  const weightAnchor = computed((): number | null => pointerAnchor() ?? aimed())
  const cardTop = computed((): number => {
    const index = shownIndex()
    if (index < 0) return 0
    return railTop(outerHeight(), marks().length) + railCentre(index) - scrollY()
  })
  const previewOf = computed((): TurnMarkView | undefined => {
    const index = shownIndex()
    return index >= 0 ? marks()[index] : undefined
  })
  const cardY = createAnimatedValue(0)
  let cardPlaced = false
  let cardTarget = 0
  effect(() => {
    const index = shownIndex()
    if (index < 0) return
    const target = cardTop()
    if (!cardPlaced || reduceMotion()) {
      cardPlaced = true
      cardTarget = target
      cardY.set(target)
      return
    }
    if (Math.abs(target - cardTarget) <= 0.1) return
    cardTarget = target
    void cardY.spring(target, { stiffness: 484, damping: 44 })
  })

  return (
    <View
      testID="minimap-root"
      onLayout={(event) => outerHeight.set(event.bounds.size.height)}
      style={{
        position: 'absolute',
        left: 6,
        top: 0,
        bottom: 0,
        width: railWidth(pixelRatio()),
        alignItems: 'flex-start',
        pointerEvents: 'box-none',
        zIndex: 3,
      }}
    >
      <View
        testID="conversation-minimap"
        accessibilityLabel="对话轮次导航"
        onMouseLeave={() => {
          aimed.set(null)
          shown.set(-1)
        }}
        style={{
          position: 'absolute',
          top: railTop(outerHeight(), marks().length),
          left: 0,
          width: railWidth(pixelRatio()),
          pointerEvents: 'auto',
        }}
      >
        <List
          testID="minimap-scroller"
          ref={(node) => scroller.set(node)}
          scrollbar={false}
          estimatedItemSize={RAIL_PITCH_PX}
          initialScrollIndex={initialIndex}
          each={marks()}
          keyExtractor={(mark) => mark.turnId}
          onScroll={(event) => scrollY.set(event.offset.y)}
          style={{ width: railWidth(pixelRatio()), height: railViewportHeight(marks().length) }}
        >
          {(mark, index) => (
            <MinimapTick
              mark={mark}
              index={index}
              count={() => marks().length}
              colors={colors}
              active={() => index() === activeIndex()}
              busy={() => mark().admissionId === props.busyId()}
              aimed={() => shownIndex() === index()}
              anchor={weightAnchor}
              onAim={(anchor) => aimed.set(anchor)}
              onShow={() => shown.set(index())}
              onSelect={() => props.onSelect(mark())}
            />
          )}
        </List>
      </View>

      <PreviewCard mark={previewOf} colors={colors} top={cardY} visible={() => shownIndex() >= 0} />
    </View>
  )
}

function MinimapTick(props: {
  readonly mark: () => TurnMarkView
  readonly index: () => number
  readonly count: () => number
  readonly colors: () => RailColors
  readonly active: () => boolean
  readonly busy: () => boolean
  readonly aimed: () => boolean
  readonly anchor: () => number | null
  readonly onAim: (anchor: number) => void
  readonly onShow: () => void
  readonly onSelect: () => void
}) {
  const active = computed(() => props.active())
  const aimed = computed(() => props.aimed())
  const weight = computed(() => {
    const anchor = props.anchor()
    return anchor === null ? 0 : railWeightOf(props.index(), anchor)
  })
  const barColor = (): string => {
    const palette = props.colors()
    if (props.busy()) return palette.active
    if (aimed()) return palette.aimed
    if (active()) return palette.active
    return palette.rest
  }
  const barWeight = (): number => railBarScale(weight(), pixelRatio())
  return (
    <BaseButton
      testID={`minimap-tick-${props.mark().turnId}`}
      accessibilityLabel={labelOf(props.mark(), props.index(), props.count())}
      accessibilityState={{ current: active() ? 'location' : undefined, busy: props.busy() }}
      onPress={props.onSelect}
      onMouseEnter={(event) => {
        props.onAim(props.index() * RAIL_PITCH_PX + event.position.y)
        props.onShow()
      }}
      onMouseMove={(event) => {
        props.onAim(props.index() * RAIL_PITCH_PX + event.position.y)
        props.onShow()
      }}
      onFocusIn={() => props.onShow()}
      focusVisibleStyle={{
        outlineWidth: 2,
        outlineColor: props.colors().aimed,
        outlineOffset: 2,
        outlineStyle: 'solid',
        borderRadius: token('radius-sm'),
        borderCurve: 'continuous',
      }}
      style={{
        width: railWidth(pixelRatio()),
        height: RAIL_PITCH_PX,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'flex-start',
        padding: 0,
        cursor: 'pointer',
      }}
    >
      <If when={props.busy()} else={<MinimapBar color={barColor} weight={barWeight} pulse={null} />}>
        <PulsingBar color={barColor} weight={barWeight} />
      </If>
    </BaseButton>
  )
}

function PulsingBar(props: { readonly color: () => string; readonly weight: () => number }) {
  const pulse = createAnimatedValue(1)
  let loop: ReturnType<typeof Animated.loop> | null = null
  let disposed = false
  const stop = (): void => {
    if (loop === null) return
    loop.stop()
    loop = null
  }
  const start = (): void => {
    if (disposed || loop !== null || reduceMotion()) return
    loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.35, duration: 900, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.ease) }),
      ]),
    )
    void loop.start()
  }
  effect(() => {
    if (reduceMotion()) {
      stop()
      pulse.set(1)
      return
    }
    start()
  })
  effect(() => () => {
    disposed = true
    stop()
  })
  return <MinimapBar color={props.color} weight={props.weight} pulse={pulse} />
}

function MinimapBar(props: {
  readonly color: () => string
  readonly weight: () => number
  readonly pulse: AnimatedValue | null
}) {
  return (
    <View
      style={{
        marginTop: (RAIL_PITCH_PX - railRunIn(pixelRatio())) / 2,
        height: railRunIn(pixelRatio()),
        width: railWidth(pixelRatio()),
        backgroundColor: props.color(),
        opacity: props.pulse ?? 1,
        transformOrigin: 'left center',
        scale: [props.weight(), 1],
        transitionProperty: 'transform, background-color, opacity',
        transitionDuration: reduceMotion() ? 0 : 140,
        transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      }}
    />
  )
}

function PreviewCard(props: {
  readonly mark: () => TurnMarkView | undefined
  readonly colors: () => RailColors
  readonly top: AnimatedValue
  readonly visible: () => boolean
}) {
  const view = computed<TurnMarkView | undefined>((previous) => props.mark() ?? previous)
  const reply = computed(() => view()?.replyOf()?.trim() ?? '')
  const reduced = (): boolean => reduceMotion()
  return (
    <View
      accessibilityElementsHidden
      style={{
        position: 'absolute',
        left: railWidth(pixelRatio()) + 8,
        top: 0,
        width: CARD_WIDTH,
        transform: [{ translateY: props.top }],
        pointerEvents: 'none',
      }}
    >
      <View
        testID="minimap-preview"
        class="shadow-minimap-card"
        style={{
          paddingTop: 6,
          paddingBottom: 6,
          paddingHorizontal: 8,
          borderWidth: 1,
          borderColor: props.colors().cardEdge,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
          backgroundColor: props.colors().cardFace,
          translate: '0 -50%',
          opacity: props.visible() && view() !== undefined ? 1 : 0,
          pointerEvents: 'none',
          transitionProperty: 'opacity',
          transitionDuration: reduced() ? 0 : 140,
          transitionDelay: props.visible() || reduced() ? 0 : 60,
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      >
        <If when={view() !== undefined}>
          <Text
            testID="minimap-preview-question"
            style={{
              fontSize: 12,
              lineHeight: 16.8,
              fontWeight: '600',
              numberOfLines: 1,
              color: token('foreground'),
            }}
          >
            {view()?.prompt.trim() || UNNAMED}
          </Text>
          <Text
            testID="minimap-preview-reply"
            style={{
              marginTop: 4,
              fontSize: 12,
              lineHeight: 16.8,
              maxHeight: 50.4,
              numberOfLines: 3,
              color: token('cp-ink-subtle'),
            }}
          >
            {reply() || NO_REPLY}
          </Text>
        </If>
      </View>
    </View>
  )
}
