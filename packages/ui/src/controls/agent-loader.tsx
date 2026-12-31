import { Canvas, effect, reduceMotion, signal, token, View } from 'nsh'
import { registerLoaderFrame, unregisterLoaderFrame } from './agent-loader-clock'
import { drawAgentLoader } from './agent-loader-draw'
import { AGENT_LOADER_STILL_TIME, type AgentLoaderState, agentLoaderSpeed } from './agent-loader-orb'

export type { AgentLoaderState } from './agent-loader-orb'

export interface AgentLoaderProps {
  readonly state: AgentLoaderState
  readonly size?: number
  readonly ink?: string
  readonly testID?: string
}

const DEFAULT_SIZE = 18
const REVISION_MOD = 1_000_000

export function AgentLoader(props: AgentLoaderProps) {
  const revision = signal(0)
  const size = (): number => props.size ?? DEFAULT_SIZE
  let frameNow = performance.now()
  let still = false
  const frame = (now: number): boolean => {
    frameNow = now
    revision.update((value) => (value + 1) % REVISION_MOD)
    return true
  }

  effect(() => {
    void props.state
    still = reduceMotion()
    if (still) unregisterLoaderFrame(frame)
    else registerLoaderFrame(frame)
    queueMicrotask(() => revision.update((value) => (value + 1) % REVISION_MOD))
  })

  effect(() => () => unregisterLoaderFrame(frame))

  return (
    <View testID={props.testID} style={{ width: size(), height: size(), flexShrink: 0 }} accessibilityElementsHidden>
      <Canvas
        accessibilityElementsHidden
        style={{ width: size(), height: size() }}
        draw={(cx, canvasSize) => {
          revision()
          const time = still ? AGENT_LOADER_STILL_TIME : (frameNow / 1000) * agentLoaderSpeed(props.state)
          drawAgentLoader(cx, canvasSize, props.state, time, props.ink ?? token('foreground'))
        }}
      />
    </View>
  )
}
