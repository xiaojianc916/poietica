import type { CoreModule } from '@poietica/core-kernel'
import { agentCoreModules } from '@poietica/domain-agent/core'
import automations from '@poietica/domain-automations/core'
import browser from '@poietica/domain-browser/core'
import { conversationCoreModules } from '@poietica/domain-conversation/core'
import extensions from '@poietica/domain-extensions/core'
import { insightsCoreModules } from '@poietica/domain-insights/core'
import intelligentUi from '@poietica/domain-intelligent-ui/core'
import review from '@poietica/domain-review/core'
import { systemCoreModules } from '@poietica/domain-system/core'
import { workspaceCoreModules } from '@poietica/domain-workspace/core'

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
