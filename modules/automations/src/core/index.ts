import {
  ConversationServiceToken,
  SUBMISSION_FAILED_TOPIC,
  submissionFailedPayload,
  THREAD_REMOVED_TOPIC,
  TURN_SETTLED_TOPIC,
  threadRemovedPayload,
  turnSettledPayload,
} from '@poietica/conversation/services'
import { defineCoreModule } from '@poietica/core-kernel'
import { localTimeZone } from '@poietica/foundation'
import { WORKSPACE_REMOVED_TOPIC, WorkspacesServiceToken, workspaceRemovedPayload } from '@poietica/workspace/services'
import { automationsContract } from '../contract'
import { registerAgentTools } from './agent-tools'
import { registerHandlers } from './handlers'
import { migrations } from './migrations'
import { createAutomationsRepository } from './repository'
import { createRunner } from './runner'
import { createScheduler } from './scheduler'
import { createAutomationsService } from './service'

export default defineCoreModule({
  id: 'automations',
  contract: automationsContract,
  dependsOn: ['conversation', 'workspaces'],
  migrations,
  setup(ctx) {
    const repo = createAutomationsRepository(ctx.db)
    const conversation = ctx.services.get(ConversationServiceToken)
    const workspaces = ctx.services.get(WorkspacesServiceToken)

    const runner = createRunner({
      repo,
      conversation,
      workspaces,
      clock: ctx.clock,
      logger: ctx.logger,
      emitRunUpdated: (run) => ctx.rpc.emit('automations.runUpdated', run),
      emitAttention: (attention) => ctx.rpc.emit('automations.attention', attention),
      emitChanged: () => ctx.rpc.emit('automations.changed', {}),
    })
    const scheduler = createScheduler({ repo, runner, clock: ctx.clock, logger: ctx.logger })
    const service = createAutomationsService({
      repo,
      runner,
      conversation,
      workspaces,
      clock: ctx.clock,
      logger: ctx.logger,
      onScheduleChanged: () => scheduler.refresh(),
    })

    registerHandlers(ctx, service)
    registerAgentTools({
      tools: ctx.agentTools,
      service,
      conversation,
      workspaces,
      agentRuntime: ctx.agentRuntime.sessions,
      clock: ctx.clock,
      localTimeZone,
    })

    ctx.outboxHandlers.register(TURN_SETTLED_TOPIC, (payload) => {
      return runner.onTurnSettled(turnSettledPayload.parse(payload))
    })

    ctx.outboxHandlers.register(SUBMISSION_FAILED_TOPIC, (payload) => {
      runner.onSubmissionFailed(submissionFailedPayload.parse(payload))
    })
    ctx.outboxHandlers.register(THREAD_REMOVED_TOPIC, (payload) => {
      const e = threadRemovedPayload.parse(payload)
      runner.onThreadRemoved(e)
      if (repo.clearThread(e.threadId, ctx.clock.now()) > 0) ctx.rpc.emit('automations.changed', {})
    })

    ctx.outboxHandlers.register(WORKSPACE_REMOVED_TOPIC, (payload) => {
      const e = workspaceRemovedPayload.parse(payload)
      repo.removeByWorkspace(e.workspaceId)
      ctx.rpc.emit('automations.changed', {})
    })

    ctx.lifecycle.onReady(() => {
      if (ctx.runtime.dataMode.mode === 'readOnly') {
        ctx.logger.error('automations paused: database is read-only', {
          event: 'automations.paused.read_only',
          reason: ctx.runtime.dataMode.reason,
        })
        return
      }
      scheduler.repairOnStartup()
      ctx.disposables.add(scheduler.start())
      ctx.rpc.emit('automations.changed', {})
    })

    ctx.lifecycle.onShutdown(() => {
      runner.dispose()
    })
  },
})
