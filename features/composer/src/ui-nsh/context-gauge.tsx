import { color, raw } from '@poietica/design-system/nsh'
import { Canvas, colorScheme, effect, signal, Text, View } from 'nsh'
import { Popover } from 'nsh/base'
import {
  type ContextBreakdownView,
  formatTokens,
  GAUGE_ROWS,
  gaugeLayout,
  levelOf,
  type SessionUsageView,
} from './controls'

const RADIUS = 5.5
const _CIRCUMFERENCE = 2 * Math.PI * RADIUS

const WARN = '#b45309'
const HIGH = '#c2410c'
const CRITICAL = '#dc2626'

function labelInk(): string {
  return colorScheme() === 'dark' ? '#cfd3d6' : '#61666b'
}

function ringTrack(): string {
  return colorScheme() === 'dark' ? '#ffffff29' : '#0000001f'
}

function barTrack(): string {
  return colorScheme() === 'dark' ? 'rgb(255 255 255 / 7.8%)' : 'rgb(38 49 72 / 5.9%)'
}

/* Windows 弹层落在独立窗口里，无法模糊主窗口背后内容；玻璃底改取 popup-surface 叠在主背景上的实色，避免透出背后画面。 */
function panelSurface(): string {
  return colorScheme() === 'dark' ? '#2b2c2e' : '#fbfcfc'
}

function ringColor(level: 'ok' | 'warn' | 'high' | 'critical'): string {
  if (level === 'warn') return WARN
  if (level === 'high') return HIGH
  if (level === 'critical') return CRITICAL
  return color('popup-label')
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
  const open = signal(false)
  const layout = () => gaugeLayout(props.usage())
  const level = () => levelOf(layout().fraction)
  let handledOpen = 0
  effect(() => {
    const request = props.openRequest?.() ?? 0
    if (request === handledOpen) return
    handledOpen = request
    open.set(true)
  })

  return (
    <Popover
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="top"
      align="end"
      offset={8}
      margin={12}
      popupStyle={{
        width: 264,
        padding: 12,
        borderRadius: 16,
        backgroundColor: panelSurface(),
        boxShadow: raw('popup-elevation'),
      }}
      trigger={
        <View
          testID="context-gauge-trigger"
          role="button"
          accessibilityLabel={`上下文已用 ${layout().label}`}
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: color('cp-hover') }}
          style={{
            width: 24,
            height: 24,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 8,
            backgroundColor: open() ? color('cp-hover') : 'transparent',
          }}
        >
          <Ring fraction={layout().fraction} tint={ringColor(level())} />
        </View>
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
        cx.strokeStyle = ringTrack()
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
        <Text style={{ fontSize: 12, lineHeight: 20, color: color('popup-label') }}>上下文已用</Text>
        <Text style={{ fontSize: 12, lineHeight: 20, fontWeight: '500', color: color('popup-ink') }}>
          {layout().reading}
        </Text>
        <View style={{ flex: 1 }} />
        <Text style={{ fontSize: 12, lineHeight: 20, fontWeight: '500', color: color('popup-ink') }}>
          ~{formatTokens(layout().used)} / {formatTokens(layout().size)}
        </Text>
      </View>

      <View
        style={{
          flexDirection: 'row',
          gap: 1,
          height: 4,
          marginTop: 10,
          marginBottom: 12,
          borderRadius: 999,
          backgroundColor: barTrack(),
          overflow: 'hidden',
        }}
      >
        <Each of={layout().segments} key={(segment) => segment.key}>
          {(segment) => (
            <View
              style={{
                width: `${segment().width}%`,
                height: 4,
                borderRadius: 1,
                backgroundColor: tintOf(segment().tint),
              }}
            />
          )}
        </Each>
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
        <View style={{ width: 8, height: 8, marginRight: 6, borderRadius: 2, backgroundColor: tintOf(props.tint) }} />
        <Text style={{ fontSize: 12, lineHeight: 20, color: labelInk() }}>{props.label}</Text>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 20, color: color('popup-ink') }}>{props.value}</Text>
    </View>
  )
}

function tintOf(tint: string | undefined): string {
  switch (tint) {
    case 'tools':
      return '#a78bfa'
    case 'context':
      return '#4ed17e'
    case 'skills':
      return '#f7ad31'
    case 'messages':
      return '#4d93f8'
    case 'cache':
      return '#979da6'
    case 'spend':
      return '#cfd3d6'
    default:
      return '#adb2b8'
  }
}
