import { agentCoreModules } from '@poietica/agent/core'
import automations from '@poietica/automations/core'
import browser from '@poietica/browser/core'
import { conversationCoreModules } from '@poietica/conversation/core'
import type { CoreModule } from '@poietica/core-kernel'
import extensions from '@poietica/extensions/core'
import { insightsCoreModules } from '@poietica/insights/core'
import intelligentUi from '@poietica/intelligent-ui/core'
import review from '@poietica/review/core'
import { systemCoreModules } from '@poietica/system/core'
import { workspaceCoreModules } from '@poietica/workspace/core'

export const coreModules: readonly CoreModule[] = [
  ...systemCoreModules,
  ...workspaceCoreModules,
  ...agentCoreModules,
  ...conversationCoreModules,
  ...insightsCoreModules,
  automations,
  browser,
  extensions,
  intelligentUi,
  review,
]
