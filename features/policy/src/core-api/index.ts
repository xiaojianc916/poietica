import { defineServiceToken } from '@poietica/foundation'
import type { PolicyContext, PolicyDecision, PolicyGrant, PolicyPreset, ToolClassification } from '../contract/entities'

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
  grant(input: { readonly sessionKey: string; readonly toolName: string }): PolicyGrant
  grants(): readonly PolicyGrant[]
  revoke(grantId: string): boolean
  isGranted(sessionKey: string, toolName: string): boolean
}

export const PolicyServiceToken = defineServiceToken<PolicyService>('policy', 'PolicyService')
