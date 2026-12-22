import { Canvas, effect, reduceMotion, signal, token, View } from 'nsh'
import { registerLoaderFrame, unregisterLoaderFrame } from './agent-loader-clock'
import { drawAgentLoader } from './agent-loader-draw'
import { type AgentLoaderState, createAgentLoaderEngine } from './agent-loader-moon'

export type { AgentLoaderState } from './agent-loader-moon'

export interface AgentLoaderProps {
  readonly state: AgentLoaderState
  readonly size?: number
  readonly ink?: string
  readonly surface?: string
  readonly testID?: string
}

const DEFAULT_SIZE = 18

export function AgentLoader(props: AgentLoaderProps) {
  const revision = signal(0)
  const engine = createAgentLoaderEngine(props.state)
  const size = (): number => props.size ?? DEFAULT_SIZE
  const frame = (now: number): boolean => {
    const active = engine.tick(now)
    revision.update((value) => (value + 1) % 1_000_000)
    return active
  }

  effect(() => {
    const active = engine.sync(props.state, reduceMotion(), performance.now())
    if (active) registerLoaderFrame(frame)
    else unregisterLoaderFrame(frame)
    queueMicrotask(() => revision.update((value) => (value + 1) % 1_000_000))
  })

  effect(() => () => unregisterLoaderFrame(frame))

  return (
    <View testID={props.testID} style={{ width: size(), height: size(), flexShrink: 0 }} accessibilityElementsHidden>
      <Canvas
        accessibilityElementsHidden
        style={{ width: size(), height: size() }}
        draw={(cx, canvasSize) => {
          revision()
          drawAgentLoader(
            cx,
            canvasSize,
            engine.view,
            props.ink ?? token('foreground'),
            props.surface ?? token('background'),
          )
        }}
      />
    </View>
  )
}
