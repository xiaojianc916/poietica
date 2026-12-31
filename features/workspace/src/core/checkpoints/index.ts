import { defineCoreModule } from '@poietica/core-kernel'
import { checkpointsContract } from '../../contract/checkpoints'
import { CheckpointServiceToken } from '../../services/checkpoints'
import { createCheckpointService } from './checkpoints'

export { createCheckpointService } from './checkpoints'

export default defineCoreModule({
  id: 'checkpoints',
  contract: checkpointsContract,
  setup(ctx) {
    const service = createCheckpointService({
      dir: ctx.layout.checkpointsDir,
      logger: ctx.logger,
      now: () => ctx.clock.now(),
    })
    ctx.services.provide(CheckpointServiceToken, service)
  },
})
