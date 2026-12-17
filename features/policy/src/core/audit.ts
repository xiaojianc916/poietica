import type { AgentEvent } from '@poietica/agent-model'
import type { JournalService } from '@poietica/feature-journal/core-api'
import type { Logger } from '@poietica/foundation'
import type { PolicyDecision, PolicyGrant } from '../contract/entities'

export interface PolicyAuditDeps {
  readonly journal: JournalService
  readonly logger: Logger
  readonly now: () => number
}

export const POLICY_AUDIT_THREAD = 'policy'

export interface PolicyDecisionInput {
  readonly sessionKey: string
  readonly toolName: string
  readonly decision: PolicyDecision
  readonly workspaceRoot?: string
  readonly toolCallId?: string
}

export interface PolicyAudit {
  decided(input: PolicyDecisionInput): void
  granted(grant: PolicyGrant): void
  revoked(input: { readonly grantId: string; readonly grant: PolicyGrant | null; readonly removed: boolean }): void
}

export function createPolicyAudit(d: PolicyAuditDeps): PolicyAudit {
  const write = (threadId: string, event: AgentEvent): void => {
    try {
      d.journal.append(threadId, 'main', [event])
    } catch (error) {
      d.logger.warn('policy audit not journaled', {
        event: 'policy.audit.failed',
        eventType: event.type,
        traceId: threadId,
        error,
      })
    }
  }
  const at = (): string => new Date(d.now()).toISOString()

  return {
    decided(input) {
      const { decision } = input
      write(input.sessionKey, {
        type: 'policy.decided',
        schema: 1,
        at: at(),
        durability: 'committed',
        toolName: input.toolName,
        category: decision.classification.category,
        action: decision.action,
        rule: decision.rule,
        reason: decision.reason,
        preset: decision.preset,
        risk: decision.classification.risk,
        ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
        ...(input.toolCallId === undefined ? {} : { toolCallId: input.toolCallId }),
      })
    },
    granted(grant) {
      write(grant.sessionKey, {
        type: 'policy.granted',
        schema: 1,
        at: at(),
        durability: 'committed',
        toolName: grant.toolName,
        grantId: grant.id,
        sessionKey: grant.sessionKey,
        expiresAt: grant.expiresAt,
      })
    },
    revoked(input) {
      write(input.grant?.sessionKey ?? POLICY_AUDIT_THREAD, {
        type: 'policy.revoked',
        schema: 1,
        at: at(),
        durability: 'committed',
        grantId: input.grantId,
        removed: input.removed,
        ...(input.grant === null ? {} : { toolName: input.grant.toolName, sessionKey: input.grant.sessionKey }),
      })
    },
  }
}
