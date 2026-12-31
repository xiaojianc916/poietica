import type { CoreModule } from '@poietica/core-kernel'
import { agentCoreModules } from '@poietica/feature-agent/core'
import automations from '@poietica/feature-automations/core'
import browser from '@poietica/feature-browser/core'
import { conversationCoreModules } from '@poietica/feature-conversation/core'
import extensions from '@poietica/feature-extensions/core'
import { insightsCoreModules } from '@poietica/feature-insights/core'
import intelligentUi from '@poietica/feature-intelligent-ui/core'
import review from '@poietica/feature-review/core'
import { systemCoreModules } from '@poietica/feature-system/core'
import { workspaceCoreModules } from '@poietica/feature-workspace/core'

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
