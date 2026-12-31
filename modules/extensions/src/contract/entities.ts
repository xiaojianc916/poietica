import type {
  MarketplaceEntry as MarketplaceEntrySchema,
  McpCatalogEntry as McpCatalogEntrySchema,
  McpServerInfo as McpServerInfoSchema,
  McpStatus as McpStatusSchema,
  PluginInfo as PluginInfoSchema,
  SkillInfo as SkillInfoSchema,
} from '@poietica/runtime/contract'
import { z } from 'zod'

export type SkillInfo = z.infer<typeof SkillInfoSchema>
export type McpServerInfo = z.infer<typeof McpServerInfoSchema>
export type McpStatus = z.infer<typeof McpStatusSchema>
export type McpCatalogEntry = z.infer<typeof McpCatalogEntrySchema>
export type PluginInfo = z.infer<typeof PluginInfoSchema>
export type MarketplaceEntry = z.infer<typeof MarketplaceEntrySchema>

export const SkillInstallSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('directory'), path: z.string().min(1) }),
  z.object({ kind: z.literal('zip'), path: z.string().min(1) }),
])
export type SkillInstallSource = z.infer<typeof SkillInstallSource>

export const HostPluginStatus = z.enum([
  'installed',
  'disabled',
  'starting',
  'active',
  'reloading',
  'degraded',
  'failed',
])
export type HostPluginStatus = z.infer<typeof HostPluginStatus>

export const HostPluginInfo = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  apiVersion: z.number().int(),
  description: z.string(),
  publisher: z.string(),
  enabled: z.boolean(),
  status: HostPluginStatus,
  tools: z.array(z.string()),
  commands: z.array(z.string()),
  events: z.array(z.string()),
  source: z.string(),
  error: z.string().nullable(),
})
export type HostPluginInfo = z.infer<typeof HostPluginInfo>
