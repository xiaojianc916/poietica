import type { Disposable, Event } from '@poietica/foundation'
import { AppError, type Logger, SystemErrorCode } from '@poietica/foundation'
import type { SandboxOptions } from '@poietica/process/windows-job'
import { jsonValue } from '@poietica/rpc'
import { z } from 'zod'
import type {
  AgentEngine,
  ArpPolicyDecision,
  ArpPolicyPreset,
  CommandCatalogOptions,
  Controls,
  DraftControlInit,
  EngineInfo,
  EngineSession,
  EngineSessionEvent,
  EngineToolSpec,
  LoginIO,
  OpenSessionSpec,
  SlashCommand,
} from '../contract'
import {
  arpEngineSnapshotResult,
  arpEventMethod,
  arpEventParams,
  arpLoginAuthParams,
  arpLoginProgressParams,
  arpLoginPromptParams,
  arpMethods,
  arpPolicyCheckParams,
  arpPortEventMethod,
  arpPortEventParams,
  arpToolExecuteParams,
} from '../contract'
import { type RuntimeLaunch, RuntimeProcess, type RuntimeProcessOptions } from './runtime-process'
import { ArpSession } from './session'

export interface ToolPolicyContext {
  readonly name: string
  readonly approval?: 'read' | 'write' | 'exec'
  readonly cwd: string
  readonly sessionKey: string
  readonly preset?: ArpPolicyPreset
  readonly input?: Record<string, unknown>
}

export interface ToolPolicyDecision {
  readonly action: 'allow' | 'ask' | 'deny'
  readonly rule: string
  readonly reason: string
}

export class ArpEngine implements AgentEngine {
  readonly info: EngineInfo
  private readonly sessions = new Map<string, ArpSession>()

  private readonly snapshot: ReturnType<typeof arpEngineSnapshotResult.parse>
  private freeze: Promise<unknown> | undefined
  private disposed = false
  private portSubscription: { dispose(): void } | undefined
  private readonly portListeners = new Map<string, Set<(data: unknown) => void>>()
  private readonly logins = new Map<string, LoginIO>()
  private readonly specs = new Map<string, OpenSessionSpec>()
  private readonly sessionEpochs = new Map<string, number>()
  private readonly opening = new Map<string, Promise<ArpSession>>()
  private recovery: Promise<void> = Promise.resolve()
  private readyEpoch = 0
  private toolPolicy: ((tool: ToolPolicyContext) => ToolPolicyDecision | Promise<ToolPolicyDecision>) | undefined

  private constructor(
    private readonly runtime: RuntimeProcess,
    info: EngineInfo,
    snapshot: ReturnType<typeof arpEngineSnapshotResult.parse>,
    private readonly tools: Map<string, EngineToolSpec>,
    private readonly logger: Logger,
  ) {
    this.info = info
    this.snapshot = snapshot
  }

