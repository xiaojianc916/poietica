import { defineServiceToken } from '@poietica/core-kernel/services'
import type { PolicyContext, PolicyDecision, PolicyPreset, ToolClassification } from '../contract/policy/entities'

export interface PolicyCheckInput {
  readonly sessionKey: string
  readonly preset: PolicyPreset
  readonly toolName: string
  readonly context?: PolicyContext
  readonly classification?: ToolClassification
  readonly toolCallId?: string
}

export interface PolicyService {
  check(input: PolicyCheckInput): PolicyDecision
}

export const PolicyServiceToken = defineServiceToken<PolicyService>('policy', 'PolicyService')
