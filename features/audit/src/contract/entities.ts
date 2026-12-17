import { z } from 'zod'

export const AuditKind = z.enum(['policy', 'approval', 'checkpoint', 'run'])
export type AuditKind = z.infer<typeof AuditKind>

export const AuditRisk = z.enum(['none', 'low', 'medium', 'high'])
export type AuditRisk = z.infer<typeof AuditRisk>

export const AuditFilter = z.object({
  threadId: z.string().min(1).optional(),
  kinds: z.array(AuditKind).optional(),
  tool: z.string().min(1).optional(),
  risk: AuditRisk.optional(),
  workspaceRoot: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(5_000).optional(),
})
export type AuditFilter = z.infer<typeof AuditFilter>

export const AuditEntry = z.object({
  seq: z.number().int().nonnegative(),
  type: z.string().min(1),
  at: z.string(),
  threadId: z.string().optional(),
  event: z.unknown(),
})
export type AuditEntry = z.infer<typeof AuditEntry>
