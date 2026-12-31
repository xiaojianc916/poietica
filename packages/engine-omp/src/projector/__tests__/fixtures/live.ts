import type { ThreadState, TranscriptFrame } from '@poietica/runtime/model'
import { materialize } from '@poietica/runtime/model'
import { LiveProjector } from '../../live'

export const T0 = 1_700_000_000_000

export const projector = (): LiveProjector => new LiveProjector({ now: () => T0 })

export const iso = (ms: number): string => new Date(ms).toISOString()

export function framesOf(state: ThreadState): readonly TranscriptFrame[] {
  return materialize(state).items.flatMap((item) => (item.kind === 'turn' ? item.steps.flatMap((s) => s.frames) : []))
}

export function snapshot(state: ThreadState): { texts: string[]; thoughts: string[]; tools: string[] } {
  const texts: string[] = []
  const thoughts: string[] = []
  const tools: string[] = []
  for (const frame of framesOf(state)) {
    if (frame.kind === 'text' && frame.role === 'assistant') texts.push(frame.text)
    else if (frame.kind === 'thinking') thoughts.push(frame.text)
    else if (frame.kind === 'tool') tools.push(`${frame.name}:${frame.state}:${String(frame.output ?? '')}`)
  }
  return { texts, thoughts, tools }
}
