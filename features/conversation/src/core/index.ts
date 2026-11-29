import { randomUUID } from 'node:crypto'
import { defineCoreModule } from '@poietica/core-kernel'
import { AttachmentsServiceToken } from '@poietica/feature-attachments/core-api'
import { CheckpointServiceToken } from '@poietica/feature-checkpoints/core-api'
import { JournalServiceToken } from '@poietica/feature-journal/core-api'
import {
  reconcileInterruptedRuns,
  SessionPoolFactoryToken,
  SubmissionServiceToken,
  TurnContextRegistryToken,
  TurnServiceToken,
} from '@poietica/feature-runs/core-api'
import { ThreadsRepositoryToken, ThreadsServiceToken } from '@poietica/feature-threads/core-api'
import { EventRouterFactoryToken, TimelineServiceToken } from '@poietica/feature-timeline/core-api'
import {
  WORKSPACE_REMOVED_TOPIC,
  WorkspacesServiceToken,
  WriteLeaseServiceToken,
  workspaceRemovedPayload,
} from '@poietica/feature-workspaces/core-api'
import { conversationContract } from '../contract'
import {
  ConversationServiceToken,
  SUBMISSION_FAILED_TOPIC,
  submissionFailed,
  THREAD_REMOVED_TOPIC,
  TURN_FILE_CHANGED_TOPIC,
  TURN_SETTLED_TOPIC,
  turnFileChanged,
  turnSettled,
  USAGE_SAMPLED_TOPIC,
  USER_MESSAGE_SUBMITTED_TOPIC,
  usageSampled,
  userMessageSubmitted,
} from '../core-api'
import { createCheckpointScheduler } from './checkpoint-scheduler'
import { ConversationCore } from './conversation'
import { conversationService } from './conversation-service'
import { registerHandlers } from './handlers'
import { registerImageTool } from './image-tool'
import { migrations } from './migrations'
import { SideTopicHub } from './side-topic-hub'
import { wireEventsNotice, wireResetNotice } from './wire'

export default defineCoreModule({
  id: 'conversation',
  contract: conversationContract,
  dependsOn: ['threads', 'runs', 'timeline', 'workspaces', 'attachments', 'journal', 'checkpoints'],
  migrations,
  events: [turnSettled, turnFileChanged, submissionFailed, usageSampled, userMessageSubmitted],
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
    /* 别的功能（例如 intelligent-ui）往这里登记「下一句顺带告诉模型的事」；交接时由提交服务收一次 */
    const turnContext = ctx.services.get(TurnContextRegistryToken)
    const checkpoints = ctx.services.get(CheckpointServiceToken)
    const workspaces = ctx.services.get(WorkspacesServiceToken)
    const writeLease = ctx.services.get(WriteLeaseServiceToken)
    const journal = ctx.services.get(JournalServiceToken)
    const checkpointScheduler = createCheckpointScheduler({
      threads: threadsRepository,
      workspaces,
      checkpoints,
      journal,
      logger: ctx.logger,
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
      checkpoints,
      onStepCompleted: checkpointScheduler.atStep,
      hub,
      workspaces,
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
      emitThreadRemoved: (threadId) => ctx.rpc.emit('threads.removed', { threadId }),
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
      emitFileChanged: (p) => ctx.outbox.enqueue({ topic: TURN_FILE_CHANGED_TOPIC, payload: p }),
      emitInteractionRequested: (p) => ctx.rpc.emit('interactions.requested', p),
      emitInteractionResolved: (p) => ctx.rpc.emit('interactions.resolved', p),
      emitSubmissionChanged: (submission) =>
        ctx.rpc.emit('submissions.changed', { threadId: submission.threadId, submission }),
      emitSubmissionRemoved: (p) => ctx.rpc.emit('submissions.removed', p),
      emitTurnSettled: (p) => {
        checkpointScheduler.atTurnEnd(p.threadId)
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

    registerHandlers(ctx, core, hub, sideHub)
    // R-13：agent 往对话里展示图片的正式入口。工具集在全部 setup 之后冻结，只能在这里注册
    registerImageTool({ tools: ctx.agentTools, attachments })
    ctx.services.provide(ConversationServiceToken, conversationService(core))

    // 引擎配置变化：会话池换代 —— 空闲的立刻释放；变更时正在跑的会话这一轮结束后释放（R-03）
    const invalidateSessions = (): void => {
      void core.turns.invalidateSessions()
    }
    ctx.disposables.add(ctx.agentRuntime.settings.onDidChange(invalidateSessions))
    ctx.disposables.add(ctx.agentRuntime.models.onDidChange(invalidateSessions))

    /*
     * 模型列表变了 → 通知入口页重读**草稿**表。草稿选择是入口页本地的，Core 不知道用户选了
     * 什么，所以这条通知不带参数。少了它，用户在设置里配好 key 回到首页，那排选择器还是空的，
     * 要切一次页面才刷新。
     */
    const draftChanged = (): void => {
      ctx.rpc.emit('controls.draftChanged', {})
    }
    ctx.disposables.add(ctx.agentRuntime.models.onDidChange(draftChanged))
    /*
     * 只是「新对话默认模型 / 档位」变了（入口页写穿意图、模型页设为默认）：草稿表要重读，但**不**换代
     * 会话池 —— 活着的会话早定好了自己的模型与档位。两件事共用一次通知时，入口页每切一次模型就会把
     * 空闲会话全部释放，下一次进对话要重开会话。
     */
    ctx.disposables.add(ctx.agentRuntime.models.onDidChangeDefaults(draftChanged))

    // 工作区被移除：其中所有线程被删除（运行中的先取消）。走 outbox，崩溃后仍会重试。
    ctx.outboxHandlers.register(WORKSPACE_REMOVED_TOPIC, async (payload) => {
      const e = workspaceRemovedPayload.parse(payload)
      await core.threads.removeWorkspaceThreads(e.workspaceId)
    })

    /*
     * 启动对账（会话池还没开过任何会话，UI 的请求要等 core.ready）：
     * 1. 行上绑着、文件却不在的 —— 解绑，回到「还没有会话」（会话打开时绑了路径、omp 却没落过盘的那种，见 reconcileSessionFiles）；
     * 2. 回收队列里上次没删掉的会话文件 —— 再删一遍，不阻塞启动；
     * 3. 删完之后回收会话媒体：没有任何会话文件再引用的图片（删掉的对话里的截图、粘贴图）。图片按内容寻址、
     *    可能被多条会话共用，所以删对话时不能顺手删，只能等全部会话文件都在场时标记一遍（omp gc 的 blobs 段，子进程里跑）。
     */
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
    })

    // 会话池与 hub 的释放都是异步/有序的：模块的 onShutdown 里逐个做
    ctx.lifecycle.onShutdown(async () => {
      maintenance.abort()
      await core.dispose()
    })
  },
})
