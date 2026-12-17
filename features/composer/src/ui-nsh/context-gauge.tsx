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

/*
 * 上下文用量胶囊与面板。几何照 DOM 版 context-gauge.css 与 context-gauge.tsx：
 *
 *   圆环   14×14 视窗、r=5.5、描边 2、圆头；轨道 1f 黑、填充读 popup-label；阈值 75/90/95 换橙/深橙/红
 *   触发器 24×24（图标 16 + 各留 4）、圆角 8、静息透明、悬停 / 展开 cp-hover
 *   面板   264 宽、12 内边距、16 圆角、玻璃底（40px 模糊 + 150% 饱和）、popup 那圈投影
 *   头     12 号字：标题（popup-label）+ 读数加粗（popup-ink）+ 右侧数字（tabular-nums）
 *   条     4 高、圆角 999、1px 段间缝、五类分段各一色
 *   行     12/20、2 上下、两列（色块 + 标签 / 右侧数字）
 *
 * nsh 没有 <svg>：圆环用 Canvas 画（14 视窗按 14 点，逐帧只在读数变时重画）。
 */

const RADIUS = 5.5
const _CIRCUMFERENCE = 2 * Math.PI * RADIUS

const WARN = '#b45309'
const HIGH = '#c2410c'
const CRITICAL = '#dc2626'

/* 明细行的标签与数字：标签 #61666b（深色 #cfd3d6），数字读 popup-ink —— DOM 版 --gauge-label / --gauge-figure。 */
function labelInk(): string {
  return colorScheme() === 'dark' ? '#cfd3d6' : '#61666b'
}

/** 阈值色：ok 读 popup-label，其余三档固定橙 / 深橙 / 红（两主题同值）。 */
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
  /* 会话还没报过数就不画胶囊（与 git 分支、项目那两枚 chip 同一条规矩）。外层 If 判，胶囊体在绑定里读。 */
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

  /*
   * 面板用 Popover（画在浮层里），不能用绝对定位挂在触发器那一格：输入卡 overflow hidden，
   * 挂在里面会被裁掉（DOM 版也是走 portal 落 body）。右缘贴齐、间距 8，与 DOM 版一致。
   */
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
        backgroundColor: color('popup-surface'),
        backdropFilter: 'blur(40px) saturate(150%)',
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
            /* 图标 16 各留 4（DOM 版：calc(--cp-icon + 8)）。 */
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

/* 圆环：轨道一整圈，填充按 fraction 画一段弧；两圈都是圆头 2 描边。 */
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
        cx.strokeStyle = '#0000001f'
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

/*
 * 面板内容：Popover 的 children 在打开那一下构造一次，所以这里是一个子组件（读数在它自己的绑定里）。
 * 卡面（宽、圆角、玻璃底）归 Popover 的 popupStyle，这里只管里面的排布。
 */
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
          backgroundColor: 'rgb(38 49 72 / 5.9%)',
          overflow: 'hidden',
        }}
      >
        {/* 段宽是「已用比例 × 该类占比」的百分比，不是弹性份数：彩色总长恰好等于读数，剩下的灰就是没用上的空间。 */}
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

  /* rows 先留出 6 的上外边距（DOM 版 dl 的 margin: 6px 0 0）。 */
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

/* 五类构成色 + 两行会话用量色：分类色两主题同值（不跟主题翻）。 */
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
