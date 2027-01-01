import './omp-resolve-compat'
import { tmpdir } from 'node:os'
import { getModelDbPath } from '@oh-my-pi/pi-utils'
import { AppError, type Logger, SystemErrorCode } from '@poietica/foundation'
import type { DataLayout } from '@poietica/runtime/layout'
import { reclaimBrowserRunCaches } from './bootstrap/run-cache'
import { OmpEngine } from './engine'
import { disableUnsupportedProviders } from './foreign-providers'
import { resolveSessionModel } from './model-resolve'
import { draftControlsOf } from './ports/draft-controls'
import { registryPortOf } from './ports/model-helpers'
import { modelsFilePath } from './ports/models-file'
import { ompPorts } from './ports/omp-ports'
import { McpWorkspaces } from './session/mcp-workspaces'
import { blobMediaRef } from './session/media-store'
import { wrapOmpSession } from './session/omp-session-adapter'
import { ensurePolicyExtensionFile } from './session/policy-gate'
import { SessionFactory } from './session/session-factory'
import { listCommandCatalog } from './session/slash-commands'
import { isConfiguredSetting, overrideSetting, readSetting, writeGlobalSetting } from './settings-access'

export interface CreateEngineOptions {
  readonly layout: DataLayout
  readonly logger: Logger
  readonly relayPort: number
  readonly appVersion: string
  readonly engineVersion: string
}

export interface EngineTestSeams {
  readonly model?: unknown
  readonly getApiKey?: (model: unknown) => string
  /**
   * 关掉自动总结标题（omp 知识 #17）：mock provider 同时也是 `tiny` 角色的候选，标题请求会**吃掉一条
   * 脚本回复** —— 那测的是脚本被谁消费，不是引擎语义。生产入口不传（seams 恒为 null）。
   */
  readonly disableAutoTitle?: boolean
  readonly mcpIdleGraceMs?: number
  readonly warmSession?: boolean
}

async function ompModules() {
  const [sdk, capability, mcpManager, mcpConfig] = await Promise.all([
    import('@oh-my-pi/pi-coding-agent'),
    import('@oh-my-pi/pi-coding-agent/capability'),
    import('@oh-my-pi/pi-coding-agent/mcp/manager'),
    import('@oh-my-pi/pi-coding-agent/mcp/config'),
  ])
  return {
    // omp 知识 #22：MCP 归工作区，引擎持有 manager、会话借用（session/mcp-workspaces.ts）
    mcp: {
      MCPManager: mcpManager.MCPManager,
      loadAllMCPConfigs: mcpConfig.loadAllMCPConfigs,
      shouldFilterBrowserMCPForPrelude: mcpConfig.shouldFilterBrowserMCPForPrelude,
      createMCPProxyTools: sdk.createMCPProxyTools,
      followMCPTools: sdk.followMCPTools,
      turnWaitMs: sdk.MCP_DISCOVERY_TURN_WAIT_MS,
    },
    Settings: sdk.Settings,
    ModelRegistry: sdk.ModelRegistry,
    discoverAuthStorage: sdk.discoverAuthStorage,
    SessionManager: sdk.SessionManager,
    createAgentSession: sdk.createAgentSession,
    // omp 知识 #10：disableProvider 写的是「当前绑定的那个 Settings」，所以必须先 initializeWithSettings
    initializeWithSettings: capability.initializeWithSettings,
    disableProvider: capability.disableProvider,
  }
}

const PRODUCT_DEFAULTS: readonly (readonly [string, unknown])[] = [
  ['browser.relay', true],
  ['retry.maxRetries', 5],
]

const WARM_DELAY_MS = 200
const MODEL_REFRESH_IDLE_MS = 2_000

/**
 * omp 知识 #16：Core 的编译参数必须与 omp 官方一致（apps/core/scripts/build.ts）。
 * 创建顺序就是正确性：ensureTheme（omp 知识 #3）→ Settings.init 后 initializeWithSettings
 * → 禁用外来与隐式本地发现 provider（omp 知识 #10）→ 产品默认只在从未配置过时写一次（omp 知识 #11）→
 * browser.relayUrl 只写运行时覆盖层 → 模型注册表先补本地目录、联网发现放后台（不要 await
 * refresh：缓存过期时它会当场等网络；注册表绑定 Settings 并固定 models.yml/models.db 路径，
 * 使 disabledProviders 对 getDiscoverableProviders 生效）→ MCP 工作区（omp 知识 #22）→ 工具表、
 * SessionFactory、6 个端口。
 */
