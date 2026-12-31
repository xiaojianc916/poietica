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

export const HostSettingsFieldOption = z.object({
  value: z.string(),
  label: z.string(),
})

export const HostSettingsField = z.object({
  key: z.string(),
  label: z.string(),
  kind: z.enum(['text', 'number', 'switch', 'select']),
  required: z.boolean(),
  description: z.string().nullable(),
  options: z.array(HostSettingsFieldOption).readonly(),
})
export type HostSettingsField = z.infer<typeof HostSettingsField>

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
  hasSettings: z.boolean(),
  source: z.string(),
  error: z.string().nullable(),
})
export type HostPluginInfo = z.infer<typeof HostPluginInfo>
