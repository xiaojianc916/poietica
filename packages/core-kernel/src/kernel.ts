import { existsSync } from 'node:fs'
import type { AppContract } from '@poietica/contract-kit'
import {
  AppError,
  type Clock,
  Deferred,
  DisposableStore,
  type Logger,
  SystemErrorCode,
  withTimeout,
} from '@poietica/foundation'
import { type InboundContext, Router, RpcPeer, type Transport } from '@poietica/rpc'
import { CORE_SHUTDOWN_BUDGET_MS, type DataLayout } from '@poietica/runtime-layout'
import type { AgentEngine, RuntimeServices } from '@poietica/runtime-protocol'
import {
  backupDatabase,
  type Database,
  discardBackup,
  type MigrationPlan,
  type ModuleMigrations,
  openDatabase,
  planMigrations,
  runMigrations,
} from '@poietica/storage-sqlite'
import { createAgentToolRegistry } from './agent-tools'
import { type BuiltinSkillSpec, createBuiltinSkillRegistry, materializeBuiltinSkills } from './builtin-skills'
import { describeCoreModules } from './descriptor'
import { createEventHub } from './events'
import { createIdempotency } from './idempotency'
import { createJobRunner, type JobHandler, type JobRunner } from './job-runner'
import { createKernelJobs, type KernelJobsService } from './jobs'
import type {
  CoreContainment,
  CoreDataMode,
  CoreModule,
  CoreModuleContext,
  CoreModuleDescriptor,
  CoreModuleDescriptorView,
  JobHandlerRegistry,
  OutboxHandlerRegistry,
  WorkflowHandlerRegistry,
} from './module'
import { sortModules } from './module-graph'
import { createOutbox } from './outbox'
import { createOutboxDispatcher, type OutboxDispatcher, type OutboxHandler } from './outbox-dispatcher'
import { createCoreRpcBinding, createHostCaller } from './rpc-binding'
import { createServiceRegistry } from './services/registry'
import { resumeWorkflows, type WorkflowHandler } from './workflow-resume'
import { createWorkflowService, type WorkflowService } from './workflows'

export interface CoreKernelOptions {
  readonly modules: readonly CoreModule[]
  readonly engine: AgentEngine
  readonly databaseFile: string
  readonly layout: DataLayout
  readonly logger: Logger
  readonly clock: Clock
  readonly transport: Transport
  readonly appContract: AppContract
  readonly protocolVersion: number
  readonly coreVersion: string
  readonly engineVersion: string
  readonly strict: boolean
  readonly containment?: CoreContainment
  readonly moduleDescriptors?: readonly CoreModuleDescriptor[]
  readonly backupKeep?: number
  readonly outboxDispatch?: boolean
  readonly runtime: {
    setLogLevel(level: 'debug' | 'info' | 'warn' | 'error'): void
  }
}

export interface CoreKernel {
  start(): Promise<void>
  shutdown(reason: string): Promise<void>
  onExit(fn: (code: number) => void): void
  readonly services: { get: CoreModuleContext['services']['get'] }
  readonly descriptors: readonly CoreModuleDescriptorView[]
}

type KernelState = 'created' | 'starting' | 'ready' | 'stopping' | 'stopped'

const SHUTDOWN_HOOK_TIMEOUT_MS = 5_000
const STARTUP_ABORT_WAIT_MS = 3_000
const INFLIGHT_DRAIN_MS = 1_500
function createRuntimeServices(engine: AgentEngine): RuntimeServices {
  return {
    info: engine.info,
    sessions: {
      openSession: (spec) => engine.openSession(spec),
      sessionFiles: engine.sessionFiles,
      draftControls: (init) => engine.draftControls(init),
      commandCatalog: (cwd, options) => engine.commandCatalog(cwd, options),
    },
    models: engine.models,
    settings: engine.settings,
    skills: engine.skills,
    mcp: engine.mcp,
    plugins: engine.plugins,
    browser: { relay: () => engine.browserRelay() },
  }
}