export async function createOmpEngineWith(o: CreateEngineOptions, seams: EngineTestSeams | null): Promise<OmpEngine> {
  // omp 知识 #3
  const theme = await import('@oh-my-pi/pi-coding-agent')
  theme.ensureTheme()
  // 浏览器运行缓存回收是启动期后台维护，不阻塞引擎就绪
  void reclaimBrowserRunCaches(o.layout.ompRoot, o.logger)
    .then((reclaimed) => {
      if (reclaimed.dirs > 0) {
        o.logger.info('browser run caches reclaimed', { event: 'engine.browser.caches_reclaimed', ...reclaimed })
      }
    })
    .catch((error: unknown) => {
      o.logger.warn('browser run caches reclaim failed', { event: 'engine.browser.caches_reclaim_failed', error })
    })
  const omp = await ompModules()
  const root = await omp.Settings.init()
  const mediaRef = blobMediaRef(o.layout.ompBlobsDir)
  // omp 知识 #10：先绑定再禁用。capability 的开关只在绑定过 Settings 之后才读写它；没有这一步，
  omp.initializeWithSettings(root)
  const disabled = await disableUnsupportedProviders(root, () => root.flush(), omp.disableProvider)
  if (disabled.length > 0) {
    o.logger.info('unsupported providers disabled', { event: 'engine.providers.disabled', count: disabled.length })
  }
  // omp 知识 #11：只有这一格从来没被谁配过才落一次默认值
  const unset = PRODUCT_DEFAULTS.filter(([path]) => !isConfiguredSetting(root, path))
  for (const [path, value] of unset) writeGlobalSetting(root, path, value)
  if (unset.length > 0) await root.flush()
  overrideSetting(root, 'browser.relayUrl', `http://127.0.0.1:${String(o.relayPort)}`)
  const configuredSkillDirs = readSetting(root, 'skills.customDirectories')
  const skillDirs = Array.isArray(configuredSkillDirs)
    ? configuredSkillDirs.filter((entry): entry is string => typeof entry === 'string')
    : []
  const builtinSkillsDir = o.layout.ompBuiltinSkillsDir
  if (!skillDirs.includes(builtinSkillsDir)) {
    overrideSetting(root, 'skills.customDirectories', [...skillDirs, builtinSkillsDir])
  }

  overrideSetting(root, 'title.icons', 'boring')
  const authStorage = await omp.discoverAuthStorage()
  const registry = new omp.ModelRegistry(authStorage, modelsFilePath(o.layout.ompAgentDir), {
    settings: root,
    cacheDbPath: getModelDbPath(o.layout.ompAgentDir),
  })
  await registry.hydrateCredentialScopedModelCaches()
  let modelRefreshTimer: ReturnType<typeof setTimeout> | undefined
  const scheduleModelRefresh = (): void => {
    if (modelRefreshTimer !== undefined) clearTimeout(modelRefreshTimer)
    modelRefreshTimer = setTimeout(() => {
      modelRefreshTimer = undefined
      registry.refreshInBackground()
    }, MODEL_REFRESH_IDLE_MS)
    ;(modelRefreshTimer as { unref?: () => void }).unref?.()
  }
  scheduleModelRefresh()

  /* MCP 服务器归工作区（omp 知识 #22）：端口的状态从这里的共享 manager 汇总，配置写入后让旧连接退役 */
  let refreshMcpStatus = (): void => undefined
  const mcp = new McpWorkspaces({
    runtime: omp.mcp,
    root,
    authStorage,
    logger: o.logger,
    onStatus: () => refreshMcpStatus(),
    ...(seams?.mcpIdleGraceMs === undefined ? {} : { idleGraceMs: seams.mcpIdleGraceMs }),
  })
  const ports = await ompPorts({
    layout: o.layout,
    logger: o.logger,
    root,
    registry,
    authStorage,
    mcpManagers: () => mcp.managers(),
    onMcpConfigChanged: () => mcp.retireAll(),
    mediaRef,
    watchAgentFiles: seams === null,
  })
  refreshMcpStatus = ports.mcpRefreshStatus
  let factory: SessionFactory | null = null
  let warmTimer: ReturnType<typeof setTimeout> | undefined
  const cancelWarm = (): void => {
    if (warmTimer === undefined) return
    clearTimeout(warmTimer)
    warmTimer = undefined
  }
  const scheduleWarm = (): void => {
    if (warmTimer !== undefined) return
    warmTimer = setTimeout(() => {
      warmTimer = undefined
      factory
        ?.warm(tmpdir())
        .catch((error: unknown) => o.logger.debug('session warm-up failed', { error: String(error) }))
    }, WARM_DELAY_MS)
    ;(warmTimer as { unref?: () => void }).unref?.()
  }
  const engine = new OmpEngine({
    info: { name: 'omp', version: o.engineVersion },
    logger: o.logger,
    browserRelay: o.relayPort > 0 ? { port: o.relayPort } : null,
    createSession: (spec) => {
      if (factory === null) throw new AppError(SystemErrorCode.internal, 'SessionFactory 尚未就绪')
      return factory.create(spec)
    },
    sessionFiles: ports.sessionFiles,
    draftControls: (init) =>
      Promise.resolve(
        draftControlsOf({
          current: init.current,
          posture: init.posture,
          registry: registryPortOf(registry),
          root,
          thinking: init.thinking,
          hidden: init.hidden,
        }),
      ),
    commandCatalog: (cwd, options) => listCommandCatalog(cwd, options),
    models: ports.models,
    settings: ports.settings,
    skills: ports.skills,
    mcp: ports.mcp,
    plugins: ports.plugins,
    ...(seams === null || seams.warmSession === true ? { warm: scheduleWarm } : {}),
    beforeOpenSession: () => {
      cancelWarm()
      scheduleModelRefresh()
    },
    disposeRuntime: async () => {
      cancelWarm()
      if (modelRefreshTimer !== undefined) {
        clearTimeout(modelRefreshTimer)
        modelRefreshTimer = undefined
      }
      ports.dispose()
      await mcp.dispose()
      await root.flush()
    },
  })
  const tools = engine.toolSpecs()
  o.logger.info('engine tools ready', { event: 'engine.tools.ready', count: tools.size, status: 'ready' })
  const policyExtensionPath = seams === null ? ensurePolicyExtensionFile(o.layout.coreDir) : undefined
  factory = new SessionFactory({
    layout: o.layout,
    logger: o.logger,
    root,
    createAgentSession: async (options) =>
      (await omp.createAgentSession(options as never)) as unknown as Record<string, unknown>,
    sessionManager: omp.SessionManager,
    authStorage,
    registry,
    tools,
    policyCheck: () => engine.policy,
    ...(policyExtensionPath === undefined ? {} : { policyExtensionPath }),
    mcp,
    testSeams: seams,
    disableAutoTitle: seams?.disableAutoTitle === true,
    resolveModel: (selector) =>
      resolveSessionModel(
        {
          find: (provider, id) => registry.find(provider, id),
          hasConfiguredAuth: (model) => registry.hasConfiguredAuth(model as never),
        },
        selector,
      ),
    modelRoles: () => root.getModelRoles(),
    wrapSession: (sessionInput) => {
      const sessionId = (sessionInput.agentSession as { sessionId?: string }).sessionId
      const logger = sessionId === undefined ? o.logger : o.logger.child({ traceId: sessionInput.spec.key, sessionId })
      return wrapOmpSession({
        ...sessionInput,
        logger,
        mediaRef,
        subagentBus:
          (
            sessionInput.created as {
              subagentEventBus?: { on(channel: string, listener: (data: unknown) => void): () => void }
            }
          ).subagentEventBus ?? null,
        // omp 知识 #6：initializeExtensions 只在 '/modes/runtime-init' 子路径导出
        initializeExtensions: async (agentSession: unknown, uiContext: unknown) => {
          const init = await import('@oh-my-pi/pi-coding-agent/modes/runtime-init')
          await init.initializeExtensions(agentSession as never, {
            mode: 'print',
            uiContext: uiContext as never,
            reportSendError: (action, error) =>
              o.logger.warn('extension send failed', {
                event: 'engine.extension.send_failed',
                action,
                error: error.message,
              }),
            reportRuntimeError: (error) =>
              o.logger.warn('extension runtime error', { event: 'engine.extension.runtime_error', error }),
          })
        },
        model: sessionInput.model,
        thinking: sessionInput.spec.thinking,
        modelCatalog: (ref) => {
          const found = registry.find(ref.provider, ref.id)
          if (found === undefined) return null
          return {
            label: found.name ?? found.id,
            efforts: found.thinking?.efforts ?? [],
            defaultLevel: found.thinking?.defaultLevel ?? null,
          }
        },
      })
    },
  })
  return engine
}
