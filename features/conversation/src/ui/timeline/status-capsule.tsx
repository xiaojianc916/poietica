import { hairline } from '@poietica/design-system'
import { effect, type JSX, reduceMotion, Scroll, signal, Text, token, View, windowSize } from 'nsh'
import { Popover } from 'nsh/base'
import { Button, Tooltip } from 'nsh-ui'

export type CapsuleId = 'goal' | 'todo' | 'git' | 'activity'

export interface StatusCapsuleShared {
  readonly openId: () => CapsuleId | null
  readonly setOpenId: (id: CapsuleId | null) => void
  readonly hidden: () => readonly CapsuleId[]
  readonly capsuleGap: () => number
  readonly rowGap: () => number
  readonly setRowWidth: (width: number) => void
  readonly reportWidth: (id: CapsuleId, full: number) => void
  readonly clearWidth: (id: CapsuleId) => void
}

const CAPSULE_MAX_WIDTH = 256
const CAPSULE_HEIGHT = 32
const CAPSULE_PAD_LEFT = 8
const CAPSULE_PAD_RIGHT = 10
const LABEL_FONT_SIZE = 14
const LABEL_LINE_HEIGHT = LABEL_FONT_SIZE * 1.625
const NARROW_BREAKPOINT = 640
const NARROW_CAPSULE_GAP = 4
const WIDE_CAPSULE_GAP = 6
const NARROW_ROW_GAP = 4
const WIDE_ROW_GAP = 8
const POPOVER_WIDTH = 320
const POPOVER_PADDING = 8
const POPOVER_MARGIN = 12
const POPOVER_OFFSET = 4
const POPOVER_VIEWPORT_GUTTER = 24
const POPOVER_MAX_VIEWPORT_RATIO = 0.6
const POPOVER_MIN_HEIGHT = 80
const CAPSULE_BACKDROP = 'blur(12px)'
const CAPSULE_TRANSITION_MS = 150
const CAPSULE_TRANSITION_EASE = 'cubic-bezier(0.4, 0, 0.2, 1)' as const
const CAPSULE_SHADOW_CLASS = 'shadow-composer-soft dark:shadow-composer-soft-dark'
const CAPSULE_HOVER_SHARE = 50

export function createStatusCapsuleShared(): StatusCapsuleShared {
  const openId = signal<CapsuleId | null>(null)
  const rowWidth = signal(0)
  const revision = signal(0)
  const widths = new Map<CapsuleId, number>()

  const narrow = (): boolean => {
    const width = rowWidth()
    return width > 0 && width <= NARROW_BREAKPOINT
  }
  const maxWidthOf = (id: CapsuleId): number => (id === 'activity' ? rowWidth() : CAPSULE_MAX_WIDTH)
  const hidden = (): readonly CapsuleId[] => {
    revision()
    const row = rowWidth()
    if (row <= 0 || widths.size === 0) return []
    const entries = [...widths.entries()]
    const total =
      entries.reduce((sum, [id, full]) => sum + Math.min(full, maxWidthOf(id)), 0) +
      Math.max(0, entries.length - 1) * (narrow() ? NARROW_ROW_GAP : WIDE_ROW_GAP)
    return entries
      .filter(([id, full]) => {
        if (id !== 'todo' && id !== 'git' && id !== 'activity') return false
        const max = maxWidthOf(id)
        return total > row + 0.5 || full > max + 0.5
      })
      .map(([id]) => id)
  }

  return {
    openId: () => openId(),
    setOpenId: (id) => openId.set(id),
    hidden,
    capsuleGap: () => (narrow() ? NARROW_CAPSULE_GAP : WIDE_CAPSULE_GAP),
    rowGap: () => (narrow() ? NARROW_ROW_GAP : WIDE_ROW_GAP),
    setRowWidth: (width) => rowWidth.set(width),
    reportWidth: (id, full) => {
      const previous = widths.get(id)
      if (previous !== undefined && Math.abs(previous - full) < 0.25) return
      widths.set(id, full)
      revision.update((value) => value + 1)
    },
    clearWidth: (id) => {
      if (!widths.delete(id)) return
      revision.update((value) => value + 1)
    },
  }
}