async function startPersistentWorkers(o: {
  readonly workflows: WorkflowService
  readonly workflowHandlers: readonly WorkflowHandler[]
  readonly jobs: KernelJobsService
  readonly jobHandlers: readonly JobHandler[]
  readonly logger: Logger
  readonly clock: Clock
}): Promise<JobRunner | undefined> {
  try {
    const resumed = await resumeWorkflows({
      workflows: o.workflows,
      handlers: o.workflowHandlers,
      logger: o.logger,
    })
    if (resumed > 0) o.logger.info('workflows resumed', { event: 'core.workflows.resumed', count: resumed })
  } catch (error) {
    o.logger.warn('workflow resume failed', { event: 'core.workflows.resume_failed', error })
  }
  if (o.jobHandlers.length === 0) return undefined
  const runner = createJobRunner({
    jobs: o.jobs,
    handlers: o.jobHandlers,
    logger: o.logger,
    clock: o.clock,
  })
  runner.start()
  void runner
    .tick()
    .catch((error: unknown) => o.logger.warn('job tick failed', { event: 'core.jobs.tick_failed', error }))
  return runner
}

function descriptorOf(byId: ReadonlyMap<string, CoreModuleDescriptor>, module: CoreModule): CoreModuleDescriptor {
  const descriptor = byId.get(module.id)
  if (descriptor === undefined) {
    throw new AppError(SystemErrorCode.moduleGraphInvalid, `模块 ${module.id} 没有描述符`)
  }
  if (descriptor.module !== module) {
    throw new AppError(SystemErrorCode.moduleGraphInvalid, `模块 ${module.id} 的描述符指向另一份实现`)
  }
  if (module.kind !== undefined && module.kind !== descriptor.kind) {
    throw new AppError(
      SystemErrorCode.moduleGraphInvalid,
      `模块 ${module.id} 声明为 ${module.kind}，描述符却是 ${descriptor.kind}`,
    )
  }
  if (!descriptor.processes.includes('core')) {
    throw new AppError(SystemErrorCode.moduleGraphInvalid, `模块 ${module.id} 没有声明 core 进程`)
  }
  return descriptor
}

function assertTierOrder(
  byId: ReadonlyMap<string, CoreModuleDescriptor>,
  module: CoreModule,
  descriptor: CoreModuleDescriptor,
): void {
  for (const dependency of module.dependsOn ?? []) {
    const upstream = byId.get(dependency)
    if (upstream !== undefined && upstream.tier >= descriptor.tier) {
      throw new AppError(
        SystemErrorCode.moduleGraphInvalid,
        `模块 ${module.id}（第 ${descriptor.tier} 级）不能依赖同级或更高的 ${dependency}（第 ${upstream.tier} 级）`,
      )
    }
  }
}

const ENGINE_DISPOSE_FLOOR_MS = 1_000
const DEFAULT_BACKUP_KEEP = 1

async function syncBuiltinSkills(
  dir: string,
  skills: ReadonlyMap<string, BuiltinSkillSpec>,
  log: Logger,
): Promise<void> {
  await materializeBuiltinSkills(dir, skills, log)
  if (skills.size > 0) {
    log.info('builtin skills ready', { event: 'core.builtin_skills.ready', count: skills.size })
  }
}

const READONLY_WRITE = /readonly database|read-only|query_only|attempt to write/i

