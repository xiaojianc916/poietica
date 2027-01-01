import { randomUUID } from 'node:crypto'
import { defineCoreModule } from '@poietica/core-kernel'
import {
  CheckpointServiceToken,
  WORKSPACE_REMOVED_TOPIC,
  WorkspacesServiceToken,
  WorktreesServiceToken,
  WriteLeaseServiceToken,
  workspaceRemovedPayload,
} from '@poietica/domain-workspace/services'
import { conversationContract } from '../../contract/conversation'
import { AttachmentsServiceToken } from '../../services/attachments'
import {
  ConversationServiceToken,
  SUBMISSION_FAILED_TOPIC,
  submissionFailed,
  THREAD_REMOVED_TOPIC,
  TURN_SETTLED_TOPIC,
  turnCheckpointed,
  turnSettled,
  USAGE_SAMPLED_TOPIC,
  USER_MESSAGE_SUBMITTED_TOPIC,
  usageSampled,
  userMessageSubmitted,
} from '../../services/conversation'
import { JournalServiceToken } from '../../services/journal'
import {
  reconcileInterruptedRuns,
  SessionPoolFactoryToken,
  SubmissionServiceToken,
  TurnContextRegistryToken,
  TurnServiceToken,
} from '../../services/runs'
import { ThreadsRepositoryToken, ThreadsServiceToken } from '../../services/threads'
import { EventRouterFactoryToken, TimelineServiceToken } from '../../services/timeline'
import { createCheckpointScheduler } from './checkpoint-scheduler'
import { ConversationCore } from './conversation'
import { conversationService } from './conversation-service'
import { registerHandlers } from './handlers'
import { showImageSkill } from './image-skill'
import { registerImageTool } from './image-tool'
import { migrations } from './migrations'
import { SideTopicHub } from './side-topic-hub'
import { wireEventsNotice, wireResetNotice } from './wire'

