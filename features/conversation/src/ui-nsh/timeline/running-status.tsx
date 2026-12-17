import { color } from '@poietica/design-system/nsh'
import { effect, Image, pixelRatio, signal, View } from 'nsh'
import { ShimmerText } from './shimmer-text'
import { WHALE_TAIL } from './whale-tail.generated'

const MIN_RUN_MS = 1_000

const TAIL = ' ···'

export interface RunningStatusProps {
  readonly startedAt: number | null
  readonly divided: boolean
}

export function RunningStatus(props: RunningStatusProps) {
  const tick = signal(0)
  effect(() => {
    if (props.startedAt === null) return
    const timer = setInterval(() => tick.update((value) => value + 1), 1000)
    return () => clearInterval(timer)
  })

  const elapsed = (): number | null => {
    void tick()
    return props.startedAt === null ? null : Math.max(MIN_RUN_MS, Date.now() - props.startedAt)
  }

  return (
    <View testID="running-status" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
      <If when={props.divided}>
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

function sourceOf(): string {
  void pixelRatio()
  return WHALE_TAIL
}

function durationLabel(elapsed: number | null): string {
  if (elapsed === null) return '深度求索中'
  return `深度求索中，用时 ${formatDuration(elapsed)}${TAIL}`
}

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