  static async connect(o: {
    launch: RuntimeLaunch
    logger: RuntimeProcessOptions['logger']
    readyTimeoutMs?: number
    sandbox?: SandboxOptions
    onError?: (error: unknown) => void
  }): Promise<ArpEngine> {
    const tools = new Map<string, EngineToolSpec>()
    let engineRef: ArpEngine | undefined
    const runtime = new RuntimeProcess({
      launch: o.launch,
      logger: o.logger,
      autoRestart: true,
      ...(o.sandbox === undefined ? {} : { sandbox: o.sandbox }),
      ...(o.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: o.readyTimeoutMs }),
      onState: (status) => {
        if (status.state === 'restarting' || status.state === 'failed') engineRef?.onRuntimeLost()
        if (status.state === 'ready') engineRef?.onRuntimeReady()
      },
      onRequest: async (method, rawParams) => {
        const params = jsonValue(rawParams)
        const login = await handleLoginRequest(method, params, () => engineRef?.logins)
        if (login.handled) return login.value
        if (method === arpMethods.policyCheck) {
          const input = arpPolicyCheckParams.parse(params)
          const decide = engineRef?.toolPolicy
          if (decide === undefined) {
            return {
              action: 'deny',
              rule: 'policy.unavailable',
              reason: '策略引擎尚未就绪',
              risk: 'high',
              category: 'unknown',
              checkpoint: false,
            } satisfies ArpPolicyDecision
          }
          return await decide({
            name: input.toolName,
            cwd: input.cwd,
            sessionKey: input.sessionKey,
            preset: input.preset,
            ...(input.approval === undefined ? {} : { approval: input.approval }),
            input: input.input,
          })
        }
        if (method === arpMethods.toolExecute) {
          return await engineRef!.executeTool(arpToolExecuteParams.parse(params), tools)
        }
        throw new AppError(SystemErrorCode.methodNotFound, `未知 Worker 反向方法 ${method}`)
      },
    })
    await runtime.start()
    const hello = runtime.hello
    if (hello === null) throw new AppError(SystemErrorCode.coreUnavailable, 'Runtime Worker 没有 hello')
    const snapshot = arpEngineSnapshotResult.parse(await runtime.request(arpMethods.engineSnapshot, {}))
    const engine = new ArpEngine(runtime, { name: 'omp', version: hello.engineVersion }, snapshot, tools, o.logger)
    engineRef = engine
    engine.portSubscription = runtime.onNotification((method, params) => {
      if (method === arpPortEventMethod) {
        engine.onPortEvent(params)
        return
      }
      if (method === arpEventMethod) {
        const event = arpEventParams.parse(jsonValue(params))
        engine.sessions.get(event.key)?.dispatch(event.event as EngineSessionEvent)
      }
    })
    return engine
  }

  async openSession(spec: OpenSessionSpec): Promise<EngineSession> {
    if (this.disposed) throw new AppError(SystemErrorCode.cancelled, '引擎已关闭')
    await this.recovery
    if (this.disposed) throw new AppError(SystemErrorCode.cancelled, '引擎已关闭')
    const epoch = this.readyEpoch
    this.specs.set(spec.key, { ...spec })
    await this.freeze
    const session = await this.openArpSession(spec)
    if (this.disposed) {
      await session.dispose().catch(() => undefined)
      throw new AppError(SystemErrorCode.cancelled, '引擎已关闭')
    }
    this.specs.set(spec.key, { ...spec, sessionFile: session.sessionFile })
    this.sessions.set(spec.key, session)
    this.sessionEpochs.set(spec.key, epoch)
    return session
  }

  private openArpSession(spec: OpenSessionSpec): Promise<ArpSession> {
    const existing = this.opening.get(spec.key)
    if (existing !== undefined) return existing
    const task = ArpSession.open({
      spec,
      request: (method, params, timeoutMs) => this.runtime.request(method, params, timeoutMs),
      onError: () => undefined,
    }).finally(() => {
      if (this.opening.get(spec.key) === task) this.opening.delete(spec.key)
    })
    this.opening.set(spec.key, task)
    return task
  }

  draftControls(init?: DraftControlInit): Promise<Controls> {
    return this.call(['draftControls'], [init]) as Promise<Controls>
  }

  commandCatalog(cwd: string | null, options?: CommandCatalogOptions): Promise<readonly SlashCommand[]> {
    return this.call(['commandCatalog'], [cwd, options]) as Promise<readonly SlashCommand[]>
  }

  registerTool(spec: EngineToolSpec): Disposable {
    this.tools.set(spec.name, spec)
    void this.runtime.request(arpMethods.engineRegisterTool, toolParams(spec))
    return this.#toolDisposable(spec.name)
  }

  registerDynamicTool(spec: EngineToolSpec): Disposable {
    this.tools.set(spec.name, spec)
    void this.runtime.request(arpMethods.engineRegisterDynamicTool, toolParams(spec))
    return this.#toolDisposable(spec.name)
  }

  #toolDisposable(name: string): Disposable {
    return {
      dispose: () => {
        this.tools.delete(name)
        void this.runtime.request(arpMethods.engineUnregisterTool, { name })
      },
    }
  }

  freezeTools(): void {
    this.freeze ??= this.call(['freezeTools'], []).catch((error: unknown) => {
      this.freeze = undefined
      throw error
    })
  }

  get sessionFiles(): AgentEngine['sessionFiles'] {
    return this.port('sessionFiles') as AgentEngine['sessionFiles']
  }
  get models(): AgentEngine['models'] {
    const base = this.port('models') as AgentEngine['models']
    return new Proxy(base, {
      get: (target, prop, receiver) =>
        prop === 'login'
          ? (providerId: string, io: LoginIO) => this.login(providerId, io)
          : Reflect.get(target, prop, receiver),
    })
  }
  get settings(): AgentEngine['settings'] {
    const proxy = this.port('settings') as AgentEngine['settings']
    return new Proxy(proxy, {
      get: (target, prop, receiver) =>
        prop === 'groupOrder' ? this.snapshot.groupOrder : Reflect.get(target, prop, receiver),
    })
  }
  get skills(): AgentEngine['skills'] {
    return this.port('skills') as AgentEngine['skills']
  }
  get mcp(): AgentEngine['mcp'] {
    return this.port('mcp') as AgentEngine['mcp']
  }
  get plugins(): AgentEngine['plugins'] {
    return this.port('plugins') as AgentEngine['plugins']
  }

  browserRelay(): ReturnType<AgentEngine['browserRelay']> {
    return this.snapshot.browserRelay as ReturnType<AgentEngine['browserRelay']>
  }

  private async executeTool(
    input: ReturnType<typeof arpToolExecuteParams.parse>,
    tools: ReadonlyMap<string, EngineToolSpec>,
  ): Promise<{
    text: string
    details?: unknown
    images?: readonly { readonly data: string; readonly mimeType: string }[]
    isError?: boolean
  }> {
    const spec = tools.get(input.name)
    if (spec === undefined) throw new AppError(SystemErrorCode.notFound, `未知产品工具：${input.name}`)
    const result = await spec.execute(input.params as never, {
      cwd: input.cwd,
      sessionKey: input.sessionKey,
      signal: new AbortController().signal,
    })
    return {
      text: result.text,
      ...(result.details === undefined ? {} : { details: result.details }),
      ...(result.images === undefined ? {} : { images: result.images }),
      ...(result.isError === undefined ? {} : { isError: result.isError }),
    }
  }

  setToolPolicy(policy: (tool: ToolPolicyContext) => ToolPolicyDecision | Promise<ToolPolicyDecision>): void {
    this.toolPolicy = policy
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.readyEpoch += 1
    await Promise.all([...this.sessions.values()].map((session) => session.dispose()))
    this.sessions.clear()
    this.specs.clear()
    this.sessionEpochs.clear()
    this.opening.clear()
    this.portSubscription?.dispose()
    await this.runtime.stop()
  }

  private call(path: readonly string[], args: readonly unknown[]): Promise<unknown> {
    return this.runtime.request(arpMethods.engineCall, { path, args: cleanArgs(args) })
  }

  private onRuntimeLost(): void {
    this.freeze = undefined
    for (const session of this.sessions.values()) {
      session.dispatch({
        type: 'state',
        state: 'idle',
        error: { code: 'runtime.worker_exited', message: '运行时已重启，正在恢复会话' },
      })
    }
  }

  private onRuntimeReady(): void {
    const epoch = ++this.readyEpoch
    this.recovery = this.recovery
      .then(() => this.recoverSessions(epoch))
      .catch((error: unknown) => {
        this.logger.warn('runtime session recovery failed', { error: String(error) })
      })
  }

  private async recoverSessions(epoch: number): Promise<void> {
    if (!this.#recoveryActive(epoch) || this.specs.size === 0) return
    for (const spec of this.tools.values()) {
      if (!this.#recoveryActive(epoch)) return
      await this.runtime.request(arpMethods.engineRegisterTool, toolParams(spec))
    }
    if (!this.#recoveryActive(epoch)) return
    this.freeze = this.call(['freezeTools'], []).catch((error: unknown) => {
      this.freeze = undefined
      throw error
    })
    await this.freeze
    await Promise.allSettled([...this.opening.values()])
    for (const [key, spec] of [...this.specs]) {
      if (!this.#recoveryActive(epoch)) return
      if ((this.sessionEpochs.get(key) ?? -1) >= epoch) continue
      await this.recoverSession(key, spec, epoch)
    }
  }

  #recoveryActive(epoch: number): boolean {
    return !this.disposed && epoch === this.readyEpoch
  }

  private async recoverSession(key: string, spec: OpenSessionSpec, epoch: number): Promise<void> {
    try {
      const fresh = await this.openArpSession(spec)
      if (!this.#recoveryActive(epoch)) return
      const held = this.sessions.get(key)
      if (held === undefined || held === fresh) this.sessions.set(key, fresh)
      else held.rebind(fresh)
      this.sessionEpochs.set(key, epoch)
    } catch (error) {
      this.logger.warn('runtime session recovery failed', { key, error: String(error) })
    }
  }

  private async login(providerId: string, io: LoginIO): Promise<Awaited<ReturnType<AgentEngine['models']['login']>>> {
    const loginId = crypto.randomUUID()
    this.logins.set(loginId, io)
    const cancel = (): void => {
      void this.runtime.request(arpMethods.loginCancel, { loginId }).catch(() => undefined)
    }
    io.signal.addEventListener('abort', cancel, { once: true })
    try {
      return (await this.runtime.request(arpMethods.modelsLogin, { providerId, loginId }, 0)) as Awaited<
        ReturnType<AgentEngine['models']['login']>
      >
    } finally {
      io.signal.removeEventListener('abort', cancel)
      this.logins.delete(loginId)
    }
  }

  private onPortEvent(params: unknown): void {
    const parsed = arpPortEventParams.safeParse(params)
    if (!parsed.success) return
    const key = `${parsed.data.port}:${parsed.data.event}`
    for (const listener of this.portListeners.get(key) ?? []) listener(parsed.data.data)
  }

  private portEvent(name: string, event: string): Event<never> {
    const key = `${name}:${event}`
    return (listener) => {
      const listeners = this.portListeners.getOrInsertComputed(key, () => new Set<(data: unknown) => void>())
      listeners.add(listener as (data: unknown) => void)
      return { dispose: () => listeners.delete(listener as (data: unknown) => void) }
    }
  }

  private port(name: string): object {
    return new Proxy(
      {},
      {
        get: (_target, prop) => {
          if (typeof prop !== 'string') return undefined
          if (prop === 'onDidChange') return this.portEvent(name, 'change')
          if (prop === 'onDidChangeDefaults') return this.portEvent(name, 'defaults')
          if (prop === 'onDidChangeStatus') return this.portEvent(name, 'status')
          return (...args: unknown[]) => this.call([name, prop], args)
        },
      },
    )
  }
}

function cleanArgs(args: readonly unknown[]): unknown[] {
  return args.map((arg) => (typeof arg === 'function' || arg instanceof AbortSignal ? undefined : arg))
}

async function handleLoginRequest(
  method: string,
  params: unknown,
  logins: () => Map<string, LoginIO> | undefined,
): Promise<{ handled: boolean; value?: unknown }> {
  if (method === arpMethods.loginAuth) {
    const input = arpLoginAuthParams.parse(params)
    logins()?.get(input.loginId)?.onAuth(input.info)
    return { handled: true, value: {} }
  }
  if (method === arpMethods.loginProgress) {
    const input = arpLoginProgressParams.parse(params)
    logins()?.get(input.loginId)?.onProgress(input.message)
    return { handled: true, value: {} }
  }
  if (method === arpMethods.loginPrompt) {
    const input = arpLoginPromptParams.parse(params)
    const io = logins()?.get(input.loginId)
    if (io === undefined) throw new AppError(SystemErrorCode.notFound, '登录会话不存在')
    return { handled: true, value: { value: await io.onPrompt(input.prompt) } }
  }
  return { handled: false }
}

function toolParams(spec: EngineToolSpec): Record<string, unknown> {
  return {
    name: spec.name,
    label: spec.label,
    description: spec.description,
    parametersJsonSchema: z.toJSONSchema(spec.parameters),
    approval: spec.approval,
    ...(spec.streamInput === undefined ? {} : { streamInput: spec.streamInput }),
  }
}
