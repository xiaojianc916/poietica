import type { Clock, Logger } from '@poietica/foundation'
import type {
  CommandOutputTone,
  ContextUsage,
  Controls,
  EngineSessionEvent,
  Interaction,
  SideTopic,
  UsageSample,
} from '@poietica/runtime/contract'
import type { ModuleDatabase } from '@poietica/storage/sqlite'
import type { WorkspacesService, WorktreesService } from '@poietica/workspace/services'
import type { QueueView, Thread, TurnState } from '../../contract/conversation'
import type { AttachmentsService } from '../../services/attachments'
import type { JournalService } from '../../services/journal'
import type {
  CreateSessionPool,
  SessionPool,
  SubmissionCheckpointsPort,
  SubmissionService,
  SubmissionWriteLeasePort,
  TurnContextRegistry,
  TurnService,
} from '../../services/runs'
import type { ThreadRow, ThreadsRepository, ThreadsService } from '../../services/threads'
import type { CreateEventRouter, EventRouter, TimelineService } from '../../services/timeline'
import { WorktreeCoordinator } from '../worktrees/coordinator'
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
  readonly checkpoints?: SubmissionCheckpointsPort
  readonly hub: TimelineService
  readonly workspaces: WorkspacesService
  readonly worktrees?: WorktreesService
  readonly attachments: AttachmentsService
  readonly writeLease?: SubmissionWriteLeasePort
  readonly clock: Clock
  readonly logger: Logger
  readonly readOnly?: boolean
  readonly enqueueThreadRemoved?: (threadId: string) => void
  readonly emitThreadUpdated: (thread: Thread) => void
  readonly emitThreadRemoved: (threadId: string) => void
  readonly emitWorktreeChanged?: (p: {
    readonly threadId: string
    readonly state: import('@poietica/workspace/contract').WorktreeUiState
  }) => void
  readonly emitWorktreeCleanup?: (p: {
    readonly threadId: string
    readonly cleanup: import('@poietica/workspace/contract').WorktreeCleanup
  }) => void
  readonly emitTurnState: (state: TurnState) => void
  readonly emitTurnDropped: (p: { threadId: string; clientTurnId: string | null; text: string }) => void
  readonly emitQueue: (p: { threadId: string; queue: QueueView }) => void
  readonly emitControls: (p: { threadId: string; controls: Controls }) => void
  readonly emitContextUsage: (p: { threadId: string; usage: ContextUsage | null }) => void
  readonly emitCommandOutput: (p: { threadId: string; text: string; tone: CommandOutputTone }) => void
  readonly emitCommandsChanged: (p: { threadId: string }) => void
  readonly onRunStarted?: (p: { threadId: string; turnId: string; clientTurnId?: string }) => void
  readonly onRunCompleted?: (p: { threadId: string; turnId: string }) => void
  readonly emitSideTopic: (p: { threadId: string; topic: SideTopic }) => void
  readonly emitSideDelta: (p: SideDelta) => void
  readonly emitSideNotice: (p: { threadId: string; message: string }) => void
  readonly emitInteractionRequested: (p: { threadId: string; interaction: Interaction }) => void
  readonly emitInteractionResolved: (p: { threadId: string; interactionId: string }) => void
  readonly emitSubmissionChanged: (submission: import('../../contract/conversation').SubmissionView) => void
  readonly emitSubmissionRemoved: (p: { threadId: string; clientTurnId: string }) => void
  readonly emitTurnSettled: (p: {
    threadId: string
    clientTurnId: string | null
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
  readonly worktrees: WorktreeCoordinator | undefined

  constructor(d: ConversationCoreDeps) {
    const repo = d.repo

    this.threads = d.threads
    this.worktrees =
      d.worktrees === undefined
        ? undefined
        : new WorktreeCoordinator({
            repo,
            workspaces: d.workspaces,
            worktrees: d.worktrees,
            clock: d.clock,
            logger: d.logger,
            threadOf: (row) => this.threads.threadOf(row),
            emitThreadUpdated: d.emitThreadUpdated,
            emitWorktreeChanged: d.emitWorktreeChanged ?? (() => undefined),
            emitWorktreeCleanup: d.emitWorktreeCleanup ?? (() => undefined),
            onWorkspaceChanged: async (threadId) => {
              await this.pool.release(threadId)
            },
          })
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
        this.worktrees?.forgetThread(threadId)
        this.router.forget(threadId)
        this.submissions.forget(threadId)
        this.turns.forgetThread(threadId)
      },
      ...(d.enqueueThreadRemoved === undefined ? {} : { onThreadDeleted: d.enqueueThreadRemoved }),
      onThreadArchived: (row) => {
        this.worktrees?.onThreadArchived(row)
      },
      onThreadUnarchived: (row) => {
        void this.worktrees?.onThreadUnarchived(row)
      },
      onThreadDeletedRow: (row) => {
        this.worktrees?.onThreadDeleted(row)
      },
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
      ...(this.worktrees === undefined
        ? {}
        : { worktrees: { beforeDelivery: (threadId: string) => this.worktrees!.beforeDelivery(threadId) } }),
      attachments: d.attachments,
      ...(d.checkpoints === undefined ? {} : { checkpoints: d.checkpoints }),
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
        rebindSession: (threadId, sessionId, from, to) =>
          this.threads.rebindSession(threadId, sessionId, from, to),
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
      ...(d.onRunStarted === undefined ? {} : { onRunStarted: d.onRunStarted }),
      ...(d.onRunCompleted === undefined ? {} : { onRunCompleted: d.onRunCompleted }),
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
    await this.worktrees?.dispose()
  }

  onEvent(threadId: string, event: EngineSessionEvent): void {
    this.router.onEvent(threadId, event)
  }

  turnStateOf(threadId: string): TurnState {
    return this.router.turnStateOf(threadId)
  }

  hasThreadState(threadId: string): boolean {
    return this.router.has(threadId) || this.submissions.has(threadId)
  }
}
