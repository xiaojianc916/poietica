import type { AgentEvent } from '@poietica/agent-model'
import { defineCoreModule } from '@poietica/core-kernel'
import { type JournalQueryOptions, JournalServiceToken } from '@poietica/feature-journal/core-api'
import { type AuditEntry, type AuditFilter, type AuditKind, auditContract } from '../contract'

const TYPES: Readonly<Record<AuditKind, readonly AgentEvent['type'][]>> = {
  policy: ['policy.decided', 'policy.granted', 'policy.revoked'],
  approval: ['interaction.requested', 'interaction.resolved'],
  checkpoint: ['checkpoint.created'],
  run: ['run.started', 'run.completed'],
}

const ALL_KINDS = Object.keys(TYPES) as AuditKind[]

interface AuditFields {
  readonly toolName?: string
  readonly risk?: string
  readonly workspaceRoot?: string
}

const FIELD_KINDS: Readonly<Record<keyof AuditFields, readonly AuditKind[]>> = {
  toolName: ['policy'],
  risk: ['policy'],
  workspaceRoot: ['policy', 'checkpoint'],
}

function fieldsOf(filter: AuditFilter): AuditFields {
  return {
    ...(filter.tool === undefined ? {} : { toolName: filter.tool }),
    ...(filter.risk === undefined ? {} : { risk: filter.risk }),
    ...(filter.workspaceRoot === undefined ? {} : { workspaceRoot: filter.workspaceRoot }),
  }
}

function effectiveKinds(filter: AuditFilter): AuditKind[] {
  const selected = filter.kinds ?? ALL_KINDS
  const constrained = Object.keys(fieldsOf(filter)) as (keyof AuditFields)[]
  if (constrained.length === 0) return [...selected]
  const allowed = new Set<AuditKind>(ALL_KINDS)
  for (const name of constrained) {
    const scoped = new Set<AuditKind>(FIELD_KINDS[name])
    for (const kind of [...allowed]) if (!scoped.has(kind)) allowed.delete(kind)
  }
  return selected.filter((kind) => allowed.has(kind))
}

function fieldsFor(kind: AuditKind, fields: AuditFields): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue
    if (!FIELD_KINDS[name as keyof AuditFields].includes(kind)) continue
    out[name] = value
  }
  return out
}

export default defineCoreModule({
  id: 'audit',
  contract: auditContract,
  dependsOn: ['journal'],
  setup(ctx) {
    const journal = ctx.services.get(JournalServiceToken)

    const query = (filter: AuditFilter): AuditEntry[] => {
      const kinds = effectiveKinds(filter)
      if (kinds.length === 0) return []
      const fields = fieldsOf(filter)
      const limit = filter.limit ?? 500
      const entries: AuditEntry[] = []
      for (const kind of kinds) {
        const options: JournalQueryOptions = {
          ...(filter.threadId === undefined ? {} : { threadId: filter.threadId }),
          fields: fieldsFor(kind, fields),
          limit,
        }
        for (const row of journal.query(TYPES[kind], options)) {
          entries.push({
            seq: row.event.seq ?? 0,
            type: row.event.type,
            at: row.event.at,
            threadId: row.threadId,
            event: row.event,
          })
        }
      }
      entries.sort((left, right) => (left.at === right.at ? 0 : left.at < right.at ? -1 : 1))
      return entries.length > limit ? entries.slice(0, limit) : entries
    }

    ctx.rpc.handle('audit.query', (filter) => ({ entries: query(filter) }))
    ctx.rpc.handle('audit.export', (filter) => {
      const entries = query(filter)
      return {
        count: entries.length,
        json: JSON.stringify(
          {
            ...(filter.threadId === undefined ? {} : { threadId: filter.threadId }),
            exportedAt: new Date(ctx.clock.now()).toISOString(),
            entries,
          },
          null,
          2,
        ),
      }
    })
  },
})
