import { Icon, Pressable } from '@poietica/design-system'
import {
  Animated,
  type AnimatedValue,
  createAnimatedValue,
  Easing,
  effect,
  Image,
  keymap,
  Overlay,
  reduceMotion,
  setAccessibilityFocus,
  signal,
  Text,
  token,
  View,
  type ViewRef,
} from 'nsh'
import { titleBar } from 'nsh/desktop'
import {
  clampSlideIndex,
  clampZoomState,
  doubleClickZoom,
  fitImageRect,
  imageSizeFromSrc,
  KEYBOARD_PAN_DISTANCE,
  type LightboxImage,
  type LightboxOffsets,
  type LightboxRequest,
  type LightboxSize,
  type LightboxZoomState,
  lightboxArea,
  maxZoomOf,
  panBy,
  slideIndexAfter,
  wheelZoom,
  zoomAtPoint,
  zoomIn,
  zoomOut,
} from './lightbox-model'

const FADE_MS = 160
const SLIDE_MS = 260
const SLIDE_DISTANCE_RATIO = 1.3
const SPINNER_DELAY_MS = 800
const ICON_SIZE = 32
const BUTTON_PAD = 8
const NAV_PAD_V = 24
const NAV_PAD_H = 16
const FADE_EASE = Easing.bezier(0.25, 0.1, 0.25, 1)
const SLIDE_EASE = Easing.bezier(0.42, 0, 0.58, 1)
const ZERO_SIZE: LightboxSize = { width: 0, height: 0 }

function slideKeyOf(image: LightboxImage | null, index: number): string {
  return image === null ? '' : `${String(index)}:${image.src}`
}

function outgoingSizeOf(outgoing: { readonly fitted: LightboxSize } | null): LightboxSize {
  return outgoing === null ? ZERO_SIZE : outgoing.fitted
}

function dropShadowFilter(): string {
  return `drop-shadow(2px 2px 2px ${token('lightbox-shadow')})`
}

const PAN_STEPS: Readonly<Record<'left' | 'right' | 'up' | 'down', { readonly dx: number; readonly dy: number }>> = {
  left: { dx: -KEYBOARD_PAN_DISTANCE, dy: 0 },
  right: { dx: KEYBOARD_PAN_DISTANCE, dy: 0 },
  up: { dx: 0, dy: -KEYBOARD_PAN_DISTANCE },
  down: { dx: 0, dy: KEYBOARD_PAN_DISTANCE },
}

function arrowHandlerOf(deps: {
  readonly closing: () => boolean
  readonly zoomed: () => boolean
  readonly pan: (dx: number, dy: number) => void
  readonly go: (delta: number) => void
}): (direction: 'left' | 'right' | 'up' | 'down') => void {
  return (direction) => {
    if (deps.closing()) return
    if (deps.zoomed()) {
      const step = PAN_STEPS[direction]
      deps.pan(step.dx, step.dy)
      return
    }
    if (direction === 'left' || direction === 'right') deps.go(direction === 'left' ? -1 : 1)
  }
}

function bindLightboxKeys(handlers: {
  readonly close: () => void
  readonly arrow: (direction: 'left' | 'right' | 'up' | 'down') => void
  readonly zoomIn: () => void
  readonly zoomOut: () => void
  readonly resetZoom: () => void
}): () => void {
  const unbinders = [
    keymap.bind('escape', handlers.close, { when: 'always' }),
    keymap.bind('left', () => handlers.arrow('left'), { when: 'always', repeat: true }),
    keymap.bind('right', () => handlers.arrow('right'), { when: 'always', repeat: true }),
    keymap.bind('up', () => handlers.arrow('up'), { when: 'always', repeat: true }),
    keymap.bind('down', () => handlers.arrow('down'), { when: 'always', repeat: true }),
    keymap.bind('plus', handlers.zoomIn, { when: 'always' }),
    keymap.bind('shift+plus', handlers.zoomIn, { when: 'always' }),
    keymap.bind('minus', handlers.zoomOut, { when: 'always' }),
    keymap.bind('shift+minus', handlers.zoomOut, { when: 'always' }),
    keymap.bind('meta+plus', handlers.zoomIn, { when: 'always' }),
    keymap.bind('meta+minus', handlers.zoomOut, { when: 'always' }),
    keymap.bind('meta+0', handlers.resetZoom, { when: 'always' }),
  ]
  return () => {
    for (const unbind of unbinders) unbind()
  }
}

