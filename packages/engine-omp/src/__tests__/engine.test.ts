import { describe, expect, test } from 'bun:test'

import { AppError, Deferred, noopLogger } from '@poietica/foundation'
import { EngineErrorCode, type EngineSession, type EngineToolSpec } from '@poietica/runtime/contract'
import { z } from 'zod'
import { OmpEngine } from '../engine'

const controlsStub: ReturnType<EngineSession['controls']> = {
  model: { current: null, choices: [] },
  thinking: { current: null, choices: [] },
  posture: 'ask',
  planMode: false,
  goal: null,
  available: { plan: true, goal: true },
  context: null,
}

function stubSession(): EngineSession {
  return {
    sessionId: 's1',
    sessionFile: 'f1',
    state: () => 'idle',
    isBusy: () => false,
    subscribe: () => ({ dispose: () => undefined }),
    submit: async () => undefined,
    cancel: async () => undefined,
    queue: () => ({ items: [], modes: { steer: 'all', followUp: 'all' } }),
    withdraw: async () => ({ items: [], modes: { steer: 'all', followUp: 'all' } }),
    moveQueued: async () => undefined,
    setQueueModes: async () => ({ items: [], modes: { steer: 'all', followUp: 'all' } }),
    controls: () => controlsStub,
    setModel: async () => undefined,
    rename: async () => undefined,
    setThinking: async () => controlsStub,
    setPosture: async () => controlsStub,
    setPlanMode: async () => undefined,
    setGoal: async () => undefined,
    pauseGoal: async () => undefined,
    resumeGoal: async () => undefined,
    commands: async () => [],
    runCommand: async () => undefined,
    interactions: () => [],
    cancelSubagent: async () => false,
    steerSubagent: async () => undefined,
    cancelBackgroundTask: async () => false,
    askSide: async () => {
      throw new AppError(EngineErrorCode.sideUnavailable, '替身不答侧边提问')
    },
    cancelSide: async () => false,
    sideTopics: async () => [],
    respond: async () => [],
    page: async () => ({
      items: [],
      tasks: [],
      interactions: [],
      attachments: [],
      todos: [],
      prompts: [],
      meta: {},
      hasMoreOlder: false,
    }),
    dispose: async () => undefined,
  }
}

const spec = (key: string) => ({
  key,
  cwd: 'C:\\work',
  sessionFile: null,
  posture: 'ask' as const,
  model: null,
  thinking: null,
})

const tool: EngineToolSpec<z.ZodObject<{ text: z.ZodString }>> = {
  name: 'demo_tool',
  label: '演示',
  description: 'demo',
  parameters: z.object({ text: z.string() }),
  approval: 'read',
  execute: async (params) => ({ text: params.text }),
}

function makeEngine(over: Partial<ConstructorParameters<typeof OmpEngine>[0]> = {}) {
  const opened: string[] = []
  const engine = new OmpEngine({
    info: { name: 'omp', version: '0.0.0-test' },
    browserRelay: null,
    draftControls: async () => ({
      model: { current: null, choices: [] },
      thinking: { current: null, choices: [] },
      posture: 'ask',
      planMode: false,
      goal: null,
      available: { plan: true, goal: true },
      context: null,
    }),
    commandCatalog: async () => [],
    logger: noopLogger,
    createSession: async (sessionSpec) => {
      opened.push(sessionSpec.key)
      return stubSession()
    },
    sessionFiles: {
      exists: async () => true,
      readPage: async () => ({
        items: [],
        tasks: [],
        interactions: [],
        attachments: [],
        todos: [],
        prompts: [],
        meta: {},
        hasMoreOlder: false,
      }),
      sideTopics: async () => [],
      fork: async () => ({ sessionId: 'x', sessionFile: 'y' }),
      rename: async () => undefined,
      delete: async () => undefined,
      exportHtml: async () => undefined,
      exportMarkdown: async () => '',
      share: async () => ({ url: 'https://share.example/s#key', truncated: false }),
      collectGarbage: async () => ({ deletedFiles: 0, freedBytes: 0, errors: [] }),
    },
    models: {
      providers: async () => [],
      models: async () => [],
      setApiKey: async () => undefined,
      loadApiKeys: async () => undefined,
      storedApiKeys: async () => [],
      loginProviders: async () => [],
      login: async () => null,
      logout: async () => undefined,
      clearApiKey: async () => undefined,
      setModelEnabled: async () => undefined,
      defaultModel: async () => null,
      defaultSelection: async () => ({ model: null, thinking: null }),
      setDefaultModel: async () => undefined,
      defaultThinking: async () => null,
      setDefaultThinking: async () => undefined,
      modelRoles: async () => [],
      setModelRole: async () => undefined,
      upsertCustomProvider: async () => undefined,
      removeCustomProvider: async () => undefined,
      onDidChange: () => ({ dispose: () => undefined }),
      onDidChangeDefaults: () => ({ dispose: () => undefined }),
    },
    settings: {
      groupOrder: [],
      catalog: async () => [],
      set: async () => undefined,
      reset: async () => undefined,
      injectSecret: async () => undefined,
      capabilities: async () => ({ computerUse: false, browserControl: false }),
      setCapability: async () => undefined,
      getPythonInterpreter: async () => null,
      setPythonInterpreter: async () => undefined,
      onDidChange: () => ({ dispose: () => undefined }),
    },
    skills: {
      list: async () => [],
      setEnabled: async () => undefined,
      installFromDirectory: async () => ({
        id: 'x',
        name: 'x',
        description: '',
        source: 'user',
        enabled: true,
        path: '',
      }),
      installFromZip: async () => ({ id: 'x', name: 'x', description: '', source: 'user', enabled: true, path: '' }),
      forget: async () => undefined,
      read: async () => ({ markdown: '' }),
    },
    mcp: {
      list: async () => [],
      upsert: async () => undefined,
      remove: async () => undefined,
      status: async () => [],
      catalog: async () => [],
      onDidChangeStatus: () => ({ dispose: () => undefined }),
    },
    plugins: {
      list: async () => [],
      marketplace: async () => [],
      discover: async () => [],
      marketplaces: async () => [],
      addMarketplace: async (source) => ({ name: source, sourceType: 'local', sourceUri: source, updatedAt: '' }),
      refreshMarketplace: async (name) => ({ name, sourceType: 'local', sourceUri: '', updatedAt: '' }),
      install: async () => ({ id: 'x', name: 'x', version: '0', description: '', enabled: true, source: '' }),
      uninstall: async () => undefined,
      setEnabled: async () => undefined,
    },
    disposeRuntime: async () => undefined,
    ...over,
  })
  return { engine, opened }
}

