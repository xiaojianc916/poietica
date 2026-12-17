import { defineCoreModule } from '@poietica/core-kernel'
import { CheckpointServiceToken } from '../core-api'

export const checkpointsTestModule = defineCoreModule({
  id: 'checkpoints',
  setup(ctx) {
    ctx.services.provide(CheckpointServiceToken, {
      create: async (input) => ({
        id: 'test',
        workspaceRoot: input.workspaceRoot,
        createdAt: new Date().toISOString(),
        ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
        ...(input.runId === undefined ? {} : { runId: input.runId }),
        ...(input.stepId === undefined ? {} : { stepId: input.stepId }),
        ...(input.label === undefined ? {} : { label: input.label }),
      }),
      list: async () => [],
      diffPaths: async () => [],
      diffNumstat: async () => [],
      changedPaths: async () => [],
      readFile: async () => null,
      restore: async (input) => ({ restored: input.paths }),
    })
  },
})