export default defineCoreModule({
  id: 'conversation',
  contract: conversationContract,
  dependsOn: ['threads', 'runs', 'timeline', 'workspaces', 'attachments', 'journal', 'checkpoints'],
  migrations,
  events: [turnSettled, turnCheckpointed, submissionFailed, usageSampled, userMessageSubmitted],
  setup(ctx) {
    const hub = ctx.services.get(TimelineServiceToken)
    hub.configure({
      events: (p) => ctx.rpc.emit('timeline.events', wireEventsNotice(p)),
      reset: (p) => ctx.rpc.emit('timeline.reset', wireResetNotice(p)),
    })

    const sideHub = new SideTopicHub({
      clock: ctx.clock,
      emit: (p) => ctx.rpc.emit('side.delta', p),
    })
    ctx.disposables.add(sideHub)

    const attachments = ctx.services.get(AttachmentsServiceToken)
    const threadsRepository = ctx.services.get(ThreadsRepositoryToken)
    const threadsService = ctx.services.get(ThreadsServiceToken)
    const submissionsService = ctx.services.get(SubmissionServiceToken)
    const turnService = ctx.services.get(TurnServiceToken)
    const createEventRouter = ctx.services.get(EventRouterFactoryToken)
    const createSessionPool = ctx.services.get(SessionPoolFactoryToken)
    const turnContext = ctx.services.get(TurnContextRegistryToken)
    const checkpoints = ctx.services.get(CheckpointServiceToken)
    const workspaces = ctx.services.get(WorkspacesServiceToken)
    const worktrees = ctx.services.get(WorktreesServiceToken)
    const writeLease = ctx.services.get(WriteLeaseServiceToken)
    const journal = ctx.services.get(JournalServiceToken)
    const checkpointScheduler = createCheckpointScheduler({
      threads: threadsRepository,
      workspaces,
      checkpoints,
      journal,
      logger: ctx.logger,
      emitTurnChanges: (p) => ctx.events.emit(turnCheckpointed, p),
    })

    const core = new ConversationCore({
      db: ctx.db,
      repo: threadsRepository,
      threads: threadsService,
      submissionsService,
      turnService,
      createEventRouter,
      createSessionPool,
      runtime: { ...ctx.agentRuntime.sessions, models: ctx.agentRuntime.models, settings: ctx.agentRuntime.settings },
      journal: ctx.services.get(JournalServiceToken),
      checkpoints: { beginTurn: (p) => checkpointScheduler.beginTurn(p) },
      onRunStarted: checkpointScheduler.onRunStarted,
      onRunCompleted: checkpointScheduler.onRunCompleted,
      hub,
      workspaces,
      worktrees,
      writeLease,
      attachments,
      clock: ctx.clock,
      logger: ctx.logger,
      enqueueThreadRemoved: (threadId) => {
        ctx.outbox.enqueue({
          topic: THREAD_REMOVED_TOPIC,
          payload: { threadId },
          idempotencyKey: threadId,
        })
      },
      readOnly: ctx.runtime.dataMode.mode === 'readOnly',
      emitThreadUpdated: (thread) => ctx.rpc.emit('threads.updated', thread),
      emitWorktreeChanged: (p) => ctx.rpc.emit('threads.worktreeChanged', p),
      emitWorktreeCleanup: (p) => ctx.rpc.emit('threads.worktreeCleanupChanged', p),
      emitThreadRemoved: (threadId) => {
        checkpointScheduler.forgetThread(threadId)
        ctx.rpc.emit('threads.removed', { threadId })
      },
      emitTurnState: (state) => ctx.rpc.emit('turns.state', state),
      emitTurnDropped: (p) => ctx.rpc.emit('turns.dropped', p),
      emitQueue: (p) => ctx.rpc.emit('queue.changed', p),
      emitControls: (p) => ctx.rpc.emit('controls.changed', p),
      emitContextUsage: (p) => ctx.rpc.emit('controls.contextChanged', p),
      emitCommandOutput: (p) => ctx.rpc.emit('commands.output', p),
      emitCommandsChanged: (p) => ctx.rpc.emit('commands.changed', p),
      emitSideTopic: (p) => ctx.rpc.emit('side.topic', p),
      emitSideDelta: (p) => sideHub.push(p),
      emitSideNotice: (p) => ctx.rpc.emit('side.notice', p),
      emitInteractionRequested: (p) => ctx.rpc.emit('interactions.requested', p),
      emitInteractionResolved: (p) => ctx.rpc.emit('interactions.resolved', p),
      emitSubmissionChanged: (submission) =>
        ctx.rpc.emit('submissions.changed', { threadId: submission.threadId, submission }),
      emitSubmissionRemoved: (p) => ctx.rpc.emit('submissions.removed', p),
      emitTurnSettled: (p) => {
        checkpointScheduler.atTurnSettled(p.threadId)
        submissionsService.releaseWriteLease(p.threadId)
        ctx.outbox.enqueue({ topic: TURN_SETTLED_TOPIC, payload: p })
      },
      emitSubmissionFailed: (p) =>
        ctx.outbox.enqueue({
          topic: SUBMISSION_FAILED_TOPIC,
          payload: p,
          idempotencyKey: `${p.threadId}:${p.clientTurnId}`,
        }),
      emitUsageSampled: (p) => {
        const eventId = randomUUID()
        ctx.outbox.enqueue({ topic: USAGE_SAMPLED_TOPIC, payload: { ...p, eventId }, idempotencyKey: eventId })
      },
      emitUserMessage: (p) => {
        const eventId = randomUUID()
        ctx.outbox.enqueue({
          topic: USER_MESSAGE_SUBMITTED_TOPIC,
          payload: { ...p, eventId },
          idempotencyKey: eventId,
        })
      },
      turnContext,
    })

    registerHandlers(ctx, core, hub)
    registerImageTool({ tools: ctx.agentTools, attachments })
    ctx.builtinSkills.register(showImageSkill())
    ctx.services.provide(ConversationServiceToken, conversationService(core))

    const invalidateSessions = (): void => {
      void core.turns.invalidateSessions()
    }
    ctx.disposables.add(ctx.agentRuntime.settings.onDidChange(invalidateSessions))
    ctx.disposables.add(ctx.agentRuntime.models.onDidChange(invalidateSessions))

    const draftChanged = (): void => {
      ctx.rpc.emit('controls.draftChanged', {})
    }
    ctx.disposables.add(ctx.agentRuntime.models.onDidChange(draftChanged))
    ctx.disposables.add(ctx.agentRuntime.models.onDidChangeDefaults(draftChanged))

    ctx.outboxHandlers.register(WORKSPACE_REMOVED_TOPIC, async (payload) => {
      const e = workspaceRemovedPayload.parse(payload)
      await core.threads.removeWorkspaceThreads(e.workspaceId)
    })

    const maintenance = new AbortController()
    ctx.lifecycle.onReady(async () => {
      const threads = threadsRepository.list({ includeArchived: true })
      const interrupted = await reconcileInterruptedRuns({
        threadIds: threads.map((thread) => thread.id),
        journal,
        clock: ctx.clock,
        logger: ctx.logger,
      })
      if (interrupted > 0) ctx.logger.info('interrupted runs reconciled', { count: interrupted })
      for (const thread of threads) {
        const integrity = journal.integrity(thread.id, 'main')
        if (!integrity.ok) {
          ctx.logger.warn('journal integrity check failed', {
            threadId: thread.id,
            gaps: integrity.gaps.slice(0, 20),
            corruptSegments: integrity.corruptSegments,
          })
        }
      }
      await core.threads.reconcileSessionFiles()
      void core.threads
        .reclaimPending()
        .catch((err: unknown) => {
          ctx.logger.warn('session file reclaim failed', { event: 'session.file_reclaim.failed', error: err })
        })
        .then(() =>
          maintenance.signal.aborted ? null : ctx.agentRuntime.sessions.sessionFiles.collectGarbage(maintenance.signal),
        )
        .then((gc) => {
          if (gc !== null && (gc.deletedFiles > 0 || gc.errors.length > 0)) {
            ctx.logger.info('session media collected', {
              event: 'session.media_gc',
              deletedFiles: gc.deletedFiles,
              failedFiles: gc.errors.length,
              status: 'completed',
            })
          }
        })
        .catch((err: unknown) => {
          if (!maintenance.signal.aborted) {
            ctx.logger.warn('session media gc failed', { event: 'session.media_gc.failed', error: err })
          }
        })
    }, 'core')

    ctx.lifecycle.onShutdown(async () => {
      maintenance.abort()
      await core.dispose()
    })
  },
})
