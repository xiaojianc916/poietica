import { Canvas, type CanvasRenderingContext2D, effect, Path2D, reduceMotion, signal, View } from 'nsh'
import { color } from './theme'

/*
 * 瓦片脸（照 conversation-kit/primitives/agent-face.tsx 的 ZCode 原始实现）：
 * 圆角方块 + 两只眼，身份色按名字散列；表情随子代理状态切换，运行/等待时带眨眼与转睛。
 * nsh 没有 SVG：用 Canvas 的 Path2D 按同一份 viewBox（20×20）与路径数据绘制。
 */

/** 身份色板：九个固定 HEX 与 ZCode 逐格同值（FACE_COLORS，两种主题同色）。 */
const AGENT_FACE_COLORS = [
  '#54B9A6',
  '#F19D38',
  '#6464EF',
  '#885CF5',
  '#3C82F6',
  '#ED712E',
  '#EB4699',
  '#5BC67A',
  '#EA4045',
] as const

/** 名字散列选身份色（31 进制取模 360 后映射到九色板）；同名同色。 */
export function agentColor(name: string): string {
  let hash = 0
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 360
  return AGENT_FACE_COLORS[hash % AGENT_FACE_COLORS.length] ?? AGENT_FACE_COLORS[0]
}

export type AgentFaceStatus = 'pending' | 'running' | 'done' | 'failed'
type EyeExpression = 'dots' | 'pill' | 'happy' | 'sleepy' | 'focused' | 'sad' | 'confused' | 'closed'

const LID_PATHS: Readonly<Record<string, readonly [string, string]>> = {
  happy: ['M0 11 V8 A2 2 0 0 1 4 8 V11 Z', 'M0 11 V8 A2 2 0 0 1 4 8 V11 Z'],
  sleepy: ['M0 8 L4 7 V9 A2 2 0 0 1 0 9 Z', 'M0 7 L4 8 V9 A2 2 0 0 1 0 9 Z'],
  focused: ['M0 6 L4 8 V10 A2 2 0 0 1 0 10 Z', 'M0 8 L4 6 V10 A2 2 0 0 1 0 10 Z'],
  sad: ['M0 8 L4 6 V10 A2 2 0 0 1 0 10 Z', 'M0 6 L4 8 V10 A2 2 0 0 1 0 10 Z'],
}

function baseExpression(status: AgentFaceStatus | undefined, idle: boolean): EyeExpression {
  if (idle) return 'pill'
  if (status === 'running') return 'pill'
  if (status === 'done') return 'happy'
  if (status === 'failed') return 'sad'
  return 'dots'
}

function drawEyes(cx: CanvasRenderingContext2D, expression: EyeExpression): void {
  if (expression === 'dots') {
    for (const x of [5, 10, 15]) {
      cx.beginPath()
      cx.arc(x, 10, 1.5, 0, Math.PI * 2)
      cx.fill()
    }
    return
  }
  if (expression === 'closed') {
    for (const x of [7, 13]) {
      cx.beginPath()
      cx.roundRect(x, 8, 4, 2, 1)
      cx.fill()
    }
    return
  }
  if (expression === 'pill' || expression === 'confused') {
    const short = expression === 'confused'
    cx.beginPath()
    cx.roundRect(7, 6, 4, 6, 2)
    cx.roundRect(13, short ? 8 : 6, 4, short ? 4 : 6, 2)
    cx.fill()
    return
  }
  const pair = LID_PATHS[expression]
  if (pair === undefined) return
  const left = new Path2D(pair[0])
  const right = new Path2D(pair[1])
  cx.save()
  cx.translate(7, 0)
  cx.fill(left)
  cx.restore()
  cx.save()
  cx.translate(13, 0)
  cx.fill(right)
  cx.restore()
}

function drawBadge(cx: CanvasRenderingContext2D): void {
  cx.beginPath()
  cx.arc(3, 17, 5.5, 0, Math.PI * 2)
  cx.fillStyle = color('success')
  cx.fill()
  cx.strokeStyle = color('cp-ground')
  cx.lineWidth = 1.5
  cx.stroke()
  cx.strokeStyle = color('success-foreground')
  cx.lineWidth = 1.5
  cx.lineCap = 'round'
  cx.lineJoin = 'round'
  cx.stroke(new Path2D('m0.5 17 1.7 1.7 3.3-3.4'))
}

export interface AgentFaceProps {
  readonly name: string
  readonly status?: AgentFaceStatus | undefined
  /** 设置页那种纯装饰的脸：只偶尔眨眼，不借执行状态。 */
  readonly idle?: boolean
  /** 完成时在左下角外叠一枚勾。 */
  readonly showCompletionMark?: boolean
  /** 显式机身色；不传则按名字取身份色。 */
  readonly color?: string
  readonly size?: number
  readonly testID?: string
}

export function AgentFace(props: AgentFaceProps) {
  const size = () => props.size ?? 20
  const bodyColor = () => props.color ?? agentColor(props.name)
  const base = (): EyeExpression => baseExpression(props.status, props.idle === true)
  const expression = signal<EyeExpression>(base())
  const offsetX = signal(0)
  const offsetY = signal(0)

  effect(() => {
    const next = base()
    expression.set(next)
    offsetX.set(0)
    offsetY.set(props.status === 'failed' ? 0.3 : 0)
    if (reduceMotion()) return undefined
    if (props.status === 'running') {
      let alt = false
      const glance = setInterval(() => {
        alt = !alt
        offsetX.set(alt ? -4 : 0)
        expression.set(alt ? 'focused' : 'confused')
      }, 1200)
      const settle = setInterval(() => {
        if (expression() === 'focused' || expression() === 'confused') {
          offsetX.set(0)
          expression.set('pill')
        }
      }, 1900)
      return () => {
        clearInterval(glance)
        clearInterval(settle)
      }
    }
    const blink = setInterval(
      () => {
        expression.set('closed')
        setTimeout(() => {
          expression.set(base())
        }, 140)
      },
      props.status === 'done' ? 5200 : 4200,
    )
    return () => clearInterval(blink)
  })

  /* 完成徽标会画出 20 格之外：多留一圈透明画布，位置仍以本体左上角对齐。 */
  const pad = () => (props.showCompletionMark === true ? size() * 0.2 : 0)
  const canvasSize = () => size() + pad() * 2

  return (
    <View
      testID={props.testID}
      style={{ width: size(), height: size(), flexShrink: 0, position: 'relative', overflow: 'visible' }}
    >
      <Canvas
        style={{
          position: 'absolute',
          left: -pad(),
          top: -pad(),
          width: canvasSize(),
          height: canvasSize(),
        }}
        draw={(cx) => {
          const scale = size() / 20
          const offset = pad()
          cx.clearRect(0, 0, canvasSize(), canvasSize())
          cx.save()
          cx.translate(offset, offset)
          cx.scale(scale, scale)
          cx.fillStyle = bodyColor()
          cx.beginPath()
          cx.roundRect(0, 0, 20, 20, 7)
          cx.fill()
          cx.save()
          cx.translate(offsetX(), offsetY())
          cx.fillStyle = '#ffffff'
          drawEyes(cx, expression())
          cx.restore()
          if (props.showCompletionMark === true) drawBadge(cx)
          cx.restore()
        }}
      />
    </View>
  )
}
