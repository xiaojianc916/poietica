import { agentSettingsContract, modelsContract, policyContract } from '@poietica/domain-agent/contract'
import { automationsContract } from '@poietica/domain-automations/contract'
import { browserContract } from '@poietica/domain-browser/contract'
import { attachmentsContract, conversationContract } from '@poietica/domain-conversation/contract'
import { extensionsContract } from '@poietica/domain-extensions/contract'
import { auditContract, usageContract } from '@poietica/domain-insights/contract'
import { intelligentUiContract } from '@poietica/domain-intelligent-ui/contract'
import { reviewContract } from '@poietica/domain-review/contract'
import {
  platformContract,
  preferencesContract,
  pythonContract,
  secretsContract,
  settingsContract,
} from '@poietica/domain-system/contract'
import { terminalContract } from '@poietica/domain-terminal/contract'
import { checkpointsContract, filesContract, workspacesContract } from '@poietica/domain-workspace/contract'
import type { Contract } from '@poietica/rpc/contract'

export const featureContracts: readonly Contract[] = [
  agentSettingsContract,
  attachmentsContract,
  auditContract,
  automationsContract,
  browserContract,
  checkpointsContract,
  conversationContract,
  extensionsContract,
  filesContract,
  intelligentUiContract,
  modelsContract,
  platformContract,
  policyContract,
  preferencesContract,
  pythonContract,
  reviewContract,
  secretsContract,
  settingsContract,
  terminalContract,
  usageContract,
  workspacesContract,
] as const satisfies readonly Contract[]
