import type { AttachmentsService } from '@poietica/feature-attachments/core-api'
import type { CheckpointService } from '@poietica/feature-checkpoints/core-api'
import type { JournalService } from '@poietica/feature-journal/core-api'
import type {
  CreateSessionPool,
  SessionPool,
  SubmissionService,
  SubmissionWriteLeasePort,
  TurnContextRegistry,
  TurnService,
} from '@poietica/feature-runs/core-api'
import type { ThreadRow, ThreadsRepository, ThreadsService } from '@poietica/feature-threads/core-api'
import type { CreateEventRouter, EventRouter, TimelineService } from '@poietica/feature-timeline/core-api'
import type { WorkspacesService } from '@poietica/feature-workspaces/core-api'
import type { Clock, Logger } from '@poietica/foundation'
import type { QueueView, Thread, TurnState } from '@poietica/product-model'
import type {
  CommandOutputTone,
  ContextUsage,
  Controls,
  EngineSessionEvent,
  FileChange,
  Interaction,
  SideTopic,
  UsageSample,
} from '@poietica/runtime-protocol'
import type { ModuleDatabase } from '@poietica/storage-sqlite'
import type { ConversationRuntime } from './runtime'
import type { SideDelta } from './side-topic-hub'

export interface ConversationCoreDeps {
  readonly db: ModuleDatabase
  readonly repo: ThreadsRepository
  readonly threads: ThreadsService
  readonly createSessionPool: CreateSessionPool
  readonly submissionsService: SubmissionService
  readonly turnService: TurnService
  readonly createEventRouter: CreateEventRouter
  readonly runtime: ConversationRuntime
  readonly journal: JournalService
  readonly checkpoints?: CheckpointService
  readonly hub: TimelineService
  readonly workspaces: WorkspacesService
  readonly attachments: AttachmentsService
  readonly writeLease?: SubmissionWriteLeasePort
  readonly clock: Clock
  readonly logger: Logger
  readonly readOnly?: boolean
  readonly enqueueThreadRemoved?: (threadId: string) => void
  readonly emitThreadUpdated: (thread: Thread) => void
  readonly emitThreadRemoved: (threadId: string) => void
  readonly emitTurnState: (state: TurnState) => void
  readonly emitTurnDropped: (p: { threadId: string; clientTurnId: string | null; text: string }) => void
  readonly emitQueue: (p: { threadId: string; queue: QueueView }) => void
  readonly emitControls: (p: { threadId: string; controls: Controls }) => void
  readonly emitContextUsage: (p: { threadId: string; usage: ContextUsage | null }) => void
  readonly emitCommandOutput: (p: { threadId: string; text: string; tone: CommandOutputTone }) => void
  readonly emitCommandsChanged: (p: { threadId: string }) => void
  readonly emitFileChanged: (p: { threadId: string } & FileChange) => void
  readonly onStepCompleted?: (p: { threadId: string; stepId: string }) => void
  readonly emitSideTopic: (p: { threadId: string; topic: SideTopic }) => void
  readonly emitSideDelta: (p: SideDelta) => void
  readonly emitSideNotice: (p: { threadId: string; message: string }) => void
  readonly emitInteractionRequested: (p: { threadId: string; interaction: Interaction }) => void
  readonly emitInteractionResolved: (p: { threadId: string; interactionId: string }) => void
  readonly emitSubmissionChanged: (submission: import('../contract').SubmissionView) => void
  readonly emitSubmissionRemoved: (p: { threadId: string; clientTurnId: string }) => void
  readonly emitTurnSettled: (p: {
    threadId: string
    outcome: 'completed' | 'cancelled' | 'failed'
    error: { code: string; message: string } | null
  }) => void
  readonly emitSubmissionFailed: (p: {
    threadId: string
    clientTurnId: string
    deliverAs: 'turn' | 'steer' | 'followUp'
    error: { code: string; message: string }
  }) => void
  readonly emitUsageSampled: (p: { threadId: string; sample: UsageSample; at: number }) => void
  readonly turnContext?: TurnContextRegistry
  readonly emitUserMessage: (p: { threadId: string; at: number }) => void
}

export class ConversationCore {
  private readonly pool: SessionPool
  private readonly router: EventRouter
  readonly threads: ThreadsService
  readonly turns: TurnService
  readonly submissions: SubmissionService

