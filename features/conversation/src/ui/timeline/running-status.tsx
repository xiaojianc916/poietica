import { AgentLoader } from '@poietica/design-system'
import { computed, effect, linkedSignal, signal, Text, token, View } from 'nsh'
import type { InteractionJSON, Row } from './model'
import { runningLoaderStatus } from './running-status-model'
import { ShimmerText } from './shimmer-text'

export interface RunningStatusProps {
  readonly divided: boolean
  readonly rows: readonly Row[]
  readonly approval: InteractionJSON | null
}

export function RunningStatus(props: RunningStatusProps) {
  const status = computed(() => runningLoaderStatus(props.rows, props.approval))
  const stepKey = computed(() => status().key)
  const stepStart = linkedSignal(() => {
    stepKey()
    return Date.now()
  })
  const tick = signal(0)
  effect(() => {
    const timer = setInterval(() => tick.update((value) => value + 1), 1000)
    return () => clearInterval(timer)
  })

  const elapsedSeconds = (): number => {
    void tick()
    return Math.max(0, Math.floor((Date.now() - stepStart()) / 1000))
  }
  const label = (): string => `${status().label} · ${formatSeconds(elapsedSeconds())}`
  const shimmering = (): boolean => status().state === 'thinking' || status().state === 'working'

  return (
    <View
      testID="running-status"
      role="status"
      accessibilityLiveRegion="polite"
      style={{ flexDirection: 'column', alignItems: 'flex-start' }}
    >
      <If when={props.divided}>
        <View
          style={{
            width: '100%',
            height: 1,
            marginTop: 8,
            marginBottom: 10,
            backgroundColor: token('cp-running-rule'),
          }}
        />
      </If>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: pointsGap() }}>
        <View style={{ marginTop: 1 }}>
          <AgentLoader
            state={status().state}
            size={21}
            ink={token('cp-agent-loader-ink')}
            surface={token('cp-ground')}
            testID="running-status-loader"
          />
        </View>
        <If
          when={shimmering()}
          else={
            <Text
              testID="running-status-text"
              style={{
                flexShrink: 1,
                minWidth: 0,
                fontSize: 14,
                lineHeight: 23.1,
                fontVariant: ['tabular-nums'],
                numberOfLines: 1,
                color: status().state === 'error' ? token('cp-timeline-danger-text') : token('cp-timeline-quiet-text'),
              }}
            >
              {label()}
            </Text>
          }
        >
          <ShimmerText
            active
            base={token('cp-timeline-quiet-text')}
            sweep={token('cp-ink')}
            shrink
            testID="running-status-text"
            text={label()}
            textStyle={{ fontSize: 14, lineHeight: 23.1, fontVariant: ['tabular-nums'], numberOfLines: 1 }}
          />
        </If>
      </View>
    </View>
  )
}

function pointsGap(): number {
  return 6
}

function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const rest = total % 60
  if (hours > 0) return `${String(hours)}h ${String(minutes)}m`
  if (minutes > 0) return `${String(minutes)}m ${String(rest)}s`
  return `${String(rest)}s`
}
