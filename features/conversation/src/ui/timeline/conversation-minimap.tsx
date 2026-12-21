import { Pressable } from '@poietica/design-system'
import {
  Animated,
  type AnimatedValue,
  computed,
  createAnimatedValue,
  Easing,
  effect,
  pixelRatio,
  reduceMotion,
  Scroll,
  type ScrollRef,
  signal,
  Text,
  token,
  View,
} from 'nsh'
import { RAIL_PITCH_PX, RAIL_VISIBLE_TURNS, railCentre, railWeight } from './minimap-geometry'
import type { TurnMarkView } from './outline'

const RAIL_INSET = 2
const RAIL_LEFT = 6
const RAIL_REACH_OUTWARD = 16
const RAIL_REACH_INWARD = 28
const RAIL_GAIN = 25
const CARD_WIDTH = 220
const LABEL_PROMPT_CHARS = 80
const UNNAMED = '未命名轮次'
const NO_REPLY = '暂无文本回复'

function railRunIn(): number {
  return 3 / pixelRatio()
}
function railLen(): number {
  return 9 / pixelRatio()
}
function railWidth(): number {
  return railLen() + RAIL_GAIN
}
function railViewportHeight(count: number): number {
  return Math.min(count * RAIL_PITCH_PX, RAIL_VISIBLE_TURNS * RAIL_PITCH_PX)
}

interface RailPointer {
  readonly x: number
  readonly y: number
}

function railColors(): {
  rest: string
  active: string
  aimed: string
  cardEdge: string
  cardFace: string
} {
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
  readonly pointer?: () => RailPointer | null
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
  const outerHeight = signal(0)
  const scrollY = signal(0)
  const aimed = signal<number | null>(null)
  const shown = signal(-1)
  const scroller = signal<ScrollRef | null>(null)

  effect(() => {
    const index = activeIndex()
    const height = railViewportHeight(marks().length)
    const top = Math.max(0, railCentre(index) - height / 2)
    scroller()?.scrollTo({ x: 0, y: top, animated: false })
  })

  const railTop = (): number => Math.max(RAIL_INSET, (outerHeight() - railViewportHeight(marks().length)) / 2)
  const pointerAnchor = (): number | null => {
    const point = props.pointer?.() ?? null
    if (point === null) return null
    const top = railTop()
    const height = railViewportHeight(marks().length)
    if (point.x < RAIL_LEFT - RAIL_REACH_OUTWARD || point.x > RAIL_LEFT + railWidth() + RAIL_REACH_INWARD) return null
    if (point.y < top || point.y > top + height) return null
    const anchor = point.y - top + scrollY()
    const index = Math.floor(anchor / RAIL_PITCH_PX)
    if (index < 0 || index >= marks().length) return null
    return anchor
  }
  const shownIndex = (): number => {
    const anchor = pointerAnchor()
    if (anchor !== null) return Math.floor(anchor / RAIL_PITCH_PX)
    return shown()
  }
  const cardTop = (): number => {
    const index = shownIndex()
    if (index < 0) return 0
    return railTop() + index * RAIL_PITCH_PX + RAIL_PITCH_PX / 2 - scrollY()
  }
  const previewOf = (): TurnMarkView | undefined => {
    const index = shownIndex()
    return index >= 0 ? marks()[index] : undefined
  }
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
        width: railWidth(),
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
          top: railTop(),
          left: 0,
          width: railWidth(),
          pointerEvents: 'auto',
        }}
      >
        <Scroll
          testID="minimap-scroller"
          ref={(node) => scroller.set(node)}
          scrollbar={false}
          onScroll={(event) => scrollY.set(event.offset.y)}
          style={{ width: railWidth(), height: railViewportHeight(marks().length) }}
        >
          <View>
            <Each of={marks()} key={(mark) => mark.turnId}>
              {(mark, index) => (
                <MinimapTick
                  mark={mark}
                  index={index}
                  count={() => marks().length}
                  active={() => index() === activeIndex()}
                  busy={() => mark().admissionId === props.busyId()}
                  aimed={() => shownIndex() === index()}
                  weight={() => weightOf(index())}
                  onAim={(anchor) => aimed.set(anchor)}
                  onShow={() => shown.set(index())}
                  onSelect={() => props.onSelect(mark())}
                />
              )}
            </Each>
          </View>
        </Scroll>
      </View>

      <PreviewCard mark={previewOf} top={cardY} visible={() => shownIndex() >= 0} />
    </View>
  )

  function weightOf(index: number): number {
    const anchor = pointerAnchor() ?? aimed()
    return anchor === null ? 0 : railWeight(railCentre(index) - anchor)
  }
}

