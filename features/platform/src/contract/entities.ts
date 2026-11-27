import { z } from 'zod'

export const LogLevel = z.enum(['debug', 'info', 'warn', 'error'])

export const AppInfo = z.object({
  version: z.string(),
  isPackaged: z.boolean(),
  dataRoot: z.string(),
  platform: z.literal('win32'),
})

export const FileFilter = z.object({
  name: z.string(),
  extensions: z.array(z.string().regex(/^[a-z0-9*]+$/i)),
})

export const UiLogEntry = z.object({
  ts: z.number().int(),
  level: LogLevel,
  scope: z.string().max(64),
  message: z.string().max(2_000),
  data: z.record(z.string(), z.unknown()).optional(),
})

/** 存储页的格子。增删一格是契约形状变化：要同时提升 PROTOCOL_VERSION 并重出快照。 */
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
  'kernel-state',
])

export const StorageEntry = z.object({
  id: StorageEntryId,
  label: z.string(),
  bytes: z.number().int().nonnegative(),
  cleanable: z.enum(['none', 'safe', 'confirm']),
})

export const CoreDiagnostics = z.object({
  coreVersion: z.string(),
  engineVersion: z.string(),
  dataRoot: z.string(),
  ompRoot: z.string(),
  dirs: z.record(z.string(), z.string()),
  scrubbedEnvKeys: z.array(z.string()),
  /** 数据库的打开方式（ADR-004）：readOnly 时所有写入都会失败，界面要明确告诉用户 */
  dataMode: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('readWrite') }),
    z.object({ mode: z.literal('readOnly'), reason: z.enum(['data_too_new', 'migration_failed']) }),
  ]),
})

export type AppInfo = z.infer<typeof AppInfo>
export type CoreDiagnostics = z.infer<typeof CoreDiagnostics>
export type FileFilter = z.infer<typeof FileFilter>
/** 一次测量：`measuredAt` 为 null 表示从没量过（首次启动、缓存还没写下来）。 */
export const StorageUsage = z.object({
  entries: z.array(StorageEntry),
  measuredAt: z.number().int().nonnegative().nullable().optional(),
})

export type StorageEntry = z.infer<typeof StorageEntry>
export type StorageUsage = z.infer<typeof StorageUsage>
export type StorageEntryId = z.infer<typeof StorageEntryId>
export type UiLogEntry = z.infer<typeof UiLogEntry>
