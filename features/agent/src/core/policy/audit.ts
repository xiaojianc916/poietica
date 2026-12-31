import type { JournalService } from '@poietica/feature-conversation/services'
import type { Logger } from '@poietica/foundation'
import type { AgentEvent } from '@poietica/runtime/model'
import type { PolicyDecision } from '../../contract/policy/entities'

export interface PolicyAuditDeps {
  readonly journal: JournalService
  readonly logger: Logger
  readonly now: () => number
}

export interface PolicyDecisionInput {
  readonly sessionKey: string
  readonly toolName: string
  readonly decision: PolicyDecision
  readonly workspaceRoot?: string
  readonly toolCallId?: string
}

export interface PolicyAudit {
  decided(input: PolicyDecisionInput): void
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
  }
}
