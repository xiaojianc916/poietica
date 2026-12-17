import { type CoreHarness, createCoreHarness } from '@poietica/core-kernel/testing'
import attachments from '@poietica/feature-attachments/core'
import { checkpointsTestModule } from '@poietica/feature-checkpoints/testing'
import journal from '@poietica/feature-journal/core'
import runs from '@poietica/feature-runs/core'
import threads from '@poietica/feature-threads/core'
import timeline from '@poietica/feature-timeline/core'
import workspaces from '@poietica/feature-workspaces/core'
import type { EngineSession, OpenSessionSpec } from '@poietica/runtime-protocol'
import { createFakeEngine, type FakeEngine, type ScenarioScript } from '@poietica/runtime-protocol-testkit'
import { fakeClock } from '@poietica/test-kit'
import conversation from '../index'

export async function harness(
  opts: {
    readonly script?: ScenarioScript
    /** 自动总结标题的替身（omp 知识 #17）：给了就按它回标题，回 null 表示生成失败 */
    readonly autoTitle?: (text: string) => string | null | undefined
    readonly outboxDispatch?: boolean
  } = {},
): Promise<{ h: CoreHarness; engine: FakeEngine }> {
  const clock = fakeClock()
  const engine = createFakeEngine({
    clock,
    ...(opts.script === undefined ? {} : { script: opts.script }),
    ...(opts.autoTitle === undefined ? {} : { autoTitle: opts.autoTitle }),
  })
  const h = await createCoreHarness({
    modules: [journal, attachments, workspaces, checkpointsTestModule, runs, threads, timeline, conversation],
    engine,
    clock,
    outboxDispatch: opts.outboxDispatch ?? false,
  })
  return { h, engine }
}

export const BUSY_SCRIPT: ScenarioScript = () => [
  { kind: 'interaction', interaction: { kind: 'confirm', title: '继续吗', message: '等一句回答' } },
]

export interface DeferredOpenEngine {
  readonly engine: FakeEngine
  readonly pending: readonly OpenSessionSpec[]
  readonly disposed: readonly EngineSession[]
  resolveOpen(at: number): Promise<EngineSession>
}

export function deferredOpenEngine(base: FakeEngine = createFakeEngine()): DeferredOpenEngine {
  base.freezeTools()
  const realOpen = base.openSession.bind(base)
  const pending: { readonly spec: OpenSessionSpec; resolve(session: EngineSession): void }[] = []
  const disposed: EngineSession[] = []
  const engine: FakeEngine = {
    ...base,
    openSession: (spec) =>
      new Promise<EngineSession>((resolve) => {
        pending.push({ spec, resolve })
      }),
  }
  return {
    engine,
    get pending() {
      return pending.map((entry) => entry.spec)
    },
    disposed,
    async resolveOpen(at) {
      const entry = pending[at]
      if (entry === undefined) throw new Error(`没有第 ${at} 个待打开的会话`)
      const session = await realOpen(entry.spec)
      const original = session.dispose.bind(session)
      session.dispose = async () => {
        disposed.push(session)
        await original()
      }
      entry.resolve(session)
      return session
    },
  }
}
