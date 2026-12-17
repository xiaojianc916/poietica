import { defineCoreModule } from '@poietica/core-kernel'
import { JournalServiceToken } from '@poietica/feature-journal/core-api'
import { SettingsServiceToken } from '@poietica/feature-settings/core-api'
import { policyContract } from '../contract'
import { type PolicyCheckInput, PolicyServiceToken } from '../core-api'
import { createPolicyAudit } from './audit'
import { createPolicyGrantsRepository } from './grants'
import { migrations } from './migrations'
import { evaluateClassification, evaluatePolicy } from './policy'

const GRANT_TTL_MS = 24 * 60 * 60 * 1000

export default defineCoreModule({
  id: 'policy',
  contract: policyContract,
  dependsOn: ['settings', 'journal'],
  migrations,
  settings: ['policy.preset'],
  setup(ctx) {
    ctx.services.get(SettingsServiceToken).register({
      key: 'policy.preset',
      label: '工具策略',
      description: '产品工具执行前的默认裁决档位',
      type: 'select',
      scopes: ['global'],
      defaultValue: 'auto-edit',
      options: [
        { value: 'ask', label: '每次询问' },
        { value: 'auto-edit', label: '工作区自动' },
        { value: 'full-access', label: '完全访问' },
      ],
      restart: false,
    })
    const grants = createPolicyGrantsRepository(ctx.db)
    const audit = createPolicyAudit({
      journal: ctx.services.get(JournalServiceToken),
      logger: ctx.logger,
      now: () => ctx.clock.now(),
    })

    const check = (input: PolicyCheckInput) => {
      const raw =
        input.classification === undefined
          ? evaluatePolicy(input.preset, input.toolName, input.context)
          : evaluateClassification(input.preset, input.classification, input.context)
      const decision =
        raw.action === 'ask' && grants.isGranted(input.sessionKey, input.toolName, ctx.clock.now())
          ? { ...raw, action: 'allow' as const, rule: 'policy.session_grant', reason: '本会话已放行该工具' }
          : raw
      audit.decided({
        sessionKey: input.sessionKey,
        toolName: input.toolName,
        decision,
        ...(input.context?.workspaceRoot === undefined ? {} : { workspaceRoot: input.context.workspaceRoot }),
        ...(input.toolCallId === undefined ? {} : { toolCallId: input.toolCallId }),
      })
      ctx.logger.info('policy decision', {
        event: 'policy.decided',
        traceId: input.sessionKey,
        toolName: input.toolName,
        action: decision.action,
        rule: decision.rule,
        risk: decision.classification.risk,
        ...(input.toolCallId === undefined ? {} : { toolCallId: input.toolCallId }),
      })
      return decision
    }

    const service = {
      check,
      grant: (input: { sessionKey: string; toolName: string }) => {
        const grant = grants.grant({ ...input, now: ctx.clock.now(), ttlMs: GRANT_TTL_MS })
        audit.granted(grant)
        return grant
      },
      grants: () => grants.list(ctx.clock.now()),
      revoke: (id: string) => {
        const held = grants.find(id)
        const removed = grants.revoke(id)
        audit.revoked({ grantId: id, grant: held, removed })
        return removed
      },
      isGranted: (sessionKey: string, toolName: string) => grants.isGranted(sessionKey, toolName, ctx.clock.now()),
    }
    ctx.services.provide(PolicyServiceToken, service)

    ctx.rpc.handle('policy.check', ({ sessionKey, preset, toolName, context }) =>
      check({ sessionKey, preset, toolName, ...(context === undefined ? {} : { context }) }),
    )
    ctx.rpc.handle('policy.grants.list', () => ({ grants: [...service.grants()] }))
    ctx.rpc.handle('policy.grants.revoke', ({ grantId }) => ({ revoked: service.revoke(grantId) }))
  },
})