  constructor(d: ConversationCoreDeps) {
    const repo = d.repo

    this.threads = d.threads
    this.threads.configure({
      runtime: { sessionFiles: d.runtime.sessionFiles },
      workspaces: d.workspaces,
      attachments: d.attachments,
      hub: d.hub,
      sessionState: (threadId) => this.pool.peek(threadId)?.state() ?? 'idle',
      peekSession: (threadId) => this.pool.peek(threadId),
      isOpening: (threadId) => this.pool.isOpening(threadId),
      releaseSession: (threadId) => this.pool.release(threadId),
      emitThreadUpdated: d.emitThreadUpdated,
      emitThreadRemoved: d.emitThreadRemoved,
      onThreadRemoved: (threadId) => {
        this.router.forget(threadId)
        this.submissions.forget(threadId)
      },
      ...(d.enqueueThreadRemoved === undefined ? {} : { onThreadDeleted: d.enqueueThreadRemoved }),
    })

    this.pool = d.createSessionPool({
      runtime: d.runtime,
      clock: d.clock,
      logger: d.logger,
      describe: (threadId) => this.threads.describe(threadId),
      onOpened: (threadId, session) => {
        this.threads.onOpened(threadId, session)
        try {
          this.router.onEvent(threadId, { type: 'controls', controls: session.controls() })
        } catch (error) {
          d.logger.warn('controls snapshot on open failed', { threadId, error: String(error) })
        }
        d.emitCommandsChanged({ threadId })
      },
      onEvent: (threadId, event) => {
        this.router.onEvent(threadId, event)
      },
      onReleased: (threadId) => {
        this.threads.onReleased(threadId)
      },
    })

    this.submissions = d.submissionsService
    this.submissions.configure({
      workspaces: d.workspaces,
      attachments: d.attachments,
      ...(d.checkpoints === undefined ? {} : { checkpoints: d.checkpoints }),
      ...(d.journal === undefined ? {} : { journal: d.journal }),
      ...(d.writeLease === undefined ? {} : { writeLease: d.writeLease }),
      requireThread: (threadId) => this.threads.requireRow(threadId),
      autoTitle: (threadId, text) => this.threads.autoTitle(threadId, text),
      markActivity: (threadId) => this.threads.markActivity(threadId),
      emitChanged: d.emitSubmissionChanged,
      emitRemoved: d.emitSubmissionRemoved,
      emitFailed: d.emitSubmissionFailed,
      acquireSession: (threadId) => this.pool.acquire(threadId),
      emitUserMessage: d.emitUserMessage,
      ...(d.turnContext === undefined ? {} : { collectContext: (threadId) => d.turnContext!.collect(threadId) }),
    })

    this.router = d.createEventRouter({
      repo,
      hub: d.hub,
      journal: d.journal,
      submissions: this.submissions,
      clock: d.clock,
      threads: {
        threadOf: (row) => this.threads.threadOf(row as ThreadRow),
        setPosture: (threadId, posture) => this.threads.setPosture(threadId, posture),
        setTitleFromSession: (threadId, title, source, sessionFile) =>
          this.threads.setTitleFromSession(threadId, title, source, sessionFile),
      },
      emitThreadUpdated: d.emitThreadUpdated,
      emitTurnState: d.emitTurnState,
      emitTurnDropped: d.emitTurnDropped,
      emitQueue: d.emitQueue,
      emitControls: d.emitControls,
      emitContextUsage: d.emitContextUsage,
      emitInteractionRequested: d.emitInteractionRequested,
      emitInteractionResolved: d.emitInteractionResolved,
      emitTurnSettled: d.emitTurnSettled,
      emitUsageSampled: d.emitUsageSampled,
      emitCommandOutput: d.emitCommandOutput,
      emitCommandsChanged: d.emitCommandsChanged,
      emitFileChanged: d.emitFileChanged,
      ...(d.onStepCompleted === undefined ? {} : { onStepCompleted: d.onStepCompleted }),
      emitSideTopic: d.emitSideTopic,
      emitSideDelta: d.emitSideDelta,
      emitSideNotice: d.emitSideNotice,
    })

    this.turns = d.turnService
    this.turns.configure({
      runtime: {
        commandCatalog: d.runtime.commandCatalog,
        draftControls: d.runtime.draftControls,
        models: d.runtime.models,
        sessionFiles: d.runtime.sessionFiles,
      },
      journal: d.journal,
      repo,
      pool: this.pool,
      router: this.router,
      submissions: this.submissions,
      workspaces: d.workspaces,
      threads: {
        requireRow: (threadId) => this.threads.requireRow(threadId),
        threadOf: (row) => this.threads.threadOf(row as ThreadRow),
        setPosture: (threadId, posture) => this.threads.setPosture(threadId, posture),
      },
      emitThreadUpdated: d.emitThreadUpdated,
      emitUserMessage: d.emitUserMessage,
    })

    if (d.readOnly !== true) this.submissions.recoverOnStart()
  }

  async dispose(): Promise<void> {
    await this.pool.dispose()
  }

  onEvent(threadId: string, event: EngineSessionEvent): void {
    this.router.onEvent(threadId, event)
  }

  hasThreadState(threadId: string): boolean {
    return this.router.has(threadId) || this.submissions.has(threadId)
  }
}
