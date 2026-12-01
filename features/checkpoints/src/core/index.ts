import { defineCoreModule } from '@poietica/core-kernel'
import { checkpointsContract } from '../contract'
import { CheckpointServiceToken } from '../core-api'
import { createCheckpointService } from './checkpoints'

export default defineCoreModule({
  id: 'checkpoints',
  contract: checkpointsContract,
  setup(ctx) {
    const service = createCheckpointService({ dir: ctx.layout.checkpointsDir })
    ctx.services.provide(CheckpointServiceToken, service)
  },
})