function pointInsideImage(
  position: { readonly x: number; readonly y: number },
  image: LightboxSize,
  viewport: LightboxSize,
  zoom: number,
  offsets: LightboxOffsets,
): boolean {
  const centerX = viewport.width / 2 + offsets.x * zoom
  const centerY = viewport.height / 2 + offsets.y * zoom
  const halfW = (image.width * zoom) / 2
  const halfH = (image.height * zoom) / 2
  return (
    image.width > 0 &&
    position.x >= centerX - halfW &&
    position.x <= centerX + halfW &&
    position.y >= centerY - halfH &&
    position.y <= centerY + halfH
  )
}

function closeWithFade(phase: AnimatedValue, done: () => void): void {
  if (reduceMotion()) {
    done()
    return
  }
  const animation = Animated.timing(phase, { toValue: 0, duration: FADE_MS, easing: FADE_EASE })
  void animation.start().then(done)
}

interface SlideSnapshot {
  readonly key: string
  readonly src: string
  readonly image: LightboxImage | null
  readonly index: number
  readonly size: LightboxSize | null
}

interface SlideChange {
  readonly resetZoom: boolean
  readonly resetNatural: boolean
  readonly outgoing: { readonly image: LightboxImage; readonly fitted: LightboxSize } | null
  readonly distance: number
}

const EMPTY_SLIDE: SlideSnapshot = { key: '', src: '', image: null, index: 0, size: null }

function slideSnapshotOf(image: LightboxImage | null, index: number, loadedSize: LightboxSize | null): SlideSnapshot {
  return {
    key: slideKeyOf(image, index),
    src: image?.src ?? '',
    image,
    index,
    size: loadedSize ?? (image === null ? null : imageSizeFromSrc(image.src)),
  }
}

function slideChangeOf(previous: SlideSnapshot, next: SlideSnapshot, viewport: LightboxSize): SlideChange {
  const moving = previous.key !== ''
  if (!moving) return { resetZoom: false, resetNatural: false, outgoing: null, distance: 0 }
  const animatable = !reduceMotion() && next.image !== null && previous.image !== null && viewport.width > 0
  const distance = (next.index >= previous.index ? 1 : -1) * viewport.width * SLIDE_DISTANCE_RATIO
  return {
    resetZoom: true,
    resetNatural: previous.src !== next.src,
    outgoing: animatable
      ? { image: previous.image as LightboxImage, fitted: fitImageRect(previous.size, lightboxArea(viewport)) }
      : null,
    distance,
  }
}

function clampedZoomState(
  image: LightboxSize,
  viewport: LightboxSize,
  state: LightboxZoomState,
  maxZoom: number,
): LightboxZoomState | null {
  if (image.width <= 0 || image.height <= 0 || viewport.width <= 0 || viewport.height <= 0) return null
  const next = clampZoomState(state, maxZoom, image, viewport)
  const same = next.zoom === state.zoom && next.offsets.x === state.offsets.x && next.offsets.y === state.offsets.y
  return same ? null : next
}

function stageAction(clickCount: number, inside: boolean, hasSource: boolean): 'zoom' | 'close' | 'none' {
  if (clickCount === 2 && inside && hasSource) return 'zoom'
  return inside ? 'none' : 'close'
}

function zoomStep(
  kind: 'in' | 'out' | 'reset',
  state: LightboxZoomState,
  image: LightboxSize,
  viewport: LightboxSize,
  maxZoom: number,
): LightboxZoomState {
  if (kind === 'in') return zoomIn(state, image, viewport, maxZoom)
  if (kind === 'out') return zoomOut(state, image, viewport, maxZoom)
  return zoomAtPoint(state, 1, { x: 0, y: 0 }, image, viewport, maxZoom)
}