export interface StatusCapsuleProps {
  readonly shared: StatusCapsuleShared
  readonly id: CapsuleId
  readonly testID: string
  readonly icon: () => JSX.Element
  readonly label?: () => string
  readonly hasSecondary?: () => boolean
  readonly secondary?: () => JSX.Element
  readonly summary?: () => JSX.Element
  readonly measure?: () => JSX.Element
  readonly keepLabel?: boolean
  readonly hint?: () => string | undefined
  readonly popup: (close: () => void) => JSX.Element
}

function hoverBackground(): string {
  return `color-mix(in srgb, ${token('input-surface')} ${String(CAPSULE_HOVER_SHARE)}%, transparent)`
}

const LABEL_FADE = 16

// maskImage 的色标位置只认百分比或从线起点算的长度，不认 calc()：
// 按实测宽度把末尾 LABEL_FADE 点换算成百分比。
function labelFadeMask(width: number): string {
  const percent = Math.round(Math.max(0, ((width - LABEL_FADE) / width) * 1e4)) / 1e2
  return `linear-gradient(to right, black ${String(percent)}%, transparent)`
}

function labelTextStyle(
  overflow: boolean,
  hidden: boolean,
  width: number,
): {
  width: number | 'max-content' | '100%'
  fontSize: number
  lineHeight: number
  numberOfLines: number
  textOverflow: 'clip'
  color: string
  maskImage?: string
} {
  return {
    width: hidden ? 'max-content' : '100%',
    fontSize: LABEL_FONT_SIZE,
    lineHeight: LABEL_LINE_HEIGHT,
    numberOfLines: 1,
    textOverflow: 'clip',
    color: token('cp-timeline-body-ink'),
    ...(overflow && !hidden ? { maskImage: labelFadeMask(width) } : {}),
  }
}

function labelWrapperStyle(hidden: boolean): {
  minWidth: number
  overflow?: 'hidden'
  position?: 'absolute'
  left?: number
  top?: number
  width?: 'max-content'
  pointerEvents?: 'none'
  visibility?: 'hidden'
} {
  if (hidden) {
    return {
      minWidth: 0,
      position: 'absolute',
      left: 0,
      top: 0,
      width: 'max-content',
      pointerEvents: 'none',
      visibility: 'hidden',
    }
  }
  return { minWidth: 0, overflow: 'hidden' }
}

function measureWrapperStyle(): {
  position: 'absolute'
  left: number
  top: number
  opacity: number
  pointerEvents: 'none'
} {
  return {
    position: 'absolute',
    left: 0,
    top: 0,
    opacity: 0,
    pointerEvents: 'none',
  }
}

function measureTextStyle(): {
  width: 'max-content'
  fontSize: number
  lineHeight: number
  color: string
  fontVariant: 'tabular-nums'
} {
  return {
    width: 'max-content',
    fontSize: LABEL_FONT_SIZE,
    lineHeight: LABEL_LINE_HEIGHT,
    color: token('cp-timeline-body-ink'),
    fontVariant: 'tabular-nums',
  }
}

function secondaryWrapperStyle(): {
  flexShrink: number
  flexDirection: 'row'
  alignItems: 'center'
  gap: number
  fontVariant: 'tabular-nums'
} {
  return {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    fontVariant: 'tabular-nums',
  }
}

function contentMaxHeight(available: number): number {
  const cap = windowSize().height * POPOVER_MAX_VIEWPORT_RATIO
  const limit = available > 0 ? Math.min(cap, available) : cap
  return Math.max(POPOVER_MIN_HEIGHT, limit - POPOVER_PADDING * 2 - hairline() * 2)
}

interface TriggerStyleOptions {
  readonly columns: string
  readonly gap: number
  readonly open: boolean
  readonly keepLabel: boolean
  readonly hiddenLabel: boolean
  readonly reducedMotion: boolean
}

