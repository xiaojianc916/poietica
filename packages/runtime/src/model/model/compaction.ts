import { z } from 'zod'

export const COMPACTION_MARKER = 'compaction'

export const compactionStateSchema = z.enum(['running', 'completed', 'cancelled', 'failed'])
export type CompactionState = z.infer<typeof compactionStateSchema>

export const compactionReasonSchema = z.enum(['manual', 'threshold', 'overflow', 'idle', 'incomplete'])
export type CompactionReason = z.infer<typeof compactionReasonSchema>

export const compactionActionSchema = z.enum(['context-full', 'remote', 'handoff', 'shake', 'snapcompact'])
export type CompactionAction = z.infer<typeof compactionActionSchema>

export const compactionMarkerPayloadSchema = z.object({
  state: compactionStateSchema.catch('running'),
  reason: compactionReasonSchema.optional().catch(undefined),
  action: compactionActionSchema.optional().catch(undefined),
  method: z.string().optional().catch(undefined),
  summary: z.string().optional().catch(undefined),
  shortSummary: z.string().optional().catch(undefined),
  tokensBefore: z.number().nonnegative().optional().catch(undefined),
  tokensAfter: z.number().nonnegative().optional().catch(undefined),
  error: z.string().optional().catch(undefined),
  warning: z.string().optional().catch(undefined),
  superseded: z.literal(true).optional().catch(undefined),
})

export type CompactionMarkerPayload = z.infer<typeof compactionMarkerPayloadSchema>

export function compactionMarkerPayload(value: unknown): CompactionMarkerPayload {
  const parsed = compactionMarkerPayloadSchema.safeParse(value)
  return parsed.success ? parsed.data : { state: 'running' }
}