function wheelZooms(delta: { readonly x: number; readonly y: number }): boolean {
  return Math.abs(delta.y) > Math.abs(delta.x)
}

function pinchTarget(zoom: number, delta: number): number | null {
  return delta === 0 ? null : zoom * (1 + delta)
}

function nextDrag(
  last: { readonly x: number; readonly y: number } | null,
  event: {
    readonly pagePosition: { readonly x: number; readonly y: number }
    readonly pressedButton: string | null
  },
  zoomed: boolean,
  closing: boolean,
): { readonly point: { readonly x: number; readonly y: number } | null; readonly dx: number; readonly dy: number } {
  if (closing || !zoomed || event.pressedButton !== 'left') return { point: null, dx: 0, dy: 0 }
  if (last === null) return { point: event.pagePosition, dx: 0, dy: 0 }
  return {
    point: event.pagePosition,
    dx: event.pagePosition.x - last.x,
    dy: event.pagePosition.y - last.y,
  }
}

function imageOfRequest(request: LightboxRequest | null): LightboxImage | null {
  if (request === null || request.images.length === 0) return null
  return request.images[clampSlideIndex(request.index, request.images.length)] ?? null
}

function sourceSizeOf(natural: LightboxSize | null, image: LightboxImage | null): LightboxSize | null {
  if (natural !== null) return natural
  return image === null ? null : imageSizeFromSrc(image.src)
}

export interface ImageLightboxProps {
  readonly request: () => LightboxRequest | null
  readonly onIndexChange: (index: number) => void
  readonly onClose: () => void
}

export function ImageLightbox(props: ImageLightboxProps) {
  return (
    <If when={props.request()}>
      {() => <LightboxBody request={props.request} onIndexChange={props.onIndexChange} onClose={props.onClose} />}
    </If>
  )
}

