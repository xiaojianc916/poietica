import { color } from '@poietica/design-system/nsh'
import { colorScheme, effect, pixelRatio, Scroll, type ScrollRef, signal, Text, View } from 'nsh'
import { RAIL_PITCH_PX, RAIL_VISIBLE_TURNS, railCentre, railWeight } from './minimap-geometry'
import type { TurnMarkView } from './outline'

/*
 * 对话轮次轨道（照 `ui/timeline/minimap/conversation-minimap.tsx` + `.css`）：
 * 一格一轮竖条，指针靠近时鱼眼拉长、悬停/聚焦显示预览卡；读到哪一轮（activeId）用中档墨，
 * busyId 是正在加载旧页的那一格；点击跳到那一轮。一轮不成目录（marks < 2 不挂）。
 */

const RAIL_INSET = 2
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

function railColors(): {
  rest: string
  active: string
  aimed: string
  cardEdge: string
  cardFace: string
} {
  return colorScheme() === 'dark'
    ? { rest: '#464646', active: '#909090', aimed: '#dfdfdf', cardEdge: '#343434', cardFace: '#2c2c2c' }
    : { rest: '#d2d3d3', active: '#767779', aimed: '#1a1c1f', cardEdge: '#e2e2e2', cardFace: '#ffffff' }
}

function labelOf(mark: TurnMarkView, index: number, count: number): string {
  const prompt = mark.prompt.trim()
  const shown = prompt.length > LABEL_PROMPT_CHARS ? `${prompt.slice(0, LABEL_PROMPT_CHARS)}…` : prompt
  return `第 ${String(index + 1)} 轮，共 ${String(count)} 轮：${shown || UNNAMED}`
}

export interface ConversationMinimapProps {
  readonly marks: () => readonly TurnMarkView[]
  readonly activeId: () => string | undefined
  readonly busyId: () => string | null
  readonly onSelect: (mark: TurnMarkView) => void
}

export function ConversationMinimap(props: ConversationMinimapProps) {
  const marks = () => props.marks()
  const visible = () => marks().length >= 2
  return (
    <If when={visible()}>
      <MinimapRail {...props} />
    </If>
  )
}

function MinimapRail(props: ConversationMinimapProps) {
  const marks = () => props.marks()
  const activeIndex = () => {
    const list = marks()
    const at = list.findIndex((mark) => mark.turnId === props.activeId())
    return at === -1 ? 0 : at
  }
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
  const cardTop = (): number => {
    const index = shown()
    if (index < 0) return 0
    return railTop() + index * RAIL_PITCH_PX + RAIL_PITCH_PX / 2 - scrollY()
  }
  const previewOf = (): TurnMarkView | undefined => {
    const index = shown()
    return index >= 0 ? marks()[index] : undefined
  }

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
                  aimed={() => shown() === index()}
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

      <PreviewCard mark={previewOf} top={cardTop} visible={() => shown() >= 0} />
    </View>
  )

  function weightOf(index: number): number {
    const anchor = aimed()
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
  const barColor = (): string => {
    const palette = colors()
    if (props.busy()) return palette.active
    if (props.aimed()) return palette.aimed
    if (props.active()) return palette.active
    return palette.rest
  }
  return (
    <View
      testID={`minimap-tick-${props.mark().turnId}`}
      role="button"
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
      onFocus={() => props.onShow()}
      style={{
        width: railWidth(),
        height: RAIL_PITCH_PX,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'flex-start',
        padding: 0,
        cursor: 'pointer',
      }}
    >
      <View
        style={{
          marginTop: (RAIL_PITCH_PX - railRunIn()) / 2,
          height: railRunIn(),
          width: railLen() + props.weight() * RAIL_GAIN,
          backgroundColor: barColor(),
          opacity: props.busy() ? 0.35 : 1,
        }}
      />
    </View>
  )
}

function PreviewCard(props: {
  readonly mark: () => TurnMarkView | undefined
  readonly top: () => number
  readonly visible: () => boolean
}) {
  const retained = signal<TurnMarkView | undefined>(undefined)
  effect(() => {
    const current = props.mark()
    if (current !== undefined) retained.set(current)
  })
  const view = (): TurnMarkView | undefined => props.mark() ?? retained()
  const colors = () => railColors()
  return (
    <View
      accessibilityElementsHidden
      testID="minimap-preview"
      style={{
        position: 'absolute',
        left: railWidth() + 8,
        top: props.top(),
        width: CARD_WIDTH,
        transform: 'translateY(-50%)',
        paddingTop: 6,
        paddingBottom: 6,
        paddingHorizontal: 8,
        borderWidth: 1,
        borderColor: colors().cardEdge,
        borderRadius: 8,
        backgroundColor: colors().cardFace,
        boxShadow: '0 1px 2px rgb(0 0 0 / 6%), 0 4px 12px rgb(0 0 0 / 8%)',
        opacity: props.visible() && view() !== undefined ? 1 : 0,
        pointerEvents: 'none',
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
            color: color('cp-ink'),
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
            color: color('cp-ink-subtle'),
          }}
        >
          {view()?.reply?.trim() || NO_REPLY}
        </Text>
      </If>
    </View>
  )
}
