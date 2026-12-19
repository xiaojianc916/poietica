import { type CoreModule, defineCoreModule } from '@poietica/core-kernel'
import {
  SessionPoolFactoryToken,
  SubmissionServiceToken,
  SubmissionsRepositoryToken,
  TurnContextRegistryToken,
  TurnServiceToken,
} from '../core-api'
import { createSubmissionsRepository } from './repository'
import { SessionPool } from './session-pool'
import { SubmissionService } from './submission-service'
import { TurnContextHub } from './turn-context'
import { TurnService } from './turn-service'

export { createSubmissionsRepository } from './repository'

const runsCoreModule: CoreModule = defineCoreModule({
  id: 'runs',
  tablePrefix: 'conversation',
  setup(ctx) {
    const repo = createSubmissionsRepository(ctx.db)
    ctx.services.provide(SubmissionsRepositoryToken, repo)
    ctx.services.provide(SubmissionServiceToken, new SubmissionService({ repo, clock: ctx.clock, logger: ctx.logger }))
    ctx.services.provide(SessionPoolFactoryToken, (deps) => new SessionPool(deps))
    ctx.services.provide(TurnContextRegistryToken, new TurnContextHub(ctx.logger))
    ctx.services.provide(TurnServiceToken, new TurnService({ clock: ctx.clock, logger: ctx.logger }))
  },
})

export default runsCoreModule

export { eventsFromPage, pagesToPage } from './journal-rebuild'
export { IDLE_TTL_MS, MAX_IDLE_SESSIONS, SessionPool, SWEEP_INTERVAL_MS } from './session-pool'
export { LEASE_WAIT_POLL_MS, LEASE_WAIT_TIMEOUT_MS, SubmissionService } from './submission-service'
export { TURN_CONTEXT_MAX, TurnContextHub } from './turn-context'
export { pageFromJournal, TurnService } from './turn-service'
