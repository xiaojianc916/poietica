import type { CoreModule } from '@poietica/core-kernel'
import attachmentsModule from './attachments'
import conversationModule from './conversation'
import journalModule from './journal'
import runsModule from './runs'
import threadsModule from './threads'
import timelineModule from './timeline'

export { attachmentsModule, conversationModule, journalModule, runsModule, threadsModule, timelineModule }

export const conversationCoreModules: readonly CoreModule[] = [
  attachmentsModule,
  threadsModule,
  runsModule,
  timelineModule,
  journalModule,
  conversationModule,
]
