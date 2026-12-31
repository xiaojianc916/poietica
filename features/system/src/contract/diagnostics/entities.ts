import { z } from 'zod'

export const StorageEntryId = z.enum([
  'conversations',
  'database',
  'attachments',
  'checkpoints',
  'omp-other',
  'tools',
  'logs',
  'kernel-cache',
  'browser-data',
])

export const StorageEntry = z.object({
  id: StorageEntryId,
  label: z.string(),
  bytes: z.number().int().nonnegative(),
})

export const CoreDiagnostics = z.object({
  coreVersion: z.string(),
  engineVersion: z.string(),
  dataRoot: z.string(),
  ompRoot: z.string(),
  dirs: z.record(z.string(), z.string()),
  dataMode: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('readWrite') }),
    z.object({ mode: z.literal('readOnly'), reason: z.enum(['data_too_new', 'migration_failed']) }),
  ]),
  containment: z.object({
    level: z.enum(['job', 'off']),
    reason: z.string().nullable(),
  }),
})

export type CoreDiagnostics = z.infer<typeof CoreDiagnostics>
export const StorageUsage = z.object({
  entries: z.array(StorageEntry),
  measuredAt: z.number().int().nonnegative().nullable().optional(),
})

export type StorageEntry = z.infer<typeof StorageEntry>
export type StorageUsage = z.infer<typeof StorageUsage>
export type StorageEntryId = z.infer<typeof StorageEntryId>
