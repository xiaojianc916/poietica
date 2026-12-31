import type { CoreModule } from '@poietica/core-kernel'
import { agentCoreModules } from '@poietica/feature-agent/core'
import attachments from '@poietica/feature-attachments/core'
import audit from '@poietica/feature-audit/core'
import automations from '@poietica/feature-automations/core'
import browser from '@poietica/feature-browser/core'
import checkpoints from '@poietica/feature-checkpoints/core'
import conversation from '@poietica/feature-conversation/core'
import extensions from '@poietica/feature-extensions/core'
import files from '@poietica/feature-files/core'
import intelligentUi from '@poietica/feature-intelligent-ui/core'
import journal from '@poietica/feature-journal/core'
import review from '@poietica/feature-review/core'
import runs from '@poietica/feature-runs/core'
import { systemCoreModules } from '@poietica/feature-system/core'
import threads from '@poietica/feature-threads/core'
import timeline from '@poietica/feature-timeline/core'
import usage from '@poietica/feature-usage/core'
import workspaces from '@poietica/feature-workspaces/core'

export const coreModules: readonly CoreModule[] = [
  ...systemCoreModules,
  ...agentCoreModules,
  attachments,
  audit,
  automations,
  browser,
  checkpoints,
  conversation,
  extensions,
  files,
  intelligentUi,
  journal,
  review,
  runs,
  threads,
  timeline,
  usage,
  workspaces,
]
