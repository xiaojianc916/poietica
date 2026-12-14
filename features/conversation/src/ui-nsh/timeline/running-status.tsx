import { color } from '@poietica/design-system/nsh'
import { effect, Image, pixelRatio, signal, View } from 'nsh'
import { ShimmerText } from './shimmer-text'
import { WHALE_TAIL } from './whale-tail.generated'

/*
 * 对话最下面那一行「深度求索中，用时 N秒 ···」（原版 running-status.tsx / running-status.css）。
 *
 * 只要这一轮还在跑就挂在转录末尾；有起始时刻就报时长（秒针走本地时钟，每秒自己重画这一格），
 * 没有就只报那半句。它**不在虚拟列表里** —— 是常驻的最后一行，高度不参与行测量。
 *
 * 鲸鱼尾用原版同一份 60 帧 APNG（内嵌 data URI），nsh 没有 mask 动画，改走 Image 的 tintColor 上色；
 * 形状与动画都是原版那一份。
 */

/** 不足一秒也报 1 秒，屏幕上不出现「0秒」。 */
const MIN_RUN_MS = 1_000

/* 结尾那三个是 U+00B7 MIDDLE DOT，不是省略号：说「还在往外冒」，不是「这里被截断了」。 */
const TAIL = ' ···'

export interface RunningStatusProps {
  /** 还在跑的这一轮的起始时刻；缺席时只报「深度求索中」。 */
  readonly startedAt: number | null
  /** 上方已经有产出（不止是人说的话）：画那道分隔线。 */
  readonly divided: boolean
}

export function RunningStatus(props: RunningStatusProps) {
  /* 秒针：每秒重画这一格，不牵动整条时间线。 */
  const tick = signal(0)
  effect(() => {
    if (props.startedAt === null) return
    const timer = setInterval(() => tick.update((value) => value + 1), 1000)
    return () => clearInterval(timer)
  })

  const elapsed = (): number | null => {
    /* 读一次 tick：它变，这一格才重算。 */
    void tick()
    return props.startedAt === null ? null : Math.max(MIN_RUN_MS, Date.now() - props.startedAt)
  }

  return (
    <View testID="running-status" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
      <If when={props.divided}>
        {/* 上沿那道分隔线：只在它上面已经有产出时才画。 */}
        <View
          style={{
            width: '100%',
            height: 1,
            marginTop: 8,
            marginBottom: 10,
            backgroundColor: color('cp-running-rule'),
          }}
        />
      </If>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: pointsGap() }}>
        <WhaleTail />
        <ShimmerText
          active
          base={color('cp-deep-diving')}
          sweep={color('cp-deep-diving-shimmer')}
          testID="running-status-text"
          text={durationLabel(elapsed())}
          textStyle={{ fontSize: 12, lineHeight: 15, fontVariant: ['tabular-nums'] }}
        />
      </View>
    </View>
  )
}

/* 图标盒 14pt（DSH 的图标边长就是正文字号）；gap 读 --cp-control-gap。 */
function pointsGap(): number {
  return 6
}

function WhaleTail() {
  return (
    <Image
      src={sourceOf()}
      accessibilityLabel=""
      style={{ width: 14, height: 14, tintColor: color('cp-deep-diving') }}
    />
  )
}

/* 单档资产：APNG 只有一份，按 DPR 放大交给平台采样（与 mask 的行为一致）。 */
function sourceOf(): string {
  void pixelRatio()
  return WHALE_TAIL
}

/** 「深度求索中」/「深度求索中，用时 N秒 ···」；数字换等宽字（比例字会让整句左右抽动）。 */
function durationLabel(elapsed: number | null): string {
  if (elapsed === null) return '深度求索中'
  return `深度求索中，用时 ${formatDuration(elapsed)}${TAIL}`
}

/** 与 conversation-kit 的 formatRunDuration 同一档：小时/分/秒。 */
function formatDuration(ms: number): string {
  const total = Math.max(1, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${String(hours)}小时`)
  if (total >= 60) parts.push(`${String(minutes)}分`)
  parts.push(`${String(seconds)}秒`)
  return parts.join('')
}
