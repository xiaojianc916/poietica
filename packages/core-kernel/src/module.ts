import type { Clock, DisposableStore, Logger } from '@poietica/foundation'
import type { Contract } from '@poietica/rpc/contract'
import type { RuntimeServices } from '@poietica/runtime/contract'
import type { DataLayout } from '@poietica/runtime/layout'
import type { Migration, ModuleDatabase } from '@poietica/storage/sqlite'
import type { AgentToolRegistry } from './agent-tools'
import type { BuiltinSkillRegistry } from './builtin-skills'
import type { CoreEvent, CoreEventBus } from './events'
import type { IdempotencyService } from './idempotency'
import type { JobRecord, KernelJobsService } from './jobs'
import type { OutboxService } from './outbox'
import type { CoreRpcBinding, HostCaller } from './rpc-binding'
import type { ModuleServices } from './services/registry'
import type { WorkflowRecord, WorkflowService } from './workflows'

export type ModuleKind = 'domain' | 'capability' | 'agent-runtime' | 'agent-tool' | 'integration' | 'surface'
export type ModuleProcess = 'core' | 'host' | 'ui'

export interface CoreModuleDescriptor {
  readonly id: string
  readonly kind: ModuleKind
  readonly tier: number
  readonly processes: readonly ModuleProcess[]
  readonly module: CoreModule
}

export interface CoreModuleDescriptorView extends CoreModuleDescriptor {
  readonly rpc: {
    readonly methods: readonly string[]
    readonly notifications: readonly string[]
  }
  readonly events: readonly string[]
  readonly tables: readonly string[]
  readonly settings: readonly string[]
}

export interface OutboxHandlerRegistry {
  register(topic: string, handle: (payload: unknown) => void | Promise<void>): void
}

export interface JobHandlerRegistry {
  register(kind: string, handle: (payload: unknown, job: JobRecord) => void | Promise<void>): void
}

export interface WorkflowHandlerRegistry {
  register(kind: string, resume: (record: WorkflowRecord) => void | Promise<void>): void
}

export interface CoreModule<C extends Contract = Contract> {
  readonly id: string
  readonly kind?: ModuleKind
  readonly tablePrefix?: string
  readonly contract?: C
  readonly dependsOn?: readonly string[]
  readonly events?: readonly CoreEvent<unknown>[]
  readonly settings?: readonly string[]
  readonly migrations?: readonly Migration[]
  setup(ctx: CoreModuleContext<C>): void | Promise<void>
}

export type CoreDataMode =
  { readonly mode: 'readWrite' } | { readonly mode: 'readOnly'; readonly reason: 'data_too_new' | 'migration_failed' }

export interface CoreContainment {
  readonly level: 'job' | 'off'
  readonly reason: string | null
}

export interface CoreRuntimeInfo {
  readonly coreVersion: string
  readonly engineVersion: string
  readonly dataMode: CoreDataMode
  readonly containment: CoreContainment
  setLogLevel(level: 'debug' | 'info' | 'warn' | 'error'): void
}

export interface CoreModuleContext<C extends Contract = Contract> {
  readonly moduleId: string
  readonly logger: Logger
  readonly clock: Clock
  readonly layout: DataLayout
  readonly db: ModuleDatabase
  readonly outbox: OutboxService
  readonly outboxHandlers: OutboxHandlerRegistry
  readonly jobs: KernelJobsService
  readonly jobHandlers: JobHandlerRegistry
  readonly idempotency: IdempotencyService
  readonly workflows: WorkflowService
  readonly workflowHandlers: WorkflowHandlerRegistry
  readonly agentRuntime: RuntimeServices
  readonly rpc: CoreRpcBinding<C>
  readonly host: HostCaller
  readonly services: ModuleServices
  readonly events: CoreEventBus
  readonly agentTools: AgentToolRegistry
  readonly builtinSkills: BuiltinSkillRegistry
  readonly runtime: CoreRuntimeInfo
  readonly lifecycle: {
    onReady(fn: () => void | Promise<void>): void
    onShutdown(fn: () => void | Promise<void>): void
  }
  readonly disposables: DisposableStore
}

export function defineCoreModule<C extends Contract>(m: CoreModule<C>): CoreModule<C> {
  return m
}
