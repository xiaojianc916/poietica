import type { AgentEvent } from '@poietica/agent-model'
import {
  CHECKPOINT_STEP_LABEL,
  CHECKPOINT_TURN_END_LABEL,
  type CheckpointService,
} from '@poietica/feature-checkpoints/core-api'
import type { JournalService } from '@poietica/feature-journal/core-api'
import type { Logger } from '@poietica/foundation'

interface ThreadLookup {
  get(threadId: string): { readonly workspaceId: string } | null
}

interface WorkspaceLookup {
  get(workspaceId: string): { readonly path: string } | null
}

export interface CheckpointSchedulerDeps {
  readonly threads: ThreadLookup
  readonly workspaces: WorkspaceLookup
  readonly checkpoints: CheckpointService
  readonly journal: Pick<JournalService, 'append'>
  readonly logger: Logger
}

export interface CheckpointScheduler {
  atTurnEnd(threadId: string): void
  atStep(p: { readonly threadId: string; readonly stepId: string }): void
}

export function createCheckpointScheduler(d: CheckpointSchedulerDeps): CheckpointScheduler {
  const workspaceRootOf = (threadId: string): string | null => {
    const thread = d.threads.get(threadId)
    if (thread === null) return null
    return d.workspaces.get(thread.workspaceId)?.path ?? null
  }

  const journalCheckpoint = (
    threadId: string,
    checkpointId: string,
    workspaceRoot: string,
    label: string,
    reason: 'turn_end' | 'step',
    itemId?: string,
  ): void => {
    const event: AgentEvent = {
      schema: 1,
      at: new Date().toISOString(),
      durability: 'committed',
      type: 'checkpoint.created',
      checkpointId,
      workspaceRoot,
      label,
      reason,
      ...(itemId === undefined ? {} : { itemId }),
    }
    try {
      d.journal.append(threadId, 'main', [event])
    } catch (error) {
      d.logger.error('checkpoint event not journaled', {
        event: 'checkpoint.journal.failed',
        traceId: threadId,
        error,
      })
    }
  }

  return {
    atTurnEnd(threadId) {
      const workspaceRoot = workspaceRootOf(threadId)
      if (workspaceRoot === null) return
      void d.checkpoints
        .create({ workspaceRoot, threadId, label: CHECKPOINT_TURN_END_LABEL })
        .then((checkpoint) =>
          journalCheckpoint(threadId, checkpoint.id, workspaceRoot, CHECKPOINT_TURN_END_LABEL, 'turn_end'),
        )
        .catch((error: unknown) => {
          d.logger.warn('turn end checkpoint failed', {
            event: 'checkpoint.turn_end.failed',
            traceId: threadId,
            error,
          })
        })
    },
    atStep(p) {
      const workspaceRoot = workspaceRootOf(p.threadId)
      if (workspaceRoot === null) return
      void d.checkpoints
        .create({ workspaceRoot, threadId: p.threadId, stepId: p.stepId, label: CHECKPOINT_STEP_LABEL })
        .then((checkpoint) =>
          journalCheckpoint(p.threadId, checkpoint.id, workspaceRoot, CHECKPOINT_STEP_LABEL, 'step', p.stepId),
        )
        .catch((error: unknown) => {
          d.logger.warn('step checkpoint failed', {
            event: 'checkpoint.step.failed',
            traceId: p.threadId,
            stepId: p.stepId,
            error,
          })
        })
    },
  }
}