export function createCoreKernel(opts: CoreKernelOptions): CoreKernel {
  const log = opts.logger.child({ scope: 'kernel' })
  const router = new Router()
  const registry = createServiceRegistry()
  const eventHub = createEventHub()
  const readyHooks: Array<{ moduleId: string; fn: () => void | Promise<void> }> = []
  const shutdownHooks: Array<{ moduleId: string; fn: () => void | Promise<void> }> = []
  const moduleDisposables: DisposableStore[] = []
  const exitListeners: Array<(code: number) => void> = []
  let state: KernelState = 'created'
  let exitCode: number | null = null
  let starting: Promise<void> | undefined
  let peer: RpcPeer | undefined
  let db: Database | undefined
  let toolsFrozen = false
  let builtinSkillsFrozen = false
  const builtinSkills = new Map<string, BuiltinSkillSpec>()
  let outboxDispatcher: OutboxDispatcher | undefined
  let jobRunner: JobRunner | undefined
  let dataMode: CoreDataMode = { mode: 'readWrite' }
  const containment: CoreContainment = opts.containment ?? { level: 'off', reason: null }
  let inflight = 0
  let drained: Deferred<void> | undefined

  const getPeer = (): RpcPeer => {
    if (peer === undefined) throw new AppError(SystemErrorCode.internal, 'RPC 对端尚未创建')
    return peer
  }

  async function onRequest(method: string, params: unknown, ctx: InboundContext): Promise<unknown> {
    if (method === 'core.shutdown') {
      queueMicrotask(() => {
        void shutdown('requested by host')
      })
      return {}
    }
    if (state !== 'ready') throw new AppError(SystemErrorCode.coreUnavailable, `Core 当前状态为 ${state}，暂不处理请求`)
    inflight++
    try {
      return await router.handle(method, params, ctx)
    } catch (e) {
      if (dataMode.mode === 'readOnly' && READONLY_WRITE.test(String(e))) {
        throw new AppError(SystemErrorCode.dataReadOnly, '数据当前以只读方式打开，这次修改没有保存')
      }
      throw e
    } finally {
      inflight--
      if (inflight === 0) drained?.resolve()
    }
  }

  function validateModules(sorted: readonly CoreModule[]): void {
    const contractIds = new Set(opts.appContract.contracts.map((c) => c.id))
    for (const m of sorted) {
      if (m.contract === undefined) continue
      if (m.contract.id !== m.id) {
        throw new AppError(
          SystemErrorCode.moduleGraphInvalid,
          `模块 ${m.id} 的契约 id 是 ${m.contract.id}，二者必须相同`,
        )
      }
      if (!contractIds.has(m.contract.id)) {
        throw new AppError(SystemErrorCode.moduleGraphInvalid, `模块 ${m.id} 的契约没有被 @poietica/protocol 汇总`)
      }
    }
  }

  function validateDescriptors(sorted: readonly CoreModule[]): void {
    const descriptors = opts.moduleDescriptors
    if (descriptors === undefined || descriptors.length === 0) return
    const byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]))
    for (const module of sorted) {
      assertTierOrder(byId, module, descriptorOf(byId, module))
    }
    if (byId.size !== sorted.length) {
      throw new AppError(SystemErrorCode.moduleGraphInvalid, '描述符数量与模块清单不一致')
    }
  }

  function assertAllCoreMethodsHandled(): void {
    const missing: string[] = []
    for (const [name, def] of opts.appContract.methods) {
      if (def.owner !== 'core' || name === 'core.shutdown') continue
      if (!router.has(name)) missing.push(name)
    }
    if (missing.length > 0) {
      throw new AppError(SystemErrorCode.unhandledMethod, `以下 owner='core' 的方法没有实现：${missing.join(', ')}`)
    }
  }

  const aborted = (): boolean => state !== 'starting'

  function start(): Promise<void> {
    if (state !== 'created') return Promise.reject(new AppError(SystemErrorCode.conflict, 'start() 只能调用一次'))
    state = 'starting'
    starting = startModules()
    return starting
  }

  const noteSlowReadyHook = (moduleId: string, started: number): void => {
    const durationMs = opts.clock.now() - started
    if (durationMs >= 500) log.info('onReady hook slow', { event: 'core.on_ready.slow', module: moduleId, durationMs })
  }

  async function runReadyHooks(): Promise<void> {
    for (const h of readyHooks) {
      if (aborted()) return
      const started = opts.clock.now()
      try {
        await h.fn()
      } catch (e) {
        if (aborted()) return
        log.warn('onReady hook failed', { event: 'core.on_ready.failed', module: h.moduleId, error: e })
        getPeer().notify('core.notice', { level: 'error', message: `${h.moduleId} 初始化未完成：${String(e)}` })
      } finally {
        noteSlowReadyHook(h.moduleId, started)
      }
    }
  }

  async function awaitStartupYield(budget: number): Promise<void> {
    if (starting === undefined) return
    await withTimeout(
      starting.catch(() => undefined),
      budget,
      () => new Error('startup abort timeout'),
      opts.clock,
    ).catch(() => log.warn('startup step did not yield before shutdown', { event: 'core.startup.abort_timeout' }))
  }

  async function startModules(): Promise<void> {
    const strayNotifications = new Map<string, number>()
    peer = new RpcPeer({
      name: 'core',
      transport: opts.transport,
      logger: opts.logger.child({ scope: 'rpc' }),
      onRequest,
      onNotification: (method) => {
        const count = (strayNotifications.get(method) ?? 0) + 1
        strayNotifications.set(method, count)
        if (count === 1 || count % 100 === 0) {
          log.warn('unexpected notification from host', { event: 'core.stray_notification', method, count })
        }
      },
    })
    opts.transport.onClose((reason) => {
      void shutdown(`transport closed: ${reason}`)
    })
    const sorted = sortModules(opts.modules)
    validateModules(sorted)
    validateDescriptors(sorted)
    db = openStorage(sorted)
    const outbox = createOutbox(db, { clock: opts.clock, readonly: dataMode.mode === 'readOnly' })
    const outboxHandlerMap = new Map<string, OutboxHandler[]>()
    const outboxHandlers: OutboxHandlerRegistry = {
      register(topic, handle) {
        const held = outboxHandlerMap.getOrInsertComputed(topic, () => [])
        held.push({ topic, handle })
      },
    }
    const jobs = createKernelJobs(db, { clock: opts.clock, readonly: dataMode.mode === 'readOnly' })
    const idempotency = createIdempotency(db, { clock: opts.clock, readonly: dataMode.mode === 'readOnly' })
    const workflows = createWorkflowService(db, { clock: opts.clock, readonly: dataMode.mode === 'readOnly' })
    const jobHandlerMap = new Map<string, JobHandler>()
    const jobHandlers: JobHandlerRegistry = {
      register(kind, handle) {
        if (jobHandlerMap.has(kind)) throw new Error(`job kind 已有主人：${kind}`)
        jobHandlerMap.set(kind, { kind, handle })
      },
    }
    const workflowHandlerMap = new Map<string, WorkflowHandler>()
    const workflowHandlers: WorkflowHandlerRegistry = {
      register(kind, resume) {
        if (workflowHandlerMap.has(kind)) throw new Error(`workflow kind 已有主人：${kind}`)
        workflowHandlerMap.set(kind, { kind, resume })
      },
    }
    for (const m of sorted) {
      const disposables = new DisposableStore()
      moduleDisposables.push(disposables)
      const logger = opts.logger.child({ module: m.id })
      const ctx: CoreModuleContext = {
        moduleId: m.id,
        logger,
        clock: opts.clock,
        layout: opts.layout,
        db: db.forModule(m.id, m.tablePrefix),
        outbox,
        outboxHandlers,
        jobs,
        jobHandlers,
        idempotency,
        workflows,
        workflowHandlers,
        agentRuntime: createRuntimeServices(opts.engine),
        rpc: createCoreRpcBinding(m.contract, { moduleId: m.id, router, peer: getPeer, strict: opts.strict }),
        host: createHostCaller({ peer: getPeer }),
        services: registry.scoped(m.id, m.dependsOn ?? []),
        events: eventHub.scoped(m.id, m.dependsOn ?? [], logger),
        agentTools: createAgentToolRegistry(opts.engine, m.id, () => toolsFrozen),
        builtinSkills: createBuiltinSkillRegistry(m.id, builtinSkills, () => builtinSkillsFrozen),
        runtime: {
          coreVersion: opts.coreVersion,
          engineVersion: opts.engineVersion,
          dataMode,
          containment,
          ...opts.runtime,
        },
        lifecycle: {
          onReady: (fn) => {
            readyHooks.push({ moduleId: m.id, fn })
          },
          onShutdown: (fn) => {
            shutdownHooks.push({ moduleId: m.id, fn })
          },
        },
        disposables,
      }
      const t0 = opts.clock.now()
      await m.setup(ctx)
      if (aborted()) return
      const durationMs = opts.clock.now() - t0
      log.info('module ready', {
        event: 'core.module.ready',
        module: m.id,
        durationMs,
        ms: durationMs,
        status: 'ready',
      })
    }
    builtinSkillsFrozen = true
    await syncBuiltinSkills(opts.layout.ompBuiltinSkillsDir, builtinSkills, log)
    if (opts.outboxDispatch !== false && outboxHandlerMap.size > 0 && dataMode.mode !== 'readOnly') {
      outboxDispatcher = createOutboxDispatcher({
        outbox,
        handlers: [...outboxHandlerMap.values()].flat(),
        logger: log.child({ scope: 'outbox' }),
        clock: opts.clock,
      })
      outboxDispatcher.start()
      void outboxDispatcher
        .tick()
        .catch((error: unknown) => log.warn('outbox tick failed', { event: 'core.outbox.tick_failed', error }))
    }
    if (dataMode.mode !== 'readOnly') {
      jobRunner = await startPersistentWorkers({
        workflows,
        workflowHandlers: [...workflowHandlerMap.values()],
        jobs,
        jobHandlers: [...jobHandlerMap.values()],
        logger: log.child({ scope: 'workers' }),
        clock: opts.clock,
      })
    }
    assertAllCoreMethodsHandled()
    opts.engine.freezeTools()
    toolsFrozen = true
    await runReadyHooks()
    if (aborted()) return
    state = 'ready'
    getPeer().notify('core.ready', {
      coreVersion: opts.coreVersion,
      protocolVersion: opts.protocolVersion,
      engineVersion: opts.engineVersion,
      dataMode,
      containment,
    })
    log.info('core ready', {
      event: 'core.ready',
      coreVersion: opts.coreVersion,
      engineVersion: opts.engineVersion,
      protocolVersion: opts.protocolVersion,
      modules: sorted.length,
      dataMode: dataMode.mode,
      status: 'ready',
    })
    notifyReadOnly()
  }

  function notifyReadOnly(): void {
    if (dataMode.mode === 'readOnly') {
      getPeer().notify('core.notice', {
        level: 'warn',
        message:
          dataMode.reason === 'data_too_new'
            ? '数据由更新版本的 Poietica 创建，当前以只读方式打开；请升级到新版本后再修改'
            : '数据库升级失败，已回滚到升级前的状态并以只读方式打开；请查看日志',
        data: { dataMode: dataMode.mode, reason: dataMode.reason },
      })
    }
  }

  function openStorage(sorted: readonly CoreModule[]): Database {
    const modules: ModuleMigrations[] = []
    for (const module of sorted) modules.push({ moduleId: module.id, migrations: module.migrations ?? [] })
    const file = opts.databaseFile
    const fresh = file === ':memory:' || !existsSync(file)
    const opened = openDatabase(file)
    const plan: MigrationPlan = planMigrations(opened, modules)
    if (plan.tooNew.length > 0) {
      log.error('database is newer than this build, opening read-only', {
        event: 'data.too_new',
        modules: plan.tooNew,
        status: 'failed',
      })
      return reopenReadonly(opened, 'data_too_new')
    }
    if (plan.pending.length === 0) {
      runMigrations(opened, modules)
      return opened
    }
    return migrateWithBackup(opened, modules, plan, fresh)
  }

  function migrateWithBackup(
    opened: Database,
    modules: readonly ModuleMigrations[],
    plan: MigrationPlan,
    fresh: boolean,
  ): Database {
    const backup = fresh ? null : backupBeforeMigration(opened, plan)
    try {
      runMigrations(opened, modules, () => opts.clock.now())
    } catch (e) {
      log.error('migration failed, rolled back; opening read-only', {
        event: 'data.migration.failed',
        error: e,
        status: 'failed',
      })
      if (opts.databaseFile === ':memory:') throw e
      return reopenReadonly(opened, 'migration_failed')
    }
    removeBackup(backup)
    return opened
  }

  function removeBackup(backup: string | null): void {
    if (backup === null) return
    try {
      discardBackup(backup)
      log.info('migration finished, pre-migration backup removed', {
        event: 'data.migration.completed',
        backup,
        status: 'completed',
      })
    } catch (error) {
      log.warn('pre-migration backup not removed', { event: 'data.migration.backup_kept', backup, error })
    }
  }

  function backupBeforeMigration(opened: Database, plan: MigrationPlan): string {
    const backup = backupDatabase(opened, {
      dir: opts.layout.dbBackupsDir,
      label: `v${opts.coreVersion}`,
      keep: opts.backupKeep ?? DEFAULT_BACKUP_KEEP,
      now: () => opts.clock.now(),
    })
    log.info('database backed up before migration', {
      event: 'data.migration.backup',
      backup,
      pending: plan.pending,
    })
    return backup
  }

  function reopenReadonly(current: Database, reason: 'data_too_new' | 'migration_failed'): Database {
    current.close()
    dataMode = { mode: 'readOnly', reason }
    return openDatabase(opts.databaseFile, { readonly: true })
  }

  async function shutdown(reason: string): Promise<void> {
    if (state === 'stopping' || state === 'stopped') return
    const wasStarted = state !== 'created'
    const wasStarting = state === 'starting'
    state = 'stopping'
    outboxDispatcher?.stop()
    outboxDispatcher = undefined
    jobRunner?.stop()
    jobRunner = undefined
    log.info('shutting down', { event: 'core.stopping', reason, status: 'stopping' })
    const deadline = opts.clock.now() + CORE_SHUTDOWN_BUDGET_MS
    const remaining = (cap: number): number => Math.max(0, Math.min(cap, deadline - opts.clock.now()))
    try {
      if (wasStarting) await awaitStartupYield(remaining(STARTUP_ABORT_WAIT_MS))
      await drainInflight(remaining(INFLIGHT_DRAIN_MS))
      await runShutdownHooks(remaining)
      disposeModules()
      if (wasStarted) await disposeEngine(remaining)
    } finally {
      db?.close()
      peer?.dispose()
    }
    state = 'stopped'
    exitCode = 0
    for (const fn of exitListeners) fn(0)
  }

  async function drainInflight(budget: number): Promise<void> {
    if (inflight <= 0) return
    if (budget <= 0) {
      log.warn('shutdown budget exhausted, skipping inflight drain', {
        event: 'core.shutdown.budget_exhausted',
        inflight,
      })
      return
    }
    drained = new Deferred<void>()
    await withTimeout(drained.promise, budget, () => new Error('drain timeout'), opts.clock).catch(() =>
      log.warn('in-flight requests did not finish', { event: 'core.shutdown.inflight_timeout', inflight }),
    )
  }

  async function runShutdownHooks(remaining: (cap: number) => number): Promise<void> {
    for (const h of [...shutdownHooks].reverse()) {
      const budget = remaining(SHUTDOWN_HOOK_TIMEOUT_MS)
      if (budget === 0) {
        log.warn('shutdown budget exhausted, skipping hook', {
          event: 'core.shutdown.hook_skipped',
          module: h.moduleId,
        })
        continue
      }
      await withTimeout(Promise.try(h.fn), budget, () => new Error('timeout'), opts.clock).catch((e: unknown) =>
        log.warn('onShutdown hook failed', { event: 'core.shutdown.hook_failed', module: h.moduleId, error: e }),
      )
    }
  }

  function disposeModules(): void {
    for (const d of [...moduleDisposables].reverse()) {
      try {
        d.dispose()
      } catch (e) {
        log.warn('dispose failed', { event: 'core.dispose.failed', error: e })
      }
    }
  }

  async function disposeEngine(remaining: (cap: number) => number): Promise<void> {
    const budget = Math.max(ENGINE_DISPOSE_FLOOR_MS, remaining(Number.POSITIVE_INFINITY))
    await withTimeout(opts.engine.dispose(), budget, () => new Error('engine dispose timeout'), opts.clock).catch(
      (e: unknown) => log.warn('engine dispose failed', { event: 'core.engine.dispose_failed', error: e }),
    )
  }

  return {
    start,
    shutdown,
    onExit: (fn) => {
      if (exitCode !== null) {
        const code = exitCode
        queueMicrotask(() => fn(code))
        return
      }
      exitListeners.push(fn)
    },
    services: {
      get: registry.scoped(
        'kernel-test',
        opts.modules.map((m) => m.id),
      ).get,
    },
    descriptors: opts.moduleDescriptors === undefined ? [] : describeCoreModules(opts.moduleDescriptors),
  }
}