function LightboxBody(props: ImageLightboxProps) {
  const phase = createAnimatedValue(0)
  const slideInX = createAnimatedValue(0)
  const slideOutX = createAnimatedValue(0)
  const viewport = signal<LightboxSize>({ width: 0, height: 0 })
  const natural = signal<LightboxSize | null>(null)
  const loaded = signal(false)
  const failed = signal(false)
  const showLoading = signal(false)
  const outgoing = signal<{ readonly image: LightboxImage; readonly fitted: LightboxSize } | null>(null)
  const zoom = signal(1)
  const offsetX = signal(0)
  const offsetY = signal(0)
  let closing = false
  let snapshot: SlideSnapshot = EMPTY_SLIDE
  let loadedSize: LightboxSize | null = null
  let slideAnimation: ReturnType<typeof Animated.parallel> | null = null
  let dragLast: { readonly x: number; readonly y: number } | null = null

  const request = (): LightboxRequest => props.request() ?? { images: [], index: 0 }
  const total = (): number => request().images.length
  const index = (): number => clampSlideIndex(request().index, total())
  const current = (): LightboxImage | null => imageOfRequest(props.request())
  const sourceSize = (): LightboxSize | null => sourceSizeOf(natural(), current())
  const area = (): LightboxSize => lightboxArea(viewport())
  const fitted = (): LightboxSize => fitImageRect(sourceSize(), area())
  const maxZoom = (): number => maxZoomOf(sourceSize(), fitted())
  const state = (): LightboxZoomState => ({ zoom: zoom(), offsets: { x: offsetX(), y: offsetY() } })
  const setState = (next: LightboxZoomState): void => {
    zoom.set(next.zoom)
    offsetX.set(next.offsets.x)
    offsetY.set(next.offsets.y)
  }
  const pointerOf = (position: { readonly x: number; readonly y: number }): LightboxOffsets => ({
    x: position.x - viewport().width / 2,
    y: position.y - viewport().height / 2,
  })

  effect(() => {
    const animation = Animated.timing(phase, {
      toValue: 1,
      duration: reduceMotion() ? 0 : FADE_MS,
      easing: FADE_EASE,
    })
    animation.start()
    return () => animation.stop()
  })

  const root = signal<ViewRef | null>(null)
  effect(() => {
    const node = root()
    if (node !== null) setAccessibilityFocus(node)
  })

  effect(() => {
    const image = current()
    const next = slideSnapshotOf(image, index(), loadedSize)
    const previous = snapshot
    if (next.key === previous.key) return
    const change = slideChangeOf(previous, next, viewport())
    snapshot = next
    let active = true
    void Promise.resolve().then(() => {
      if (active) applySlideChange(change, image)
    })
    return () => {
      active = false
    }
  })

  function applySlideChange(change: SlideChange, image: LightboxImage | null): void {
    if (slideAnimation !== null) {
      slideAnimation.stop()
      slideAnimation = null
    }
    outgoing.set(null)
    slideInX.set(0)
    slideOutX.set(0)
    if (change.resetZoom) {
      zoom.set(1)
      offsetX.set(0)
      offsetY.set(0)
      dragLast = null
    }
    if (change.resetNatural) {
      natural.set(null)
      loaded.set(false)
      failed.set(false)
      loadedSize = null
    }
    if (change.outgoing === null || image === null) return
    outgoing.set(change.outgoing)
    slideInX.set(change.distance)
    const animation = Animated.parallel([
      Animated.timing(slideInX, { toValue: 0, duration: SLIDE_MS, easing: SLIDE_EASE }),
      Animated.timing(slideOutX, { toValue: -change.distance, duration: SLIDE_MS, easing: SLIDE_EASE }),
    ])
    slideAnimation = animation
    void animation.start().then(() => {
      if (slideAnimation !== animation) return
      slideAnimation = null
      outgoing.set(null)
      slideInX.set(0)
      slideOutX.set(0)
    })
  }

  effect(() => {
    const image = current()
    const loading = image !== null && !loaded() && !failed()
    let active = true
    void Promise.resolve().then(() => {
      if (active) showLoading.set(false)
    })
    if (!loading) {
      return () => {
        active = false
      }
    }
    const timer = setTimeout(() => {
      if (active) showLoading.set(true)
    }, SPINNER_DELAY_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  })

  effect(() => {
    void fitted()
    void viewport()
    void state()
    void maxZoom()
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      const next = clampedZoomState(fitted(), viewport(), state(), maxZoom())
      if (next !== null) setState(next)
    })
    return () => {
      active = false
    }
  })

  const requestClose = (): void => {
    if (closing) return
    closing = true
    closeWithFade(phase, props.onClose)
  }

  const go = (delta: number): void => {
    if (closing) return
    const next = slideIndexAfter(index(), total(), delta)
    if (next !== index()) props.onIndexChange(next)
  }

  const applyZoom = (kind: 'in' | 'out' | 'reset'): void => {
    if (sourceSize() === null) return
    setState(zoomStep(kind, state(), fitted(), viewport(), maxZoom()))
  }

  const pan = (dx: number, dy: number): void => {
    if (zoom() <= 1.00001) return
    setState(panBy(state(), dx, dy, fitted(), viewport()))
  }

  const handleStagePress = (event: {
    readonly position: { readonly x: number; readonly y: number }
    readonly clickCount: number
  }): void => {
    if (closing) return
    const image = fitted()
    const vp = viewport()
    const inside = pointInsideImage(event.position, image, vp, zoom(), { x: offsetX(), y: offsetY() })
    const action = stageAction(event.clickCount, inside, sourceSize() !== null)
    if (action === 'zoom') {
      setState(doubleClickZoom(state(), pointerOf(event.position), fitted(), vp, maxZoom()))
      return
    }
    if (action === 'close') requestClose()
  }

  const handleWheel = (event: {
    readonly position: { readonly x: number; readonly y: number }
    readonly delta: { readonly x: number; readonly y: number }
    readonly deltaMode: 'points' | 'lines'
  }): void => {
    if (closing || sourceSize() === null) return
    if (!wheelZooms(event.delta)) return
    setState(
      wheelZoom(state(), event.delta.y, event.deltaMode, pointerOf(event.position), fitted(), viewport(), maxZoom()),
    )
  }

  const handlePinch = (event: {
    readonly position: { readonly x: number; readonly y: number }
    readonly delta: number
  }): void => {
    if (closing || sourceSize() === null) return
    const target = pinchTarget(state().zoom, event.delta)
    if (target === null) return
    setState(zoomAtPoint(state(), target, pointerOf(event.position), fitted(), viewport(), maxZoom()))
  }

  const handleMouseMove = (event: {
    readonly pagePosition: { readonly x: number; readonly y: number }
    readonly pressedButton: string | null
  }): void => {
    const drag = nextDrag(dragLast, event, zoom() > 1.00001, closing)
    dragLast = drag.point
    if (drag.dx !== 0 || drag.dy !== 0) pan(drag.dx, drag.dy)
  }

  const arrowHandler = arrowHandlerOf({
    closing: () => closing,
    zoomed: () => zoom() > 1.00001,
    pan,
    go,
  })

  effect(() =>
    bindLightboxKeys({
      close: requestClose,
      arrow: arrowHandler,
      zoomIn: () => applyZoom('in'),
      zoomOut: () => applyZoom('out'),
      resetZoom: () => applyZoom('reset'),
    }),
  )

  const base = () => fitted()
  const zoomNow = () => state().zoom
  const layerTransform = () => [
    { translateX: slideInX },
    { scale: zoomNow() },
    { translateX: offsetX() },
    { translateY: offsetY() },
  ]

  return (
    <Overlay class="inset-0" onCancel={requestClose} onPressOutside={requestClose}>
      <View
        ref={(node) => root.set(node ?? null)}
        testID="image-lightbox"
        accessibilityLabel="图片预览"
        accessibilityValue={{
          min: 100,
          max: Math.round(maxZoom() * 100),
          now: Math.round(zoom() * 100),
          text: `${String(Math.round(zoom() * 100))}%`,
        }}
        onWheel={handleWheel}
        onPinch={handlePinch}
        onMouseMove={handleMouseMove}
        onMouseUp={() => {
          dragLast = null
        }}
        onLayout={(event) => {
          viewport.set({ width: event.bounds.size.width, height: event.bounds.size.height })
        }}
        style={{
          flex: 1,
          position: 'relative',
          backgroundColor: token('lightbox-scrim'),
          backdropFilter: 'blur(2px)',
          opacity: phase,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          testID="image-lightbox-press"
          onPress={handleStagePress}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
        />

        {outgoing() === null ? null : (
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              transform: [{ translateX: slideOutX }],
            }}
          >
            <View
              style={{
                width: outgoingSizeOf(outgoing()).width > 0 ? outgoingSizeOf(outgoing()).width : 1,
                height: outgoingSizeOf(outgoing()).height > 0 ? outgoingSizeOf(outgoing()).height : 1,
              }}
            >
              <Image
                src={outgoing()?.image.src ?? ''}
                fadeDuration={0}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            </View>
          </View>
        )}

        <View
          testID="image-lightbox-image-layer"
          style={{
            width: base().width > 0 ? base().width : 1,
            height: base().height > 0 ? base().height : 1,
            opacity: loaded() && !failed() ? 1 : 0,
            pointerEvents: 'none',
            transform: layerTransform(),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Image
            testID="image-lightbox-image"
            src={current()?.src ?? ''}
            accessibilityLabel={current()?.alt ?? '图片预览'}
            fadeDuration={0}
            onLoad={(event) => {
              const size = { width: event.size.width, height: event.size.height }
              loadedSize = size
              natural.set(size)
              loaded.set(true)
              failed.set(false)
            }}
            onError={() => {
              loadedSize = null
              loaded.set(false)
              failed.set(true)
            }}
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          />
        </View>

        {showLoading() && !failed() ? (
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <View class="animate-spin motion-reduce:animate-none">
              <Icon name="LightboxLoading" color={token('lightbox-ink')} size={ICON_SIZE} />
            </View>
          </View>
        ) : null}

        <If when={failed()}>
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <Icon name="LightboxError" color={token('lightbox-error')} size={48} />
          </View>
        </If>

        <LightboxChrome index={index} total={total} onClose={requestClose} onGo={go} />
      </View>
    </Overlay>
  )
}

function LightboxChrome(props: {
  readonly index: () => number
  readonly total: () => number
  readonly onClose: () => void
  readonly onGo: (delta: number) => void
}) {
  const chrome = () => titleBar()
  const top = (): number => chrome().height + BUTTON_PAD
  return (
    <>
      <View
        testID="image-lightbox-toolbar"
        style={{
          position: 'absolute',
          top: top(),
          right: chrome().right + BUTTON_PAD,
          flexDirection: 'row',
          alignItems: 'center',
          padding: 0,
        }}
      >
        <ToolbarButton
          testID="image-lightbox-close"
          label="关闭"
          icon="LightboxClose"
          disabled={false}
          onPress={props.onClose}
        />
      </View>

      <NavButton
        testID="image-lightbox-prev"
        label="上一张"
        icon="LightboxPrevious"
        edge="left"
        disabled={props.index() <= 0}
        onPress={() => props.onGo(-1)}
      />
      <NavButton
        testID="image-lightbox-next"
        label="下一张"
        icon="LightboxNext"
        edge="right"
        disabled={props.index() >= props.total() - 1}
        onPress={() => props.onGo(1)}
      />

      <View
        testID="image-lightbox-counter"
        accessibilityElementsHidden
        style={{
          position: 'absolute',
          top: top(),
          left: chrome().left + BUTTON_PAD,
          padding: BUTTON_PAD,
          filter: dropShadowFilter(),
        }}
      >
        <Text style={{ fontSize: 16, lineHeight: ICON_SIZE, color: token('lightbox-ink') }}>
          {`${String(props.index() + 1)} / ${String(props.total())}`}
        </Text>
      </View>
    </>
  )
}

function NavButton(props: {
  readonly testID: string
  readonly label: string
  readonly icon: 'LightboxPrevious' | 'LightboxNext'
  readonly edge: 'left' | 'right'
  readonly disabled: boolean
  readonly onPress: () => void
}) {
  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        [props.edge]: 0,
        justifyContent: 'center',
        pointerEvents: 'box-none',
      }}
    >
      <ToolbarButton
        testID={props.testID}
        label={props.label}
        icon={props.icon}
        wide
        disabled={props.disabled}
        onPress={props.onPress}
      />
    </View>
  )
}

function ToolbarButton(props: {
  readonly testID: string
  readonly label: string
  readonly icon: 'LightboxClose' | 'LightboxPrevious' | 'LightboxNext'
  readonly disabled: boolean
  readonly wide?: boolean
  readonly onPress: () => void
}) {
  const hovered = signal(false)
  const ink = () => {
    if (props.disabled) return token('lightbox-ink-disabled')
    return hovered() ? token('lightbox-ink-active') : token('lightbox-ink')
  }
  return (
    <Pressable
      testID={props.testID}
      focusable={!props.disabled}
      disabled={props.disabled}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={() => {
        if (props.disabled) return
        props.onPress()
      }}
      style={{
        width: props.wide === true ? ICON_SIZE + NAV_PAD_H * 2 : ICON_SIZE + BUTTON_PAD * 2,
        height: props.wide === true ? ICON_SIZE + NAV_PAD_V * 2 : ICON_SIZE + BUTTON_PAD * 2,
        alignItems: 'center',
        justifyContent: 'center',
        filter: `drop-shadow(2px 2px 2px ${token('lightbox-shadow')})`,
      }}
    >
      <Icon name={props.icon} color={ink()} size={ICON_SIZE} />
    </Pressable>
  )
}
