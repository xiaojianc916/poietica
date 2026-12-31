import { defineCoreModule } from '@poietica/core-kernel'
import { CheckpointServiceToken } from '../services/checkpoints'

export { createCheckpointService } from '../core/checkpoints'

export const checkpointsTestModule = defineCoreModule({
  id: 'checkpoints',
  setup(ctx) {
    ctx.services.provide(CheckpointServiceToken, {
      create: async (input) => ({
        id: 'test',
        workspaceRoot: input.workspaceRoot,
        tree: '0000000000000000000000000000000000000000',
        createdAt: new Date().toISOString(),
        reason: input.reason,
        ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
        ...(input.turn === undefined ? {} : { turn: input.turn }),
        ...(input.label === undefined ? {} : { label: input.label }),
      }),
      list: async () => [],
      turnSpans: async () => [],
      diffPaths: async () => [],
      diffNumstat: async () => [],
      changedPaths: async () => [],
      readFile: async () => null,
      restore: async (input) => ({ restored: input.paths }),
    })
  },
})