describe('OmpEngine', () => {
  test('冻结之前 openSession 抛 engine.tools_frozen（防止会话拿到不完整的工具表）', async () => {
    const { engine } = makeEngine()
    const error = await engine.openSession(spec('a')).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AppError)
    expect((error as AppError).code).toBe(EngineErrorCode.toolsFrozen)
  })

  test('冻结后可以开会话，重名工具抛 kernel.conflict', async () => {
    const { engine, opened } = makeEngine()
    engine.registerTool(tool)
    const error = (() => {
      try {
        engine.registerTool(tool)
      } catch (caught) {
        return caught
      }
      return undefined
    })()
    expect((error as AppError).code).toBe('kernel.conflict')
    engine.freezeTools()
    const session = await engine.openSession(spec('thread-1'))
    expect(session.sessionId).toBe('s1')
    expect(opened).toEqual(['thread-1'])
    expect(engine.toolSpecs().has('demo_tool')).toBe(true)
  })

  test('dispose 之后再开会话抛 kernel.cancelled', async () => {
    const { engine } = makeEngine()
    engine.freezeTools()
    await engine.dispose()
    const error = await engine.openSession(spec('a')).catch((e: unknown) => e)
    expect((error as AppError).code).toBe('kernel.cancelled')
  })

  test('R-05 M1 会话被 dispose 就从登记表移除；engine.dispose 不重复关', async () => {
    const sessions: EngineSession[] = []
    const disposed: string[] = []
    const { engine } = makeEngine({
      createSession: async (sessionSpec) => {
        const session = stubSession()
        const original = session.dispose.bind(session)
        session.dispose = async () => {
          disposed.push(sessionSpec.key)
          await original()
        }
        sessions.push(session)
        return session
      },
    })
    engine.freezeTools()
    await engine.openSession(spec('a'))
    await engine.openSession(spec('b'))
    await engine.openSession(spec('c'))
    expect(engine.liveSessionCount()).toBe(3)

    await sessions[0]!.dispose()
    await sessions[1]!.dispose()
    expect(engine.liveSessionCount()).toBe(1)

    await engine.dispose()
    expect(engine.liveSessionCount()).toBe(0)
    expect(disposed).toEqual(['a', 'b', 'c'])
  })

  test('R-05 M2 打开与关闭赛跑：落地的会话当场关闭，openSession 以 cancelled 拒绝', async () => {
    const opening = new Deferred<EngineSession>()
    const session = stubSession()
    let disposed = 0
    const original = session.dispose.bind(session)
    session.dispose = async () => {
      disposed += 1
      await original()
    }
    const { engine } = makeEngine({ createSession: () => opening.promise })
    engine.freezeTools()

    const pending = engine.openSession(spec('a'))
    const closing = engine.dispose()
    opening.resolve(session)

    const error = await pending.catch((e: unknown) => e)
    await closing
    expect((error as AppError).code).toBe('kernel.cancelled')
    expect(disposed).toBe(1)
    expect(engine.liveSessionCount()).toBe(0)
  })
})
