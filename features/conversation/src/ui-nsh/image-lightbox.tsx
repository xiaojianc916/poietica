import { Icon } from '@poietica/design-system/nsh'
import {
  Animated,
  createAnimatedValue,
  Easing,
  effect,
  Image,
  keymap,
  Overlay,
  reduceMotion,
  signal,
  Text,
  View,
} from 'nsh'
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

/*
 * 全屏图片灯箱：照原版 yet-another-react-lightbox（Zoom 与 Counter 插件）的交互与外观。
 *
 * 背景 82% 黑 + 2px 模糊；右上角工具条依次是放大、缩小、关闭（32 图标，8 内边距，悬停纯白，
 * 禁用 40% 白）；左上角计数「当前 / 总数」；多图时左右两侧上一张 / 下一张（到端点禁用）。
 * 滚轮、双击、按钮、+/- 键缩放；放大后拖动或方向键平移；1 倍时左右键翻页；Esc 关闭。
 * 图片四周留 8% 边距，1 倍不放大到源尺寸以上，最大放大到 4 倍源像素。
 */

const FADE_MS = 160
const ICON_SIZE = 32
const BUTTON_PAD = 8
const NAV_PAD_V = 24
const NAV_PAD_H = 16
const BUTTON_COLOR = 'hsla(0, 0%, 100%, 0.8)'
const BUTTON_ACTIVE = '#ffffff'
const BUTTON_DISABLED = 'hsla(0, 0%, 100%, 0.4)'
const BUTTON_SHADOW = 'drop-shadow(2px 2px 2px rgba(0, 0, 0, 0.8))'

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
  const viewport = signal<LightboxSize>({ width: 0, height: 0 })
  const natural = signal<LightboxSize | null>(null)
  const failed = signal(false)
  const zoom = signal(1)
  const offsetX = signal(0)
  const offsetY = signal(0)
  let closing = false
  let lastSlideKey = ''
  let lastSlideSrc = ''
  let dragLast: { readonly x: number; readonly y: number } | null = null

  const request = (): LightboxRequest => props.request() ?? { images: [], index: 0 }
  const total = (): number => request().images.length
  const index = (): number => clampSlideIndex(request().index, total())
  const current = (): LightboxImage | null => {
    const req = props.request()
    if (req === null || req.images.length === 0) return null
    return req.images[clampSlideIndex(req.index, req.images.length)] ?? null
  }
  const sourceSize = (): LightboxSize | null => {
    const loaded = natural()
    if (loaded !== null) return loaded
    const image = current()
    return image === null ? null : imageSizeFromSrc(image.src)
  }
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
      easing: Easing.out(Easing.ease),
    })
    animation.start()
    return () => animation.stop()
  })

  effect(() => {
    const image = current()
    const key = image === null ? '' : `${String(index())}:${image.src}`
    if (key === lastSlideKey) return
    const previousKey = lastSlideKey
    const previousSrc = lastSlideSrc
    lastSlideKey = key
    lastSlideSrc = image?.src ?? ''
    if (previousKey === '') return
    zoom.set(1)
    offsetX.set(0)
    offsetY.set(0)
    dragLast = null
    if (lastSlideSrc !== previousSrc) {
      natural.set(null)
      failed.set(false)
    }
  })

  effect(() => {
    const image = fitted()
    const vp = viewport()
    if (image.width <= 0 || image.height <= 0 || vp.width <= 0 || vp.height <= 0) return
    const next = clampZoomState(state(), maxZoom(), image, vp)
    if (next.zoom !== zoom()) zoom.set(next.zoom)
    if (next.offsets.x !== offsetX()) offsetX.set(next.offsets.x)
    if (next.offsets.y !== offsetY()) offsetY.set(next.offsets.y)
  })

  const requestClose = (): void => {
    if (closing) return
    closing = true
    if (reduceMotion()) {
      props.onClose()
      return
    }
    const animation = Animated.timing(phase, { toValue: 0, duration: FADE_MS, easing: Easing.linear })
    void animation.start().then(() => props.onClose())
  }

  const go = (delta: number): void => {
    if (closing) return
    const next = slideIndexAfter(index(), total(), delta)
    if (next !== index()) props.onIndexChange(next)
  }

  const applyZoomIn = (): void => {
    if (sourceSize() === null) return
    setState(zoomIn(state(), fitted(), viewport(), maxZoom()))
  }

  const applyZoomOut = (): void => {
    if (sourceSize() === null) return
    setState(zoomOut(state(), fitted(), viewport(), maxZoom()))
  }

  const applyResetZoom = (): void => {
    if (sourceSize() === null) return
    setState(zoomAtPoint(state(), 1, { x: 0, y: 0 }, fitted(), viewport(), maxZoom()))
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
    const currentZoom = zoom()
    const centerX = vp.width / 2 + offsetX() * currentZoom
    const centerY = vp.height / 2 + offsetY() * currentZoom
    const halfW = (image.width * currentZoom) / 2
    const halfH = (image.height * currentZoom) / 2
    const inside =
      image.width > 0 &&
      event.position.x >= centerX - halfW &&
      event.position.x <= centerX + halfW &&
      event.position.y >= centerY - halfH &&
      event.position.y <= centerY + halfH
    if (event.clickCount === 2 && inside && sourceSize() !== null) {
      setState(doubleClickZoom(state(), pointerOf(event.position), fitted(), vp, maxZoom()))
      return
    }
    if (!inside) requestClose()
  }

  const handleWheel = (event: {
    readonly position: { readonly x: number; readonly y: number }
    readonly delta: { readonly x: number; readonly y: number }
    readonly deltaMode: 'points' | 'lines'
  }): void => {
    if (closing || sourceSize() === null) return
    if (Math.abs(event.delta.y) <= Math.abs(event.delta.x)) return
    setState(
      wheelZoom(state(), event.delta.y, event.deltaMode, pointerOf(event.position), fitted(), viewport(), maxZoom()),
    )
  }

  const handlePinch = (event: {
    readonly position: { readonly x: number; readonly y: number }
    readonly delta: number
  }): void => {
    if (closing || sourceSize() === null || event.delta === 0) return
    const target = state().zoom * (1 + event.delta)
    setState(zoomAtPoint(state(), target, pointerOf(event.position), fitted(), viewport(), maxZoom()))
  }

  const handleMouseMove = (event: {
    readonly pagePosition: { readonly x: number; readonly y: number }
    readonly pressedButton: string | null
  }): void => {
    if (closing || zoom() <= 1.00001 || event.pressedButton !== 'left') {
      dragLast = null
      return
    }
    if (dragLast === null) {
      dragLast = { x: event.pagePosition.x, y: event.pagePosition.y }
      return
    }
    const dx = event.pagePosition.x - dragLast.x
    const dy = event.pagePosition.y - dragLast.y
    dragLast = { x: event.pagePosition.x, y: event.pagePosition.y }
    if (dx !== 0 || dy !== 0) pan(dx, dy)
  }

  const panDirection = (direction: 'left' | 'right' | 'up' | 'down'): void => {
    if (direction === 'left') pan(-KEYBOARD_PAN_DISTANCE, 0)
    else if (direction === 'right') pan(KEYBOARD_PAN_DISTANCE, 0)
    else if (direction === 'up') pan(0, -KEYBOARD_PAN_DISTANCE)
    else pan(0, KEYBOARD_PAN_DISTANCE)
  }

  const handleArrow = (direction: 'left' | 'right' | 'up' | 'down'): void => {
    if (closing) return
    if (zoom() > 1.00001) {
      panDirection(direction)
      return
    }
    if (direction === 'left') go(-1)
    else if (direction === 'right') go(1)
  }

  effect(() => {
    const unbinders = [
      keymap.bind('escape', requestClose, { when: 'always' }),
      keymap.bind('left', () => handleArrow('left'), { when: 'always', repeat: true }),
      keymap.bind('right', () => handleArrow('right'), { when: 'always', repeat: true }),
      keymap.bind('up', () => handleArrow('up'), { when: 'always', repeat: true }),
      keymap.bind('down', () => handleArrow('down'), { when: 'always', repeat: true }),
      keymap.bind('plus', applyZoomIn, { when: 'always' }),
      keymap.bind('shift+plus', applyZoomIn, { when: 'always' }),
      keymap.bind('minus', applyZoomOut, { when: 'always' }),
      keymap.bind('shift+minus', applyZoomOut, { when: 'always' }),
      keymap.bind('meta+plus', applyZoomIn, { when: 'always' }),
      keymap.bind('meta+minus', applyZoomOut, { when: 'always' }),
      keymap.bind('meta+0', applyResetZoom, { when: 'always' }),
    ]
    return () => {
      for (const unbind of unbinders) unbind()
    }
  })

  const base = () => fitted()
  const zoomNow = () => state().zoom
  const layerTransform = () => [{ scale: zoomNow() }, { translateX: offsetX() }, { translateY: offsetY() }]

  return (
    <Overlay class="inset-0" onCancel={requestClose} onPressOutside={requestClose}>
      <View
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
          backgroundColor: 'rgb(0 0 0 / 82%)',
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

        <View
          testID="image-lightbox-image-layer"
          style={{
            width: base().width > 0 ? base().width : 1,
            height: base().height > 0 ? base().height : 1,
            opacity: sourceSize() !== null && !failed() ? 1 : 0,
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
              natural.set({ width: event.size.width, height: event.size.height })
              failed.set(false)
            }}
            onError={() => failed.set(true)}
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          />
        </View>

        <If when={failed()}>
          <View style={{ alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Icon name="TriangleAlert" color="hsla(0, 0%, 100%, 0.8)" size={48} />
            <Text style={{ fontSize: 14, lineHeight: 20, color: 'hsla(0, 0%, 100%, 0.8)' }}>图片无法显示</Text>
          </View>
        </If>

        <View
          testID="image-lightbox-toolbar"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            flexDirection: 'row',
            alignItems: 'center',
            padding: BUTTON_PAD,
          }}
        >
          <ToolbarButton
            testID="image-lightbox-zoom-in"
            label="放大"
            icon="ZoomIn"
            disabled={sourceSize() === null || zoom() >= maxZoom() - 0.00001}
            onPress={applyZoomIn}
          />
          <ToolbarButton
            testID="image-lightbox-zoom-out"
            label="缩小"
            icon="ZoomOut"
            disabled={sourceSize() === null || zoom() <= 1.00001}
            onPress={applyZoomOut}
          />
          <ToolbarButton testID="image-lightbox-close" label="关闭" icon="X" disabled={false} onPress={requestClose} />
        </View>

        <If when={total() > 1}>
          <View
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              justifyContent: 'center',
              pointerEvents: 'box-none',
            }}
          >
            <ToolbarButton
              testID="image-lightbox-prev"
              label="上一张"
              icon="ChevronLeft"
              wide
              disabled={index() <= 0}
              onPress={() => go(-1)}
            />
          </View>
          <View
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              right: 0,
              justifyContent: 'center',
              pointerEvents: 'box-none',
            }}
          >
            <ToolbarButton
              testID="image-lightbox-next"
              label="下一张"
              icon="ChevronRight"
              wide
              disabled={index() >= total() - 1}
              onPress={() => go(1)}
            />
          </View>
        </If>

        <View
          testID="image-lightbox-counter"
          accessibilityElementsHidden
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            margin: BUTTON_PAD,
            padding: BUTTON_PAD,
            filter: BUTTON_SHADOW,
          }}
        >
          <Text style={{ fontSize: 16, lineHeight: ICON_SIZE, color: BUTTON_COLOR }}>
            {`${String(index() + 1)} / ${String(total())}`}
          </Text>
        </View>
      </View>
    </Overlay>
  )
}

function ToolbarButton(props: {
  readonly testID: string
  readonly label: string
  readonly icon: 'ZoomIn' | 'ZoomOut' | 'X' | 'ChevronLeft' | 'ChevronRight'
  readonly disabled: boolean
  readonly wide?: boolean
  readonly onPress: () => void
}) {
  const hovered = signal(false)
  const ink = () => {
    if (props.disabled) return BUTTON_DISABLED
    return hovered() ? BUTTON_ACTIVE : BUTTON_COLOR
  }
  return (
    <View
      testID={props.testID}
      role="button"
      focusable={!props.disabled}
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
        cursor: props.disabled ? 'default' : 'pointer',
        filter: BUTTON_SHADOW,
      }}
    >
      <Icon name={props.icon} color={ink()} size={ICON_SIZE} />
    </View>
  )
}