function MinimapTick(props: {
  readonly mark: () => TurnMarkView
  readonly index: () => number
  readonly count: () => number
  readonly active: () => boolean
  readonly busy: () => boolean
  readonly aimed: () => boolean
  readonly weight: () => number
  readonly onAim: (anchor: number) => void
  readonly onShow: () => void
  readonly onSelect: () => void
}) {
  const colors = () => railColors()
  const pulse = createAnimatedValue(1)
  let pulseLoop: ReturnType<typeof Animated.loop> | null = null
  const stopPulse = (): void => {
    if (pulseLoop !== null) {
      pulseLoop.stop()
      pulseLoop = null
    }
  }
  const syncPulse = (): void => {
    if (!props.busy() || reduceMotion()) {
      stopPulse()
      pulse.set(1)
      return
    }
    if (pulseLoop !== null) return
    pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.35, duration: 900, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.ease) }),
      ]),
    )
    void pulseLoop.start()
  }
  effect(() => {
    props.busy()
    reduceMotion()
    syncPulse()
    return stopPulse
  })
  const barColor = (): string => {
    const palette = colors()
    if (props.busy()) return palette.active
    if (props.aimed()) return palette.aimed
    if (props.active()) return palette.active
    return palette.rest
  }
  return (
    <Pressable
      testID={`minimap-tick-${props.mark().turnId}`}
      accessibilityLabel={labelOf(props.mark(), props.index(), props.count())}
      accessibilityState={{ current: props.active() ? 'location' : undefined, busy: props.busy() }}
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
        outlineColor: colors().aimed,
        outlineOffset: 2,
        outlineStyle: 'solid',
        borderRadius: token('radius-sm'),
        borderCurve: 'continuous',
      }}
      style={{
        width: railWidth(),
        height: RAIL_PITCH_PX,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'flex-start',
        padding: 0,
      }}
    >
      <View
        style={{
          marginTop: (RAIL_PITCH_PX - railRunIn()) / 2,
          height: railRunIn(),
          width: railWidth(),
          backgroundColor: barColor(),
          opacity: pulse,
          transformOrigin: 'left center',
          scale: [(railLen() + props.weight() * RAIL_GAIN) / railWidth(), 1],
          transitionProperty: 'transform, background-color, opacity',
          transitionDuration: reduceMotion() ? 0 : 140,
          transitionTimingFunction: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      />
    </Pressable>
  )
}

function PreviewCard(props: {
  readonly mark: () => TurnMarkView | undefined
  readonly top: AnimatedValue
  readonly visible: () => boolean
}) {
  const retained = signal<TurnMarkView | undefined>(undefined)
  effect(() => {
    const current = props.mark()
    if (current !== undefined) retained.set(current)
  })
  const view = (): TurnMarkView | undefined => props.mark() ?? retained()
  const colors = () => railColors()
  const reduced = (): boolean => reduceMotion()
  return (
    <View
      accessibilityElementsHidden
      style={{
        position: 'absolute',
        left: railWidth() + 8,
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
          borderColor: colors().cardEdge,
          borderRadius: token('radius-md'),
          borderCurve: 'continuous',
          backgroundColor: colors().cardFace,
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
              color: token('cp-ink'),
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
            {view()?.reply?.trim() || NO_REPLY}
          </Text>
        </If>
      </View>
    </View>
  )
}
