import { readThoughtSentence } from '@poietica/conversation-kit/thought-sentence'
import { color } from '@poietica/design-system/nsh'
import { Animated, computed, createAnimatedValue, Easing, effect, reduceMotion, signal, Text, View } from 'nsh'
import { ShimmerText } from './shimmer-text'
import { planWave, WAVE, waveSettledAt } from './wave-plan'

/*
 * 过程组头那一句「正在思考」的滚动行（原版 ticker/rolling-line.tsx + ticker-engine.ts 的原生版）。
 *
 * 思考句像显示屏一样往左滚：放得下时从头靠左；放不下时右端留 2.5em 的尾巴，最新字永远完整可见，左边缘直接裁。
 * 新到的字按原版同一组波浪参数分段错开淡入（320ms、30ms 步进、240ms 铺开；Text span 不认 AnimatedNode，
 * 用 30fps 的 rgba 重绘做同曲线淡入），新字使轨道变长时用原生 translateX 把布局左移补回再从右往左滑完。
 * 换句时旧句上滑淡出、新句自下滑入（260ms，原生 View 动画）。
 *
 * 首次挂载 / 格子复用回已落定的句子不重播；「正在思考」占位戴扫光，有字之后只靠滚动与波浪说「正在写」。
 */

export interface RollingThoughtProps {
  /** 这一条思考帧的身份：换帧或换句时旧句刷走。 */
  readonly frameKey: string
  /** 模型原始思考文本；显示的当前句由原版 readThoughtSentence 切出（抹掉 Markdown 记号、按句滚动）。 */
  readonly text: string
}

interface FadeSegment {
  readonly from: number
  readonly to: number
  readonly start: number
}

const LINE_HEIGHT = 23.1
const TAIL = 35
const ROLL_DISTANCE = 13.86
const ROLL_EASE = Easing.bezier(0.4, 0, 0.2, 1)

export function RollingThought(props: RollingThoughtProps) {
  /* 原文只往后长；当前句的 key 是它在原文里的起始偏移，同一句继续写 key 不变。 */
  const sentences = computed(() => readThoughtSentence(props.text))
  const lineKey = () => `thought:${props.frameKey}:${sentences().current.key}`
  const lineText = () => sentences().current.text || '正在思考'
  const placeholder = () => sentences().current.text === ''

  const boxWidth = signal(0)
  const textWidth = signal(0)
  const offset = createAnimatedValue(0)
  const fading = signal<readonly FadeSegment[]>([])
  const tick = signal(0)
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
  let fadeClock = 0
  let fadeSegments: FadeSegment[] = []
  let switchTimer: ReturnType<typeof setTimeout> | null = null
  let ticker: ReturnType<typeof setInterval> | null = null

  const stopTicker = (): void => {
    if (ticker !== null) {
      clearInterval(ticker)
      ticker = null
    }
  }

  const clearFade = (): void => {
    stopTicker()
    fadeClock = 0
    fadeSegments = []
    fading.set([])
  }

  const pump = (): void => {
    fadeClock += 33
    const held = fadeSegments.filter((segment) => fadeClock < waveSettledAt(segment, WAVE))
    if (held.length !== fadeSegments.length) {
      fadeSegments = held
      fading.set(held)
    }
    tick.update((value) => value + 1)
    if (fadeSegments.length === 0) stopTicker()
  }

  /* 换句：旧句保持位置向上刷走，新句从下方滑入。同一句的后续字符原地生长，不重播。 */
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
    if (reduceMotion()) {
      previous.set(null)
      return
    }
    previous.set(oldText)
    enterY.set(ROLL_DISTANCE)
    enterOpacity.set(0)
    exitY.set(0)
    exitOpacity.set(1)
    Animated.timing(enterY, { toValue: 0, duration: 260, easing: ROLL_EASE }).start()
    Animated.timing(enterOpacity, { toValue: 1, duration: 260, easing: ROLL_EASE }).start()
    Animated.timing(exitY, { toValue: -ROLL_DISTANCE, duration: 260, easing: ROLL_EASE }).start()
    Animated.timing(exitOpacity, { toValue: 0, duration: 260, easing: ROLL_EASE }).start()
    if (switchTimer !== null) clearTimeout(switchTimer)
    switchTimer = setTimeout(() => {
      previous.set(null)
      switchTimer = null
    }, 260)
  })

  /* 新字的波浪淡入：与回复正文同一份 planWave；淡完并回普通文本，长回复也不留下越来越多的 span。 */
  const appendWave = (text: string, known: number): void => {
    const now = Date.now()
    const plan = planWave(text, known, now, waveCursor, WAVE)
    waveCursor = plan.cursor
    for (const segment of plan.segments) {
      const delay = Math.max(0, segment.start - now)
      fadeSegments = [...fadeSegments, { from: segment.from, to: segment.to, start: fadeClock + delay }]
    }
    fading.set(fadeSegments)
    tick.update((value) => value + 1)
    if (ticker === null) ticker = setInterval(pump, 33)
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
    let known = 0
    while (known < waveText.length && known < text.length && waveText[known] === text[known]) known += 1
    if (known < waveText.length || text.length < waveText.length) {
      /* 前面的字被改写（Markdown 记号闭合重排）：从改写处重来；比旧文短时把越界的在淡段一并丢掉。 */
      clearFade()
      waveText = ''
      waveCursor = 0
    }
    if (text.length > known) {
      appendWave(text, known)
    }
  }

  effect(() => {
    ingestWave(lineKey(), placeholder() ? '' : lineText())
  })

  effect(() => () => {
    if (switchTimer !== null) clearTimeout(switchTimer)
    stopTicker()
  })

  const overflowing = () => boxWidth() > 0 && textWidth() + TAIL > boxWidth()
  const baseX = () => (overflowing() ? boxWidth() - TAIL - textWidth() : 0)
  const settledLength = () => fading()[0]?.from ?? lineText().length
  const fadeColor = (segment: FadeSegment): string => {
    void tick()
    const t = Math.min(1, Math.max(0, (fadeClock - segment.start) / WAVE.fadeMs))
    const alpha = 1 - (1 - t) ** 3
    const quiet = color('cp-timeline-quiet-text')
    if (alpha >= 1) return quiet
    return `color-mix(in srgb, ${quiet} ${(alpha * 100).toFixed(1)}%, transparent)`
  }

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
      {/* 不参与布局的自然宽度测量：测量副本不受容器的可收缩宽度约束。 */}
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

      {/* 旧句：换句那 260ms 里还在这一格，自原位上滑淡出。 */}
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
          <Text
            style={{ fontSize: 14, lineHeight: LINE_HEIGHT, numberOfLines: 1, color: color('cp-timeline-quiet-text') }}
          >
            {previous() ?? ''}
          </Text>
        </View>
      </If>

      {/* 当前句：宽度 = 文本 + 2.5em 尾巴；溢出时 baseX 把右端（含尾巴）钉在窗口右边。 */}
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
                  color: color('cp-timeline-quiet-text'),
                }}
              >
                {lineText().slice(0, settledLength())}
                {fading().map((segment) => (
                  <Text style={{ color: fadeColor(segment) }}>{lineText().slice(segment.from, segment.to)}</Text>
                ))}
              </Text>
            }
          >
            <ShimmerText
              active
              base={color('cp-timeline-quiet-text')}
              sweep={color('cp-ink')}
              text="正在思考"
              textStyle={{ width: textWidth(), fontSize: 14, lineHeight: LINE_HEIGHT, numberOfLines: 1 }}
            />
          </If>
        </View>
      </View>
    </View>
  )
}
