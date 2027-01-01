import { Canvas, linkedSignal, Text, token, View } from 'nsh'
import { Popover } from 'nsh/base'
import { Button } from 'nsh-ui'
import { formatTokens } from '../format'
import { type ContextBreakdownView, GAUGE_ROWS, gaugeLayout, levelOf, type SessionUsageView } from './controls'

const RADIUS = 5.5
const _CIRCUMFERENCE = 2 * Math.PI * RADIUS
const BAR_HEIGHT = 4
const MARK_HEIGHT = 8
const MARK_WIDTH = 1.5
const MARK_NOTCH_WIDTH = 5

function ringColor(level: 'ok' | 'warn' | 'high' | 'critical'): string {
  if (level === 'warn') return token('gauge-warn')
  if (level === 'high') return token('gauge-high')
  if (level === 'critical') return token('gauge-critical')
  return token('popup-label')
}

export interface ContextGaugeProps {
  readonly usage: () => SessionUsageView | undefined
  readonly openRequest?: () => number
}

export function ContextGauge(props: ContextGaugeProps) {
  const usable = () => {
    const usage = props.usage()
    return usage !== undefined && usage.size > 0 ? usage : undefined
  }
  return <If when={usable()}>{(held) => <GaugeTrigger usage={held} openRequest={props.openRequest} />}</If>
}

function GaugeTrigger(props: { readonly usage: () => SessionUsageView; readonly openRequest?: () => number }) {
  const open = linkedSignal(() => (props.openRequest?.() ?? 0) !== 0)
  const layout = () => gaugeLayout(props.usage())
  const level = () => levelOf(layout().fraction)

  return (
    <Popover
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="top"
      align="end"
      offset={8}
      margin={12}
      popupClass="shadow-popup-elevation dark:shadow-popup-elevation-dark"
      popupStyle={{
        width: 264,
        padding: 12,
        borderRadius: token('radius-xl'),
        borderCurve: 'continuous',
        backgroundColor: token('popup-surface-solid'),
      }}
      trigger={
        <Button
          variant="ghost"
          class="h-auto justify-start p-0 font-normal"
          testID="context-gauge-trigger"
          accessibilityLabel={`上下文已用 ${layout().label}`}
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: token('cp-hover') }}
          style={{
            width: 24,
            height: 24,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: token('radius-md'),
            borderCurve: 'continuous',
            backgroundColor: open() ? token('cp-hover') : 'transparent',
          }}
        >
          <Ring fraction={layout().fraction} tint={ringColor(level())} />
        </Button>
      }
    >
      <GaugePanel usage={props.usage()} />
    </Popover>
  )
}

function Ring(props: { readonly fraction: number; readonly tint: string }) {
  return (
    <Canvas
      testID="context-gauge-ring"
      style={{ width: 14, height: 14 }}
      draw={(cx, size) => {
        const center = size.width / 2
        cx.clearRect(0, 0, size.width, size.height)
        cx.lineWidth = 2
        cx.lineCap = 'round'
        cx.strokeStyle = token('gauge-track')
        cx.beginPath()
        cx.arc(center, center, RADIUS, 0, Math.PI * 2)
        cx.stroke()
        if (props.fraction <= 0) return
        cx.strokeStyle = props.tint
        cx.beginPath()
        cx.arc(center, center, RADIUS, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * props.fraction)
        cx.stroke()
      }}
    />
  )
}

