import { Canvas, type CanvasRenderingContext2D, effect, linkedSignal, Path2D, reduceMotion, token, View } from 'nsh'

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

export type AgentResultKind = 'completed' | 'stopped' | 'failed'

function resultFill(result: AgentResultKind): string {
  if (result === 'completed') return token('success')
  if (result === 'failed') return token('destructive')
  return token('muted-foreground')
}

function resultInk(result: AgentResultKind): string {
  if (result === 'completed') return token('success-foreground')
  if (result === 'failed') return token('destructive-foreground')
  return token('background')
}

function drawResultSymbol(cx: CanvasRenderingContext2D, result: AgentResultKind): void {
  if (result === 'completed') {
    cx.beginPath()
    cx.moveTo(0.5, 17)
    cx.lineTo(2.2, 18.7)
    cx.lineTo(5.5, 15.3)
    cx.stroke()
    return
  }
  if (result === 'stopped') {
    cx.beginPath()
    cx.roundRect(1, 15, 4, 4, 0.5)
    cx.fill()
    return
  }
  cx.beginPath()
  cx.roundRect(2.25, 13.7, 1.5, 4, 0.75)
  cx.fill()
  cx.beginPath()
  cx.arc(3, 19.4, 0.8, 0, Math.PI * 2)
  cx.fill()
}

function drawBadge(cx: CanvasRenderingContext2D, result: AgentResultKind): void {
  cx.beginPath()
  cx.arc(3, 17, 5.5, 0, Math.PI * 2)
  cx.fillStyle = token('background')
  cx.fill()
  cx.beginPath()
  cx.arc(3, 17, 5.5, 0, Math.PI * 2)
  cx.fillStyle = resultFill(result)
  cx.fill()
  cx.strokeStyle = token('background')
  cx.lineWidth = 1.5
  cx.stroke()
  cx.fillStyle = resultInk(result)
  cx.strokeStyle = resultInk(result)
  cx.lineWidth = 1.5
  cx.lineCap = 'round'
  cx.lineJoin = 'round'
  drawResultSymbol(cx, result)
}

export interface AgentFaceProps {
  readonly name: string
  readonly status?: AgentFaceStatus | undefined
  readonly idle?: boolean
  readonly showCompletionMark?: boolean
  readonly result?: AgentResultKind
  readonly outlineColor?: string
  readonly color?: string
  readonly size?: number
  readonly testID?: string
}

export function AgentFace(props: AgentFaceProps) {
  const size = () => props.size ?? 20
  const bodyColor = () => props.color ?? agentColor(props.name)
  const base = (): EyeExpression => baseExpression(props.status, props.idle === true)
  const expression = linkedSignal<EyeExpression>(() => {
    void reduceMotion()
    return base()
  })
  const offsetX = linkedSignal<number>(() => {
    void reduceMotion()
    void base()
    return 0
  })
  const offsetY = linkedSignal<number>(() => {
    void reduceMotion()
    void base()
    return props.status === 'failed' ? 0.3 : 0
  })

  effect(() => {
    void props.idle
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

  const badge = (): AgentResultKind | undefined =>
    props.result ?? (props.showCompletionMark === true ? 'completed' : undefined)
  const pad = (): number => {
    if (badge() !== undefined) return size() * 0.2
    return props.outlineColor === undefined ? 0 : 1
  }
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
          if (props.outlineColor !== undefined) {
            cx.strokeStyle = props.outlineColor
            cx.lineWidth = 2 / scale
            cx.beginPath()
            cx.roundRect(0, 0, 20, 20, 7)
            cx.stroke()
          }
          cx.fillStyle = bodyColor()
          cx.beginPath()
          cx.roundRect(0, 0, 20, 20, 7)
          cx.fill()
          cx.save()
          cx.translate(offsetX(), offsetY())
          cx.fillStyle = '#ffffff'
          drawEyes(cx, expression())
          cx.restore()
          const mark = badge()
          if (mark !== undefined) drawBadge(cx, mark)
          cx.restore()
        }}
      />
    </View>
  )
}
