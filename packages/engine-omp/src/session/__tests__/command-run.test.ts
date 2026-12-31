import { describe, expect, test } from 'bun:test'
import type { EngineSessionEvent } from '@poietica/runtime/contract'
import type { AgentEvent } from '@poietica/runtime/model'
import { OmpSession, type OmpSessionHost } from '../session'
import type { BuiltinCommandHooks } from '../slash-commands'
import { hostOf } from './host-fixture'

interface Recorded {
  readonly events: AgentEvent[]
  readonly outputs: string[]
  readonly sessionEvents: EngineSessionEvent[]
}

function record(session: OmpSession): Recorded {
  const seen: Recorded = { events: [], outputs: [], sessionEvents: [] }
  session.subscribe((event) => {
    seen.sessionEvents.push(event)
    if (event.type === 'timeline') seen.events.push(...event.events)
    if (event.type === 'commandOutput') seen.outputs.push(event.text)
  })
  return seen
}

function builtin(name: string, say: readonly string[], gate?: Promise<void>): Partial<OmpSessionHost> {
  return {
    resolveCommand: async () => ({ name, source: 'builtin' }),
    runBuiltinCommand: async (_text: string, hooks: BuiltinCommandHooks) => {
      if (gate !== undefined) await gate
      for (const line of say) hooks.output(line)
      return { kind: 'local' }
    },
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

describe('斜杠命令的呈现', () => {
  test('/compact：不画原句，开一格压缩行；成功那句不推；收口整页重取', async () => {
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const session = new OmpSession(
      hostOf(builtin('compact', ['Compaction complete. Tokens: 39919 -> 23710 (saved 16209).'], gate)),
      { sessionId: 's1', sessionFile: 'f1' },
    )
    const seen = record(session)

    await session.runCommand('/compact')
    const marker = seen.events.find((event) => event.type === 'context.compacted')
    expect(marker?.type === 'context.compacted' ? marker.item.payload : undefined).toEqual({
      state: 'running',
      reason: 'manual',
      action: 'context-full',
    })
    expect(seen.events.some((event) => event.type === 'run.started')).toBe(false)

    release()
    await settle()
    expect(seen.outputs).toEqual([])
    expect(seen.sessionEvents.some((event) => event.type === 'timelineReset')).toBe(true)
    expect(session.state()).toBe('idle')
  })

  test('命令抛错：认得的原因说中文，走命令输出那一块', async () => {
    const session = new OmpSession(
      hostOf({
        resolveCommand: async () => ({ name: 'handoff', source: 'builtin' }),
        runBuiltinCommand: async () => {
          throw new Error('Nothing to hand off (already compacted)')
        },
      }),
      { sessionId: 's1', sessionFile: 'f1' },
    )
    const seen = record(session)

    await session.runCommand('/handoff')
    await settle()
    expect(seen.outputs).toEqual(['刚压缩过，没有新的内容可交接'])
    expect(session.state()).toBe('idle')
  })
})