function capsuleTriggerStyle(options: TriggerStyleOptions): {
  position: 'relative'
  boxSizing: 'border-box'
  display: 'grid'
  gridTemplateColumns: string
  columnGap: number
  alignItems: 'center'
  height: number
  paddingTop?: number
  paddingBottom?: number
  minWidth?: number
  maxWidth: number | '100%'
  flexShrink: number
  paddingLeft: number
  paddingRight: number
  borderWidth: number
  borderColor: string
  borderRadius: number
  borderCurve: 'circular'
  backgroundColor: string
  backdropFilter: string
  transitionProperty: string
  transitionDuration: number
  transitionTimingFunction: 'cubic-bezier(0.4, 0, 0.2, 1)'
} {
  return {
    position: 'relative',
    boxSizing: 'border-box',
    display: 'grid',
    gridTemplateColumns: options.columns,
    columnGap: options.gap,
    alignItems: 'center',
    height: CAPSULE_HEIGHT,
    ...(options.keepLabel ? { paddingTop: 4, paddingBottom: 4, minWidth: 0 } : {}),
    maxWidth: options.keepLabel ? '100%' : CAPSULE_MAX_WIDTH,
    flexShrink: options.keepLabel || options.hiddenLabel ? 0 : 1,
    paddingLeft: CAPSULE_PAD_LEFT,
    paddingRight: CAPSULE_PAD_RIGHT,
    borderWidth: hairline(),
    borderColor: token('input-border'),
    borderRadius: token('radius-full'),
    borderCurve: 'circular',
    backgroundColor: options.open ? hoverBackground() : token('input-surface'),
    backdropFilter: CAPSULE_BACKDROP,
    transitionProperty: 'background-color, border-color',
    transitionDuration: options.reducedMotion ? 0 : CAPSULE_TRANSITION_MS,
    transitionTimingFunction: CAPSULE_TRANSITION_EASE,
  }
}

function popupStyleOf(): {
  boxSizing: 'border-box'
  width: number
  padding: number
  borderWidth: number
  borderColor: string
  borderRadius: number
  borderCurve: 'continuous'
  backgroundColor: string
  overflow: 'hidden'
} {
  return {
    boxSizing: 'border-box',
    width: Math.min(POPOVER_WIDTH, Math.max(0, windowSize().width - POPOVER_VIEWPORT_GUTTER)),
    padding: POPOVER_PADDING,
    borderWidth: hairline(),
    borderColor: token('menu-border'),
    borderRadius: token('radius-xl'),
    borderCurve: 'continuous',
    backgroundColor: token('menu'),
    overflow: 'hidden',
  }
}

function syncOpenId(shared: StatusCapsuleShared, id: CapsuleId, open: boolean): void {
  if (open) shared.setOpenId(id)
  else if (shared.openId() === id) shared.setOpenId(null)
}

function accessibilityLabelOf(
  hiddenLabel: boolean,
  hint: string | undefined,
  label: string | undefined,
): string | undefined {
  if (hint !== undefined) return hint
  return hiddenLabel ? label : undefined
}

