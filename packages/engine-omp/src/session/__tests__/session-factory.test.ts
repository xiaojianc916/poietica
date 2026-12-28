import { describe, expect, test } from 'bun:test'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import { noopLogger } from '@poietica/foundation'
import type { EngineSession, OpenSessionSpec } from '@poietica/runtime-protocol'
import { testLayout } from '../../__tests__/omp-home'
import { readSetting } from '../../settings-access'
import { SessionFactory, type SessionFactoryOptions } from '../session-factory'

/*
 * 开会话时交给 omp 的那张选项表（omp 知识 #17）。
 *
 * omp 的自动起名只认 `createAgentSession({ autoTitle: true })`：宿主不传，`#noteTitleInput` 第一道门就返回，
 * 线程永远停在首句兜底上（真实故障：44 条线程里 30 条标题与首句截断逐字相同）。这条用例直接看入参，
 * 不经过 omp —— 也就是「有没有把开关交出去」这件事本身，而不是 omp 拿到之后怎么跑。
 */

const SPEC: OpenSessionSpec = {
  key: 'thread-1',
  cwd: 'C:\\work',
  sessionFile: null,
  posture: 'ask',
  model: null,
  thinking: null,
}

function stubSession(): EngineSession {
  return {
    sessionId: 'session-1',
    sessionFile: 'session-1.jsonl',
    subscribe: () => ({ dispose: () => undefined }),
    dispose: async () => undefined,
  } as unknown as EngineSession
}

async function optionsOf(spec: OpenSessionSpec, over: Partial<SessionFactoryOptions> = {}) {
  const captured: Record<string, unknown>[] = []
  const factory = new SessionFactory({
    layout: testLayout,
    logger: noopLogger,
    root: Settings.isolated(),
    createAgentSession: async (options) => {
      captured.push(options)
      return { session: { sessionId: 'session-1', sessionFile: 'session-1.jsonl' }, setToolUIContext: () => undefined }
    },
    sessionManager: {
      create: () => ({
        getSessionId: () => 'session-1',
        getSessionFile: () => 'session-1.jsonl',
        ensureOnDisk: async () => undefined,
      }),
      open: async () => ({ getSessionId: () => 'session-1', getSessionFile: () => 'session-1.jsonl' }),
    },
    authStorage: {},
    registry: {},
    tools: new Map(),
    resolveModel: () => null,
    modelRoles: () => ({}),
    wrapSession: async () => stubSession(),
    ...over,
  })
  await factory.create(spec)
  const first = captured[0]
  if (first === undefined) throw new Error('createAgentSession 没有被调用')
  return first
}

describe('自动起名的开关交给 omp（omp 知识 #17）', () => {
  test('F-AT-1 普通线程：autoTitle 交给 omp（不传就等于永远不起名）', async () => {
    expect((await optionsOf(SPEC)).autoTitle).toBe(true)
  })
})

describe('执行策略门（架构设计 §13）', () => {
  test('F-P-1 装了策略门：文件扩展交给 omp（子代理可继承），审批模式交给宿主', async () => {
    let wrapped: Parameters<SessionFactoryOptions['wrapSession']>[0] | undefined
    const options = await optionsOf(SPEC, {
      policyCheck: () => async () => ({
        action: 'allow',
        rule: 'test.allow',
        reason: 'ok',
        risk: 'low',
        category: 'meta',
        checkpoint: false,
      }),
      policyExtensionPath: 'C:\\data\\poietica-policy.mjs',
      wrapSession: async (input) => {
        wrapped = input
        return stubSession()
      },
    })
    expect(options.extensions).toHaveLength(1)
    expect(options.additionalExtensionPaths).toEqual(['C:\\data\\poietica-policy.mjs'])
    expect(wrapped?.policyGate).toBeDefined()
    if (wrapped === undefined) throw new Error('wrapSession 没有被调用')
    expect(readSetting(wrapped.settings, 'tools.approvalMode')).toBe('yolo')
  })

  test('F-P-2 没有策略门（测试替身）：不装扩展，也不改 omp 的审批模式', async () => {
    let wrapped: Parameters<SessionFactoryOptions['wrapSession']>[0] | undefined
    const options = await optionsOf(SPEC, {
      wrapSession: async (input) => {
        wrapped = input
        return stubSession()
      },
    })
    expect(options.extensions).toHaveLength(1)
    expect(wrapped?.policyGate).toBeUndefined()
    if (wrapped === undefined) throw new Error('wrapSession 没有被调用')
    expect(readSetting(wrapped.settings, 'tools.approvalMode')).toBe('always-ask')
  })
})
