import { Pressable } from '@poietica/design-system'
import { Canvas, effect, reduceMotion, signal, token, type ViewRef } from 'nsh'
import { config, createEngine, type Engine } from './engine'

export const ENTRY_EMOTION_GROUPS = ['life', 'emotion'] as const

const TOUR_INTERVAL_MS = 3200
const SIZE = 144
const HALF = SIZE / 2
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
  let mounted = false
  let quiet = false
  let host: ViewRef | undefined
  let center: MascotPointer | null = null
  let pointer: MascotPointer | null = null
  let disposed = false

  const engine: Engine = createEngine({
    emotion: '02',
    shape: 'blob',
    onFrame: () => {
      if (mounted && !quiet) revision.update((value) => value + 1)
    },
  })

  const applyGaze = (): void => {
    if (pointer === null || center === null) {
      engine.clearGaze()
      return
    }
    engine.setGaze((pointer.x - center.x) / HALF, (pointer.y - center.y) / HALF)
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
    pointer = !reduced && follow ? (props.pointer?.() ?? null) : null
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
      onPress={() => engine.spin(1)}
      focusVisibleStyle={{
        outlineWidth: 2,
        outlineColor: token('primary'),
        outlineOffset: 4,
        outlineStyle: 'solid',
        borderRadius: token('radius-full'),
        borderCurve: 'circular',
      }}
      style={{ width: SIZE, height: SIZE, cursor: 'pointer' }}
    >
      <Canvas
        style={{ width: SIZE, height: SIZE, pointerEvents: 'none' }}
        draw={(cx, size) => {
          revision()
          engine.paint(cx, size)
        }}
      />
    </Pressable>
  )
}