export function StatusCapsule(props: StatusCapsuleProps) {
  const iconWidth = signal(16)
  const labelWidth = signal(0)
  const secondaryWidth = signal(0)
  const measureWidth = signal(0)
  const availableHeight = signal(0)
  const keepLabel = props.keepLabel === true
  const summaryMode = props.summary !== undefined

  const open = (): boolean => props.shared.openId() === props.id
  const hasSecondary = (): boolean => !summaryMode && props.secondary !== undefined && props.hasSecondary?.() === true
  const hiddenLabel = (): boolean =>
    !summaryMode && !keepLabel && props.id !== 'goal' && props.shared.hidden().includes(props.id)
  const fullWidth = (): number => {
    const secondary = hasSecondary()
    const border = hairline() * 2
    const fixed =
      iconWidth() +
      (secondary ? secondaryWidth() : 0) +
      CAPSULE_PAD_LEFT +
      CAPSULE_PAD_RIGHT +
      border +
      props.shared.capsuleGap() * (secondary ? 2 : 1)
    return fixed + measureWidth()
  }
  const columns = (): string => {
    if (summaryMode) return 'auto minmax(0, 1fr)'
    if (hiddenLabel()) return 'auto auto'
    if (hasSecondary()) return 'auto minmax(0, 1fr) auto'
    return 'auto minmax(0, 1fr)'
  }
  const labelOverflow = (): boolean => labelWidth() > 0 && measureWidth() > labelWidth() + 1
  const triggerStyle = (): ReturnType<typeof capsuleTriggerStyle> =>
    capsuleTriggerStyle({
      columns: columns(),
      gap: props.shared.capsuleGap(),
      open: open(),
      keepLabel,
      hiddenLabel: hiddenLabel(),
      reducedMotion: reduceMotion(),
    })

  effect(() => {
    const full = fullWidth()
    let active = true
    void Promise.resolve().then(() => {
      if (active) props.shared.reportWidth(props.id, full)
    })
    return () => {
      active = false
    }
  })
  effect(() => () => {
    props.shared.clearWidth(props.id)
  })
  effect(() => () => {
    if (props.shared.openId() === props.id) props.shared.setOpenId(null)
  })

  const hint = (): string | undefined => props.hint?.()
  const accessibilityLabel = (): string | undefined => accessibilityLabelOf(hiddenLabel(), hint(), props.label?.())
  const tooltip = (): JSX.Element | undefined => {
    const value = hint()
    return value === undefined ? undefined : <Tooltip>{value}</Tooltip>
  }
  const measureNode = (): JSX.Element => (props.measure !== undefined ? props.measure() : (props.label?.() ?? ''))
  const iconSlotStyle = () => ({
    height: 16,
    ...(props.id === 'activity' ? { minWidth: 16 } : { width: 16 }),
    flexShrink: 0,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  })

  const trigger = (
    <Button
      variant="ghost"
      testID={props.testID}
      accessibilityLabel={accessibilityLabel()}
      accessibilityState={{ expanded: open() }}
      tooltip={tooltip()}
      class={`h-auto justify-start p-0 font-normal ${CAPSULE_SHADOW_CLASS}`}
      hoverStyle={{
        backgroundColor: hoverBackground(),
        borderColor: token('input-border-hover'),
      }}
      style={triggerStyle()}
    >
      <View onLayout={(event) => iconWidth.set(event.bounds.size.width)} style={iconSlotStyle()}>
        {props.icon()}
      </View>
      {summaryMode ? (
        <View style={{ minWidth: 0, overflow: 'hidden' }}>{props.summary?.()}</View>
      ) : (
        <View onLayout={(event) => labelWidth.set(event.bounds.size.width)} style={labelWrapperStyle(hiddenLabel())}>
          <Text style={labelTextStyle(labelOverflow(), hiddenLabel(), labelWidth())}>{props.label?.() ?? ''}</Text>
        </View>
      )}
      {hasSecondary() ? (
        <View onLayout={(event) => secondaryWidth.set(event.bounds.size.width)} style={secondaryWrapperStyle()}>
          {props.secondary?.()}
        </View>
      ) : null}
      <View style={measureWrapperStyle()}>
        <Text onLayout={(event) => measureWidth.set(event.bounds.size.width)} style={measureTextStyle()}>
          {measureNode()}
        </Text>
      </View>
    </Button>
  )

  return (
    <Popover
      open={open()}
      onOpenChange={(event) => syncOpenId(props.shared, props.id, event.open)}
      placement="top"
      align="center"
      offset={POPOVER_OFFSET}
      margin={POPOVER_MARGIN}
      onPosition={(event) => availableHeight.set(event.available.height)}
      popupClass="shadow-status-panel dark:shadow-status-panel-dark"
      popupStyle={popupStyleOf()}
      trigger={trigger}
    >
      <Scroll style={{ width: '100%', maxHeight: contentMaxHeight(availableHeight()) }}>
        {props.popup(() => props.shared.setOpenId(null))}
      </Scroll>
    </Popover>
  )
}
