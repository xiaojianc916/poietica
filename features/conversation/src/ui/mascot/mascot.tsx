import { Pressable } from '@poietica/design-system'
import { Canvas, createAnimatedValue, effect, reduceMotion, signal, token, type ViewRef } from 'nsh'
import { config, createEngine, type Engine } from './engine'

export const ENTRY_EMOTION_GROUPS = ['life', 'emotion'] as const

const TOUR_INTERVAL_MS = 3200
const SIZE = 144
const BLEED = 56
const CANVAS_SIZE = SIZE + BLEED * 2
const GAZE_SPAN = SIZE * 0.6
const PRESS_SCALE = 0.94
const TOUR_IDS = ENTRY_EMOTION_GROUPS.flatMap((group) => config.list(group).map((def) => def.id))

export interface MascotPointer {
  readonly x: number
  readonly y: number
}

export interface MascotProps {
  readonly autoTour: () => boolean
  readonly followPointer: () => boolean
  readonly pointer?: () => MascotPointer | null
}

export function Mascot(props: MascotProps) {
  const revision = signal(0)
  const pressScale = createAnimatedValue(1)
  let mounted = false
  let quiet = false
  let host: ViewRef | undefined
  let center: MascotPointer | null = null
  let pointer: MascotPointer | null = null
  let disposed = false

  const engine: Engine = createEngine({
    emotion: '02',
    shape: 'blob',
    viewSize: SIZE,
    idle: true,
    onFrame: () => {
      if (mounted && !quiet) revision.update((value) => value + 1)
    },
  })

  const applyGaze = (): void => {
    if (pointer === null || center === null) {
      engine.clearGaze()
      return
    }
    engine.setGaze((pointer.x - center.x) / GAZE_SPAN, (pointer.y - center.y) / GAZE_SPAN)
  }

  const pressTo = (scale: number, stiffness: number, damping: number): void => {
    if (reduceMotion()) {
      pressScale.set(1)
      return
    }
    void pressScale.spring(scale, { stiffness, damping, mass: 0.7 })
  }

  const measure = (): void => {
    const node = host
    if (node === undefined) return
    void node
      .measure()
      .then((measured) => {
        if (disposed || measured === null) return
        center = {
          x: measured.pagePosition.x + measured.bounds.size.width / 2,
          y: measured.pagePosition.y + measured.bounds.size.height / 2,
        }
        applyGaze()
      })
      .catch(() => undefined)
  }

  effect(() => {
    mounted = true
    return () => {
      mounted = false
      disposed = true
      engine.destroy()
    }
  })

  effect(() => {
    const reduced = reduceMotion()
    quiet = true
    engine.setActive(!reduced)
    if (reduced) {
      pressScale.set(1)
      engine.stopTour()
      engine.clearGaze()
      engine.setEmotion('02')
      queueMicrotask(() => {
        if (mounted) revision.update((value) => value + 1)
      })
    }
    quiet = false
  })

  effect(() => {
    const reduced = reduceMotion()
    const wanted = !reduced && props.autoTour()
    if (wanted) engine.startTour(TOUR_IDS, TOUR_INTERVAL_MS)
    else engine.stopTour()
    return () => engine.stopTour()
  })

  effect(() => {
    const reduced = reduceMotion()
    const follow = props.followPointer()
    const point = !reduced && follow ? (props.pointer?.() ?? null) : null
    pointer = point
    if (point !== null) engine.resetIdle()
    applyGaze()
  })

  return (
    <Pressable
      testID="mascot"
      accessibilityLabel="球球吉祥物，点击旋转"
      focusable
      ref={(node) => {
        host = node
        measure()
      }}
      onLayout={() => measure()}
      onPressDown={() => pressTo(PRESS_SCALE, 700, 30)}
      onPressUp={() => pressTo(1, 520, 26)}
      onPress={() => {
        engine.resetIdle()
        engine.spin(1)
      }}
      focusVisibleStyle={{
        outlineWidth: 2,
        outlineColor: token('primary'),
        outlineOffset: 4,
        outlineStyle: 'solid',
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
      }}
      style={{ width: SIZE, height: SIZE, position: 'relative', cursor: 'pointer' }}
    >
      <Canvas
        style={{
          position: 'absolute',
          left: -BLEED,
          top: -BLEED,
          width: CANVAS_SIZE,
          height: CANVAS_SIZE,
          pointerEvents: 'none',
          transform: [{ scale: pressScale }],
        }}
        draw={(cx, size) => {
          revision()
          engine.paint(cx, size)
        }}
      />
    </Pressable>
  )
}