function GaugePanel(props: { readonly usage: SessionUsageView }) {
  const layout = () => gaugeLayout(props.usage)

  return (
    <View testID="context-gauge-panel" role="dialog" accessibilityLabel="上下文已用" style={{ gap: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: token('popup-label') }}>上下文已用</Text>
        <Text style={{ fontSize: 12, lineHeight: 20, fontWeight: '500', color: token('popup-ink') }}>
          {layout().reading}
        </Text>
        <View style={{ flex: 1 }} />
        <Text style={{ fontSize: 12, lineHeight: 20, fontWeight: '500', color: token('popup-ink') }}>
          ~{formatTokens(layout().used)} / {formatTokens(layout().size)}
        </Text>
      </View>

      <View
        style={{
          position: 'relative',
          justifyContent: 'center',
          height: MARK_HEIGHT,
          marginTop: 8,
          marginBottom: 10,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            gap: 1,
            height: BAR_HEIGHT,
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
            backgroundColor: token('gauge-bar-track'),
            overflow: 'hidden',
          }}
        >
          <Each of={layout().segments} key={(segment) => segment.key}>
            {(segment) => (
              <View
                style={{
                  width: `${segment().width}%`,
                  height: BAR_HEIGHT,
                  borderRadius: token('radius-full'),
                  borderCurve: 'circular',
                  backgroundColor: tintOf(segment().tint),
                }}
              />
            )}
          </Each>
        </View>

        <If when={layout().compactionMark !== null}>
          <View
            testID="context-gauge-compaction-mark"
            accessibilityLabel={`自动压缩阈值 ${Math.round((layout().compactionMark ?? 0) * 100)}%`}
            style={{
              position: 'absolute',
              top: 0,
              left: `${(layout().compactionMark ?? 0) * 100}%`,
              width: MARK_WIDTH,
              height: MARK_HEIGHT,
              marginLeft: -MARK_WIDTH / 2,
              pointerEvents: 'none',
            }}
          >
            <View
              style={{
                position: 'absolute',
                top: (MARK_HEIGHT - BAR_HEIGHT) / 2,
                left: (MARK_WIDTH - MARK_NOTCH_WIDTH) / 2,
                width: MARK_NOTCH_WIDTH,
                height: BAR_HEIGHT,
                borderRadius: token('radius-full'),
                borderCurve: 'circular',
                backgroundColor: token('popup-surface-solid'),
              }}
            />
            <View
              style={{
                width: MARK_WIDTH,
                height: MARK_HEIGHT,
                borderRadius: token('radius-full'),
                borderCurve: 'circular',
                backgroundColor: token('gauge-compaction-mark'),
              }}
            />
          </View>
        </If>
      </View>

      <GaugeRows usage={props.usage} />
    </View>
  )
}

function GaugeRows(props: { readonly usage: SessionUsageView }) {
  const layout = () => gaugeLayout(props.usage)
  const breakdown = () => layout().breakdown
  const session = () => layout().session

  return (
    <View style={{ gap: 0, marginTop: 6 }}>
      {breakdown() === null ? null : (
        <Each of={GAUGE_ROWS} key={(row) => row.key}>
          {(row) => (
            <GaugeRow
              label={row().label}
              tint={row().tint}
              value={`~${formatTokens((breakdown() as ContextBreakdownView)[row().key])}`}
            />
          )}
        </Each>
      )}
      {session() === null ? null : (
        <>
          <GaugeRow label="缓存命中率" tint="cache" value={session()?.cacheHitRate ?? ''} />
          <GaugeRow label="token 消耗" tint="spend" value={session()?.tokensSpent ?? ''} />
        </>
      )}
    </View>
  )
}

function GaugeRow(props: { readonly label: string; readonly tint: string; readonly value: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View
          style={{
            width: 8,
            height: 8,
            marginRight: 6,
            borderRadius: token('radius-full'),
            borderCurve: 'circular',
            backgroundColor: tintOf(props.tint),
          }}
        />
        <Text style={{ fontSize: 12, lineHeight: 20, color: token('gauge-label') }}>{props.label}</Text>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 20, color: token('popup-ink') }}>{props.value}</Text>
    </View>
  )
}

function tintOf(tint: string | undefined): string {
  switch (tint) {
    case 'tools':
      return token('breakdown-tools')
    case 'context':
      return token('breakdown-context')
    case 'skills':
      return token('breakdown-skills')
    case 'messages':
      return token('breakdown-messages')
    case 'cache':
      return token('breakdown-cache')
    case 'spend':
      return token('breakdown-spend')
    default:
      return token('breakdown-other')
  }
}
