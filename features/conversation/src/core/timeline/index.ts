import { type CoreModule, defineCoreModule } from '@poietica/core-kernel'
import { EventRouterFactoryToken, TimelineServiceToken } from '../../services/timeline'
import { EventRouter } from './event-router'
import { TimelineHub } from './timeline-hub'

export { EventRouter } from './event-router'
export {
  BATCH_WINDOW_MS,
  RING_CAPACITY,
  RING_MAX_CHARS,
  TimelineChannel,
  TOOL_UPDATE_INTERVAL_MS,
} from './timeline-channel'
export { TimelineHub } from './timeline-hub'

const timelineCoreModule: CoreModule = defineCoreModule({
  id: 'timeline',
  setup(ctx) {
    const hub = new TimelineHub({ clock: ctx.clock })
    ctx.services.provide(TimelineServiceToken, hub)
    ctx.services.provide(EventRouterFactoryToken, (deps) => new EventRouter(deps))
    ctx.lifecycle.onShutdown(() => hub.dispose())
  },
})

export default timelineCoreModule
