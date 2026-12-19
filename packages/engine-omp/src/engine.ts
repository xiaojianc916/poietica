import { AppError, type Disposable, type Logger, SystemErrorCode, toDisposable } from '@poietica/foundation'
import {
  type AgentEngine,
  type ArpPolicyCheckParams,
  type ArpPolicyDecision,
  type ArpPolicyGrantParams,
  type BrowserRelayEndpoint,
  type CommandCatalogOptions,
  type Controls,
  type DraftControlInit,
  EngineErrorCode,
  type EngineInfo,
  type EngineSession,
  type EngineToolSpec,
  type ModelRef,
  type OpenSessionSpec,
  type Posture,
  type SlashCommand,
} from '@poietica/runtime-protocol'

export interface OmpEngineOptions {
  readonly info: EngineInfo
  readonly logger: Logger
  readonly browserRelay: BrowserRelayEndpoint | null
  readonly draftControls: (init: {
    readonly current: ModelRef | null
    readonly posture: Posture
    readonly thinking: string | null
    readonly hidden: readonly string[]
  }) => Promise<Controls>
  readonly commandCatalog: AgentEngine['commandCatalog']
  readonly createSession: (spec: OpenSessionSpec, tools: ReadonlyMap<string, EngineToolSpec>) => Promise<EngineSession>
  readonly sessionFiles: AgentEngine['sessionFiles']
  readonly models: AgentEngine['models']
  readonly settings: AgentEngine['settings']
  readonly skills: AgentEngine['skills']
  readonly mcp: AgentEngine['mcp']
  readonly plugins: AgentEngine['plugins']
  readonly disposeRuntime: () => Promise<void>
  readonly warm?: () => void
  readonly beforeOpenSession?: () => void
}

export class OmpEngine implements AgentEngine {
  readonly info: EngineInfo
  private readonly tools = new Map<string, EngineToolSpec>()
  private readonly sessions = new Set<EngineSession>()
  private frozen = false
  private disposed = false
  private policyCheck: ((request: ArpPolicyCheckParams) => Promise<ArpPolicyDecision>) | undefined
  private policyGrantHandler: ((grant: ArpPolicyGrantParams) => Promise<void>) | undefined

  constructor(private readonly o: OmpEngineOptions) {
    this.info = o.info
  }

  browserRelay(): BrowserRelayEndpoint | null {
    return this.o.browserRelay
  }

  get sessionFiles() {
    return this.o.sessionFiles
  }
  get models() {
    return this.o.models
  }
  get settings() {
    return this.o.settings
  }
  get skills() {
    return this.o.skills
  }
  get mcp() {
    return this.o.mcp
  }
  get plugins() {
    return this.o.plugins
  }

  toolSpecs(): ReadonlyMap<string, EngineToolSpec> {
    return this.tools
  }

  async draftControls(init?: DraftControlInit): Promise<Controls> {
    const explicit = init?.model ?? null
    const fallback = explicit === null ? await this.o.models.defaultSelection() : null
    return this.o.draftControls({
      current: explicit ?? fallback?.model ?? null,
      posture: init?.posture ?? 'auto-edit',
      thinking: init?.thinking ?? fallback?.thinking ?? null,
      hidden: init?.hidden ?? [],
    })
  }

  async commandCatalog(cwd: string | null, options?: CommandCatalogOptions): Promise<readonly SlashCommand[]> {
    return await this.o.commandCatalog(cwd, options)
  }

  registerTool(spec: EngineToolSpec): Disposable {
    if (this.frozen) throw new AppError(EngineErrorCode.toolsFrozen, '工具注册已关闭')
    if (this.tools.has(spec.name)) {
      throw new AppError(SystemErrorCode.conflict, `工具重名：${spec.name}`)
    }
    this.tools.set(spec.name, spec)
    return toDisposable(() => {
      this.tools.delete(spec.name)
    })
  }

  setPolicyCheck(check: (request: ArpPolicyCheckParams) => Promise<ArpPolicyDecision>): void {
    this.policyCheck = check
  }

  get policy(): ((request: ArpPolicyCheckParams) => Promise<ArpPolicyDecision>) | undefined {
    return this.policyCheck
  }

  setPolicyGrant(grant: (input: ArpPolicyGrantParams) => Promise<void>): void {
    this.policyGrantHandler = grant
  }

  get policyGrant(): ((input: ArpPolicyGrantParams) => Promise<void>) | undefined {
    return this.policyGrantHandler
  }

  freezeTools(): void {
    if (this.frozen) return
    this.frozen = true
    this.o.warm?.()
  }

  async openSession(spec: OpenSessionSpec): Promise<EngineSession> {
    if (!this.frozen) throw new AppError(EngineErrorCode.toolsFrozen, '工具注册尚未冻结')
    if (this.disposed) throw new AppError(SystemErrorCode.cancelled, '引擎已关闭')
    this.o.beforeOpenSession?.()
    const session = await this.o.createSession(spec, this.tools)
    if (this.disposed) {
      await session.dispose().catch(() => undefined)
      throw new AppError(SystemErrorCode.cancelled, '引擎已关闭')
    }
    this.track(session, spec.key)
    this.o.logger.info('session opened', {
      event: 'session.opened',
      traceId: spec.key,
      sessionId: session.sessionId,
      key: spec.key,
      sessionFile: session.sessionFile,
      status: 'opened',
    })
    return session
  }

  liveSessionCount(): number {
    return this.sessions.size
  }

  private track(session: EngineSession, traceId: string): void {
    this.sessions.add(session)
    const original = session.dispose.bind(session)
    let disposing: Promise<void> | undefined
    Object.assign(session, {
      dispose: (): Promise<void> => {
        disposing ??= original().finally(() => {
          this.sessions.delete(session)
          this.o.logger.info('session closed', {
            event: 'session.closed',
            traceId,
            sessionId: session.sessionId,
            status: 'closed',
          })
        })
        return disposing
      },
    })
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    await Promise.all(
      [...this.sessions].map((session) =>
        session.dispose().catch((error: unknown) => {
          this.o.logger.warn('session dispose failed', { event: 'session.dispose_failed', error })
        }),
      ),
    )
    this.sessions.clear()
    await this.o.disposeRuntime()
  }
}
