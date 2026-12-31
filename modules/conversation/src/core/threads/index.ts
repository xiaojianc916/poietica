import { type CoreModule, defineCoreModule } from '@poietica/core-kernel'
import { ThreadsRepositoryToken, ThreadsServiceToken } from '../../services/threads'
import { createReclaimRepository } from './reclaim-repository'
import { createThreadsRepository } from './repository'
import { ThreadService } from './thread-service'

export { createReclaimRepository } from './reclaim-repository'
export { createThreadsRepository } from './repository'
export { ThreadService } from './thread-service'

const threadsCoreModule: CoreModule = defineCoreModule({
  id: 'threads',
  tablePrefix: 'conversation',
  setup(ctx) {
    const repo = createThreadsRepository(ctx.db)
    ctx.services.provide(ThreadsRepositoryToken, repo)
    ctx.services.provide(
      ThreadsServiceToken,
      new ThreadService({
        repo,
        reclaim: createReclaimRepository(ctx.db),
        transaction: (fn) => ctx.db.transaction(fn),
        clock: ctx.clock,
        logger: ctx.logger,
      }),
    )
  },
})

export default threadsCoreModule
