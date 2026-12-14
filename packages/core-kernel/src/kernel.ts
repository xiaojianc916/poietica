import { existsSync } from 'node:fs'
import type { AppContract } from '@poietica/contract-kit'
import {
  AppError,
  type Clock,
  createServiceRegistry,
  Deferred,
  DisposableStore,
  type Logger,
  SystemErrorCode,
  sortModules,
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
import { describeCoreModules } from './descriptor'
import { createEventHub } from './events'
import { createIdempotency } from './idempotency'
import { createJobRunner, type JobHandler, type JobRunner } from './job-runner'
import { createKernelJobs, type KernelJobsService } from './jobs'
import type {
  CoreDataMode,
  CoreModule,
  CoreModuleContext,
  CoreModuleDescriptor,
  CoreModuleDescriptorView,
  JobHandlerRegistry,
  OutboxHandlerRegistry,
  RetiredCoreModule,
  WorkflowHandlerRegistry,
} from './module'
import { createOutbox } from './outbox'
import { createOutboxDispatcher, type OutboxDispatcher, type OutboxHandler } from './outbox-dispatcher'
import { createCoreRpcBinding, createHostCaller } from './rpc-binding'
import { resumeWorkflows, type WorkflowHandler } from './workflow-resume'
import { createWorkflowService, type WorkflowService } from './workflows'

export interface CoreKernelOptions {
  readonly modules: readonly CoreModule[]
  readonly engine: AgentEngine
  /** 测试传 ':memory:' */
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
  /**
   * 已经从产品里移除的模块：启动时删掉它们留在库里的表（迁移前备份之前），
   * 真的删掉了东西的那些再在 onReady 之后跑一次各自的 cleanup（例如撤掉它写进引擎配置的服务商）。
   */
  readonly retiredModules?: readonly RetiredCoreModule[]
  /** 生成式装配的描述符；生产由 modules.generated.ts 提供，测试可缺省。 */
  readonly moduleDescriptors?: readonly CoreModuleDescriptor[]
  /** 迁移前备份保留几份；默认 3 */
  readonly backupKeep?: number
  /** 测试可关掉 outbox 定时器（假时钟推进大跨度时不必空转）；默认开。 */
  readonly outboxDispatch?: boolean
  readonly runtime: {
    setLogLevel(level: 'debug' | 'info' | 'warn' | 'error'): void
  }
}

export interface CoreKernel {
  start(): Promise<void>
  shutdown(reason: string): Promise<void>
  /** shutdown 完成后回调（apps/core 用它 process.exit） */
  onExit(fn: (code: number) => void): void
  /** 仅测试使用：读取某模块提供的服务 */
  readonly services: { get: CoreModuleContext['services']['get'] }
  /** 运行时合成的完整模块描述符（没有传 moduleDescriptors 时为空）。 */
  readonly descriptors: readonly CoreModuleDescriptorView[]
}

type KernelState = 'created' | 'starting' | 'ready' | 'stopping' | 'stopped'

const SHUTDOWN_HOOK_TIMEOUT_MS = 5_000
/**
 * 启动途中被要求关停时，等「正在跑的那一步」（某个 setup / onReady）收手的上限。
 * 不等就会在钩子还在用库的时候 close 掉数据库；等太久会吃掉后面钩子的预算。
 */
const STARTUP_ABORT_WAIT_MS = 3_000
const INFLIGHT_DRAIN_MS = 1_500
/** 把完整引擎折成按能力分组的门面；内核只在这里碰完整对象，模块拿到的是窄组。 */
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

/** 启动对账第 5 步：续跑未完成 workflow，再起持久 job 分发器。 */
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

/** engine.dispose 的时间下限：即使前面把预算花光了也要给它。 */
const ENGINE_DISPOSE_FLOOR_MS = 1_000
/**
 * 失败路径上最多留几份迁移前备份。成功路径不经过它 —— 那份备份在迁移成功后立刻删掉
 * （见 openStorage），所以正常情况这个目录始终是空的。
 */
const DEFAULT_BACKUP_KEEP = 1

/** SQLite 拒绝写入只读库时的报错（query_only / SQLITE_READONLY） */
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
  /** start() 的进行中 Promise：shutdown 在启动途中到来时要先等它在下一个检查点收手 */
  let starting: Promise<void> | undefined
  let peer: RpcPeer | undefined
  let db: Database | undefined
  let toolsFrozen = false
  let outboxDispatcher: OutboxDispatcher | undefined
  let jobRunner: JobRunner | undefined
  let dataMode: CoreDataMode = { mode: 'readWrite' }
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

  /**
   * 启动途中是否已被叫停（core.shutdown / Host 断开）。守则 §8.3：每个 await 之后都要重查 ——
   * 否则关停跑完、库已关、exit 回调已发之后，start 还会接着跑剩下的 setup / onReady，最后把
   * 状态写回 ready 并对着已释放的对端发 core.ready。
   */
  const aborted = (): boolean => state !== 'starting'

  function start(): Promise<void> {
    if (state !== 'created') return Promise.reject(new AppError(SystemErrorCode.conflict, 'start() 只能调用一次'))
    state = 'starting'
    starting = startModules()
    return starting
  }

  const noteSlowReadyHook = (moduleId: string, started: number): void => {
    const durationMs = Date.now() - started
    if (durationMs >= 500) log.info('onReady hook slow', { event: 'core.on_ready.slow', module: moduleId, durationMs })
  }

  /** 顺序执行 onReady；单个失败只记录并发 core.notice。每一步前后都重查是否已被叫停。 */
  async function runReadyHooks(): Promise<void> {
    /* 注册顺序就是模块的拓扑序：后一个 onReady 可能依赖前一个已就绪，不能并发。 */
    for (const h of readyHooks) {
      if (aborted()) return
      const started = Date.now()
      try {
        /* 注册顺序 = 拓扑序，后一个 onReady 可能依赖前一个已就绪。 */
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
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

  /** 启动途中被叫停：先让正在跑的那一步走到下一个检查点（它看到 stopping 就收手），再拆钩子与数据库 */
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
    // 先建立 RPC 对端：setup 期间模块就可以 emit 通知（Host 会照常广播）
    const strayNotifications = new Map<string, number>()
    peer = new RpcPeer({
      name: 'core',
      transport: opts.transport,
      logger: opts.logger.child({ scope: 'rpc' }),
      onRequest,
      onNotification: (method) => {
        /* 不该出现的通知按方法去重：对端有 bug 时不该按消息条数刷日志 */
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
        const held = outboxHandlerMap.get(topic) ?? []
        held.push({ topic, handle })
        outboxHandlerMap.set(topic, held)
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
    /*
     * setup 必须按拓扑序逐个完成：依赖方的 setup 会在此时取服务、注册 handler、订阅事件，
     * 上游没装配完就开始下游会把「暂时没有」当成「永远没有」。这不是可以并发的 I/O 批量。
     */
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
        runtime: { coreVersion: opts.coreVersion, engineVersion: opts.engineVersion, dataMode, ...opts.runtime },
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
      /* 模块按拓扑序 setup：后一个可能依赖前一个已装好的服务。 */
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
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

  /**
   * 打开数据库并把它带到当前版本（ADR-004）：
   * 1. 算迁移计划：库比程序新 → 不迁移、以只读打开；
   * 2. 有待执行的迁移 → 先做在线备份，再整批一个事务执行；失败回滚后只读打开，备份留下作人工恢复点；
   * 3. 迁移成功 → **删掉这份备份**：它只为失败路径存在，成功之后留一份整库大小的副本没有意义。
   * 退役模块的数据保留，不能在备份前删除。
   */
  function openStorage(sorted: readonly CoreModule[]): Database {
    const modules = sorted.map((m) => ({ moduleId: m.id, migrations: m.migrations ?? [] }))
    const file = opts.databaseFile
    /* 第一次启动（库文件还不存在）没有可备份的东西 */
    const fresh = file === ':memory:' || !existsSync(file)
    const opened = openDatabase(file)
    // Retired module data is retained: removing it before backup would risk user data.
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

  /** 有待执行的迁移：先备份、整批执行；成功删备份，失败回滚并只读打开（备份留给人工恢复） */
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

  /** 迁移成功后删掉这次备份。删不掉（Windows 上句柄没放开）不挡启动：下次升级前的 prune 会收 */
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
    // 总截止时间：所有分阶段预算都必须从这里算，Host 的宽限期比它更长（R-05 §3.3）
    const deadline = opts.clock.now() + CORE_SHUTDOWN_BUDGET_MS
    const remaining = (cap: number): number => Math.max(0, Math.min(cap, deadline - opts.clock.now()))
    try {
      if (wasStarting) await awaitStartupYield(remaining(STARTUP_ABORT_WAIT_MS))
      await drainInflight(remaining(INFLIGHT_DRAIN_MS))
      await runShutdownHooks(remaining)
      disposeModules()
      if (wasStarted) await disposeEngine(remaining)
    } finally {
      // 数据库与 RPC 对端无论上面成败都要收掉：留着就是「进程不退出」或「库被两个进程打开」
      db?.close()
      peer?.dispose()
    }
    state = 'stopped'
    exitCode = 0
    for (const fn of exitListeners) fn(0)
  }

  /** 等手上的请求跑完；预算用完就放弃等待并记账（Core 要能硬停，不能被一个卡住的请求拖住） */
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

  /** 逆拓扑序串行：依赖顺序有意义，不能并发（R-05 §7） */
  async function runShutdownHooks(remaining: (cap: number) => number): Promise<void> {
    /* 逆拓扑序串行：依赖方先收、被依赖方后收；并发会让预算与依赖顺序都失去意义。 */
    for (const h of [...shutdownHooks].reverse()) {
      const budget = remaining(SHUTDOWN_HOOK_TIMEOUT_MS)
      if (budget === 0) {
        log.warn('shutdown budget exhausted, skipping hook', {
          event: 'core.shutdown.hook_skipped',
          module: h.moduleId,
        })
        continue
      }
      /* 逆拓扑序串行：依赖方先收、被依赖方后收；并发会让预算与依赖顺序都失去意义。 */
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await withTimeout(Promise.resolve().then(h.fn), budget, () => new Error('timeout'), opts.clock).catch(
        (e: unknown) =>
          log.warn('onShutdown hook failed', { event: 'core.shutdown.hook_failed', module: h.moduleId, error: e }),
      )
    }
  }

  /** 逆序释放模块占的资源：一个抛错不挡下一个 */
  function disposeModules(): void {
    for (const d of [...moduleDisposables].reverse()) {
      try {
        d.dispose()
      } catch (e) {
        log.warn('dispose failed', { event: 'core.dispose.failed', error: e })
      }
    }
  }

  /** 引擎释放有下限：前面把预算花光了也要给它，否则 omp 的后台进程会留成孤儿 */
  async function disposeEngine(remaining: (cap: number) => number): Promise<void> {
    const budget = Math.max(ENGINE_DISPOSE_FLOOR_MS, remaining(Number.POSITIVE_INFINITY))
    await withTimeout(opts.engine.dispose(), budget, () => new Error('engine dispose timeout'), opts.clock).catch(
      (e: unknown) => log.warn('engine dispose failed', { event: 'core.engine.dispose_failed', error: e }),
    )
  }

  return {
    start,
    shutdown,
    /* 晚到的监听者（关停已经跑完）立刻收到退出码：否则 Core 在「启动途中 Host 断开」时永远不退出，成为孤儿进程 */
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
