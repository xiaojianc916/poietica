import { agentSettingsContract, modelsContract, policyContract } from '@poietica/agent/contract'
import { automationsContract } from '@poietica/automations/contract'
import { browserContract } from '@poietica/browser/contract'
import { attachmentsContract, conversationContract } from '@poietica/conversation/contract'
import { extensionsContract } from '@poietica/extensions/contract'
import { auditContract, usageContract } from '@poietica/insights/contract'
import { intelligentUiContract } from '@poietica/intelligent-ui/contract'
import { reviewContract } from '@poietica/review/contract'
import type { Contract } from '@poietica/rpc/contract'
import {
  platformContract,
  preferencesContract,
  pythonContract,
  secretsContract,
  settingsContract,
} from '@poietica/system/contract'
import { terminalContract } from '@poietica/terminal/contract'
import { checkpointsContract, filesContract, workspacesContract } from '@poietica/workspace/contract'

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
