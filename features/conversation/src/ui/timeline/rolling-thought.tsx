import {
  Animated,
  type AnimatedValue,
  computed,
  createAnimatedValue,
  Easing,
  effect,
  reduceMotion,
  signal,
  Text,
  token,
  View,
} from 'nsh'
import { ShimmerText } from './shimmer-text'
import { readThoughtSentence } from './thought-sentence'
import { planWave, WAVE } from './wave-plan'

export interface RollingThoughtProps {
  readonly frameKey: string
  readonly text: string
}

interface FadeSegment {
  readonly from: number
  readonly to: number
  readonly anim: AnimatedValue
  settled: boolean
}

const LINE_HEIGHT = 23.1
const TAIL = 35
const ROLL_DISTANCE = 13.86
const ROLL_EASE = Easing.bezier(0.4, 0, 0.2, 1)

function commonPrefixLength(previous: string, next: string): number {
  if (next.length >= previous.length && next.startsWith(previous)) return previous.length
  let known = 0
  while (known < previous.length && known < next.length && previous[known] === next[known]) known += 1
  return known
}

export function RollingThought(props: RollingThoughtProps) {
  const sentences = computed(() => readThoughtSentence(props.text))
  const lineKey = () => `thought:${props.frameKey}:${sentences().current.key}`
  const lineText = () => sentences().current.text || '正在思考'
  const placeholder = () => sentences().current.text === ''

  const boxWidth = signal(0)
  const textWidth = signal(0)
  const offset = createAnimatedValue(0)
  const fading = signal<readonly FadeSegment[]>([])
  const previous = signal<string | null>(null)
  const enterY = createAnimatedValue(0)
  const enterOpacity = createAnimatedValue(1)
  const exitY = createAnimatedValue(0)
  const exitOpacity = createAnimatedValue(1)

  let activeKey = lineKey()
  let currentText = lineText()
  let waveKey = activeKey
  let waveText = placeholder() ? '' : currentText
  let waveCursor = 0
  let fadeSegments: FadeSegment[] = []
  let rollAnimation: ReturnType<typeof Animated.parallel> | null = null

  const clearFade = (): void => {
    if (fadeSegments.length === 0) return
    for (const segment of fadeSegments) segment.anim.stop()
    fadeSegments = []
    fading.set([])
  }

  const settle = (segment: FadeSegment): void => {
    segment.settled = true
  }

  const pruneSettled = (): void => {
    let settled = false
    for (const segment of fadeSegments) {
      if (segment.settled) settled = true
    }
    if (!settled) return
    for (const segment of fadeSegments) {
      if (segment.settled) segment.anim.stop()
    }
    fadeSegments = fadeSegments.filter((segment) => !segment.settled)
  }

  let rollSeq = 0
  effect(() => {
    const key = lineKey()
    const next = lineText()
    if (key === activeKey) {
      currentText = next
      return
    }
    const oldText = currentText
    activeKey = key
    currentText = next
    const seq = ++rollSeq
    if (reduceMotion()) {
      void Promise.resolve().then(() => {
        if (seq === rollSeq) previous.set(null)
      })
      return
    }
    void Promise.resolve().then(() => {
      if (seq === rollSeq) previous.set(oldText)
    })
    enterY.set(ROLL_DISTANCE)
    enterOpacity.set(0)
    exitY.set(0)
    exitOpacity.set(1)
    rollAnimation?.stop()
    const animation = Animated.parallel([
      Animated.timing(enterY, { toValue: 0, duration: 260, easing: ROLL_EASE }),
      Animated.timing(enterOpacity, { toValue: 1, duration: 260, easing: ROLL_EASE }),
      Animated.timing(exitY, { toValue: -ROLL_DISTANCE, duration: 260, easing: ROLL_EASE }),
      Animated.timing(exitOpacity, { toValue: 0, duration: 260, easing: ROLL_EASE }),
    ])
    rollAnimation = animation
    void animation.start().then((result) => {
      if (rollAnimation !== animation) return
      rollAnimation = null
      if (result.finished) previous.set(null)
    })
  })

  const appendWave = (text: string, known: number): void => {
    pruneSettled()
    const now = Date.now()
    const plan = planWave(text, known, now, waveCursor, WAVE)
    waveCursor = plan.cursor
    const added: FadeSegment[] = []
    for (const segment of plan.segments) {
      const anim = createAnimatedValue(0)
      const delay = Math.max(0, segment.start - now)
      const held: FadeSegment = { from: segment.from, to: segment.to, anim, settled: false }
      added.push(held)
      void anim.timing(1, { duration: WAVE.fadeMs, delay, easing: Easing.out(Easing.cubic) }).then((result) => {
        if (result.finished) settle(held)
      })
    }
    fadeSegments = [...fadeSegments, ...added]
    fading.set(fadeSegments)
    waveText = text
  }

  const ingestWave = (key: string, text: string): void => {
    if (key !== waveKey) {
      waveKey = key
      waveText = ''
      waveCursor = 0
      clearFade()
    }
    if (text === waveText) return
    if (reduceMotion()) {
      waveText = text
      clearFade()
      return
    }
    const known = commonPrefixLength(waveText, text)
    if (known < waveText.length || text.length < waveText.length) {
      clearFade()
      waveText = ''
      waveCursor = 0
    }
    if (text.length > known) {
      appendWave(text, known)
    }
  }

  effect(() => {
    const key = lineKey()
    const text = placeholder() ? '' : lineText()
    void reduceMotion()
    let active = true
    void Promise.resolve().then(() => {
      if (active) ingestWave(key, text)
    })
    return () => {
      active = false
    }
  })

  effect(() => () => {
    rollAnimation?.stop()
    clearFade()
  })

  const overflowing = () => boxWidth() > 0 && textWidth() + TAIL > boxWidth()
  const baseX = () => (overflowing() ? boxWidth() - TAIL - textWidth() : 0)
  const settledLength = () => fading()[0]?.from ?? lineText().length
  const measureText = (width: number): void => {
    const old = textWidth()
    if (!reduceMotion() && !placeholder() && old > 0 && width > old) {
      const delta = Math.min(TAIL, width - old)
      offset.set(delta)
      void offset.timing(0, {
        duration: Math.max(120, Math.min(260, 110 + delta * 5)),
        easing: Easing.out(Easing.cubic),
      })
    } else if (width < old || placeholder()) {
      offset.set(0)
    }
    textWidth.set(width)
  }

  return (
    <View
      testID={`rolling-${props.frameKey}`}
      onLayout={(event) => boxWidth.set(event.bounds.size.width)}
      style={{ flexShrink: 1, minWidth: 0, height: LINE_HEIGHT, overflow: 'hidden', justifyContent: 'center' }}
    >
      <View
        accessibilityElementsHidden
        style={{ position: 'absolute', left: 0, top: 0, width: 'max-content', opacity: 0, pointerEvents: 'none' }}
      >
        <Text
          onLayout={(event) => measureText(event.bounds.size.width)}
          style={{ width: 'max-content', fontSize: 14, lineHeight: LINE_HEIGHT, numberOfLines: 1 }}
        >
          {placeholder() ? '正在思考' : lineText()}
        </Text>
      </View>

      <If when={previous() !== null}>
        <View
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            height: LINE_HEIGHT,
            opacity: exitOpacity,
            transform: [{ translateY: exitY }, { translateX: baseX() }],
            pointerEvents: 'none',
          }}
        >
          <Text style={{ fontSize: 14, lineHeight: LINE_HEIGHT, numberOfLines: 1, color: token('cp-ink-subtle') }}>
            {previous() ?? ''}
          </Text>
        </View>
      </If>

      <View style={{ width: textWidth() + TAIL, transform: [{ translateX: baseX() }] }}>
        <View style={{ transform: [{ translateX: offset }, { translateY: enterY }], opacity: enterOpacity }}>
          <If
            when={placeholder()}
            else={
              <Text
                style={{
                  width: textWidth(),
                  fontSize: 14,
                  lineHeight: LINE_HEIGHT,
                  numberOfLines: 1,
                  color: token('cp-ink-subtle'),
                }}
              >
                {lineText().slice(0, settledLength())}
                {fading().map((segment) => (
                  <Text style={{ opacity: segment.anim }}>{lineText().slice(segment.from, segment.to)}</Text>
                ))}
              </Text>
            }
          >
            <ShimmerText
              active
              base={token('cp-ink-subtle')}
              sweep={token('foreground')}
              text="正在思考"
              textStyle={{ width: textWidth(), fontSize: 14, lineHeight: LINE_HEIGHT, numberOfLines: 1 }}
            />
          </If>
        </View>
      </View>
    </View>
  )
}
