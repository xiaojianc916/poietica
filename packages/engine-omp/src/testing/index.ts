import '../omp-resolve-compat'
import type { MockContent, MockResponse } from '@oh-my-pi/pi-ai/providers/mock'
import { type Logger, noopLogger } from '@poietica/foundation'
import type { DataLayout } from '@poietica/runtime-layout'
import type { AgentEngine } from '@poietica/runtime-protocol'
import type { ScenarioStep } from '@poietica/runtime-protocol-testkit'
import { createOmpEngineWith } from '../create-engine'
import { OMP_VERSION } from '../omp-version'

export interface MockEngineHandle {
  readonly engine: AgentEngine
  script(turns: readonly (readonly ScenarioStep[])[]): void
}

export interface CreateOmpEngineForTestOptions {
  readonly layout: DataLayout
  readonly logger?: Logger
  readonly relayPort?: number
  readonly engineVersion?: string
  /** MCP 工作区的空闲宽限期（omp 知识 #22）；不给就是产品默认的 MCP_IDLE_GRACE_MS */
  readonly mcpIdleGraceMs?: number
  readonly warmSession?: boolean
}

type MockReply = MockResponse

export async function createOmpEngineForTest(o: CreateOmpEngineForTestOptions): Promise<MockEngineHandle> {
  const logger = o.logger ?? noopLogger
  const { createMockModel, registerMockApi } = await import('@oh-my-pi/pi-ai/providers/mock')
  registerMockApi()
  const pending: MockReply[] = []
  const mock = createMockModel({
    provider: 'mock',
    id: 'mock-model',
    handler: () => pending.shift() ?? { content: [{ type: 'text', text: 'ok' }] },
  })
  const engine = await createOmpEngineWith(
    {
      layout: o.layout,
      logger,
      relayPort: o.relayPort ?? 0,
      appVersion: 'test',
      engineVersion: o.engineVersion ?? OMP_VERSION,
    },
    {
      model: mock,
      getApiKey: () => 'mock',
      disableAutoTitle: true,
      ...(o.mcpIdleGraceMs === undefined ? {} : { mcpIdleGraceMs: o.mcpIdleGraceMs }),
      ...(o.warmSession === true ? { warmSession: true } : {}),
    },
  )
  await engine.models.setApiKey('mock', 'mock')
  return {
    engine,
    script(turns) {
      pending.length = 0
      for (const turn of turns) pending.push(...repliesOf(turn))
    },
  }
}

function repliesOf(turn: readonly ScenarioStep[]): MockReply[] {
  const replies: MockReply[] = []
  let content: MockContent[] = []
  let usage: Record<string, unknown> | undefined
  const flush = (): void => {
    if (content.length === 0 && usage === undefined) return
    replies.push({
      ...(content.length === 0 ? {} : { content }),
      ...(usage === undefined ? {} : { usage }),
    })
    content = []
    usage = undefined
  }
  for (const [index, step] of turn.entries()) {
    switch (step.kind) {
      case 'text':
        content.push({ type: 'text', text: step.text })
        break
      case 'thinking':
        content.push({ type: 'thinking', thinking: step.text })
        break
      case 'tool':
        content.push({
          type: 'toolCall',
          id: `call-${String(index)}`,
          name: step.name,
          arguments: (step.args ?? {}) as Record<string, unknown>,
        })
        flush()
        break
      case 'interaction':
        flush()
        replies.push({
          content: [
            { type: 'toolCall', id: `call-${String(index)}`, name: 'write_test', arguments: { text: 'interaction' } },
          ],
        })
        break
      case 'usage':
        usage = { ...step.usage }
        break
      case 'fail':
        flush()
        replies.push({ stopReason: 'error', errorMessage: step.message })
        break
    }
  }
  flush()
  if (replies.length === 0) replies.push({ content: [{ type: 'text', text: 'ok' }] })
  return replies
}
