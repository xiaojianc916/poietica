import { z } from 'zod'
import { transcriptPageSchema } from '../model'
import {
  Capabilities,
  Controls,
  DeliverAs,
  Interaction,
  InteractionAnswer,
  LoginProvider,
  MarketplaceEntry,
  McpCatalogEntry,
  McpServerInfo,
  McpStatus,
  ModelInfo,
  ModelRef,
  ModelRoleInfo,
  PluginInfo,
  PluginMarketplaceInfo,
  Posture,
  ProviderApi,
  ProviderInfo,
  QueueSnapshot,
  SettingDescriptor,
  SideTopic,
  SkillInfo,
  SlashCommand,
} from './values'

const arpVoidResult = z.object({})

const ApiKeyEntry = z.object({ provider: z.string(), key: z.string() })
const DefaultSelection = z.object({ model: ModelRef.nullable(), thinking: z.string().nullable() })
const MediaGcResult = z.object({
  deletedFiles: z.number().int(),
  freedBytes: z.number().int(),
  errors: z.array(z.string()),
})
const PageOptions = z.object({ throughTurnId: z.string().optional() })
const CommandCatalogOptions = z.object({ history: z.boolean().optional() })
const DraftControlInit = z.object({
  model: ModelRef.nullable().optional(),
  thinking: z.string().nullable().optional(),
  posture: Posture.optional(),
  hidden: z.array(z.string()).optional(),
})
const SubmitInput = z.object({
  text: z.string(),
  images: z.array(z.object({ path: z.string(), mime: z.string() })),
  files: z.array(z.object({ path: z.string(), name: z.string() })),
  skills: z.array(z.string()),
  deliverAs: DeliverAs,
  ref: z.string().optional(),
  context: z.array(z.object({ source: z.string(), text: z.string() })).optional(),
  origin: z.literal('automation').optional(),
})
const CustomProviderDef = z.object({
  id: z.string(),
  name: z.string(),
  api: ProviderApi,
  baseUrl: z.string(),
  sessionHeader: z.string().optional(),
  models: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      contextWindow: z.number().int().nullable(),
      reasoning: z.boolean(),
      vision: z.boolean(),
    }),
  ),
})
const SessionFileRef = z.object({ sessionId: z.string(), sessionFile: z.string() })
const ShareResult = z.object({ url: z.string(), truncated: z.boolean() })
const SkillReadResult = z.object({ markdown: z.string() })

export const arpSessionControlsResult = z.object({ controls: Controls })
export type ArpSessionControlsResult = z.infer<typeof arpSessionControlsResult>
export const arpSessionQueueResult = z.object({ queue: QueueSnapshot })
export type ArpSessionQueueResult = z.infer<typeof arpSessionQueueResult>
export const arpSessionInteractionsResult = z.object({ interactions: z.array(Interaction) })
export type ArpSessionInteractionsResult = z.infer<typeof arpSessionInteractionsResult>

export const arpSessionCallMethods = [
  'submit',
  'cancel',
  'withdraw',
  'moveQueued',
  'setQueueModes',
  'setModel',
  'setThinking',
  'setPosture',
  'setPlanMode',
  'setGoal',
  'pauseGoal',
  'resumeGoal',
  'rename',
  'commands',
  'runCommand',
  'respond',
  'page',
  'cancelSubagent',
  'steerSubagent',
  'cancelBackgroundTask',
  'askSide',
  'cancelSide',
  'sideTopics',
] as const
export type ArpSessionCallMethod = (typeof arpSessionCallMethods)[number]

export const arpSessionCallSchemas = {
  submit: { params: z.tuple([SubmitInput]), result: arpVoidResult },
  cancel: { params: z.tuple([]), result: arpVoidResult },
  withdraw: { params: z.tuple([z.string()]), result: arpSessionQueueResult },
  moveQueued: { params: z.tuple([z.string(), z.enum(['steer', 'followUp'])]), result: arpVoidResult },
  setQueueModes: {
    params: z.tuple([
      z.object({
        steer: z.enum(['all', 'one-at-a-time']).optional(),
        followUp: z.enum(['all', 'one-at-a-time']).optional(),
      }),
    ]),
    result: arpSessionQueueResult,
  },
  setModel: { params: z.tuple([ModelRef]), result: arpVoidResult },
  setThinking: { params: z.tuple([z.string()]), result: arpSessionControlsResult },
  setPosture: { params: z.tuple([Posture]), result: arpSessionControlsResult },
  setPlanMode: { params: z.tuple([z.boolean()]), result: arpVoidResult },
  setGoal: { params: z.tuple([z.string().nullable()]), result: arpVoidResult },
  pauseGoal: { params: z.tuple([]), result: arpVoidResult },
  resumeGoal: { params: z.tuple([]), result: arpVoidResult },
  rename: { params: z.tuple([z.string()]), result: arpVoidResult },
  commands: { params: z.tuple([]), result: z.array(SlashCommand) },
  runCommand: { params: z.tuple([z.string()]), result: arpVoidResult },
  respond: { params: z.tuple([z.string(), InteractionAnswer]), result: arpSessionInteractionsResult },
  page: {
    params: z.tuple([z.string(), z.string().nullable(), PageOptions.nullable().optional()]),
    result: transcriptPageSchema,
  },
  cancelSubagent: { params: z.tuple([z.string()]), result: z.boolean() },
  steerSubagent: { params: z.tuple([z.string(), z.string()]), result: arpVoidResult },
  cancelBackgroundTask: { params: z.tuple([z.string()]), result: z.boolean() },
  askSide: { params: z.tuple([z.string(), z.string().nullable()]), result: SideTopic },
  cancelSide: { params: z.tuple([z.string().nullable()]), result: z.boolean() },
  sideTopics: { params: z.tuple([]), result: z.array(SideTopic) },
} as const

export const arpEngineCallMethods = [
  'draftControls',
  'commandCatalog',
  'freezeTools',
  'sessionFiles.exists',
  'sessionFiles.readPage',
  'sessionFiles.sideTopics',
  'sessionFiles.fork',
  'sessionFiles.rename',
  'sessionFiles.delete',
  'sessionFiles.exportHtml',
  'sessionFiles.exportMarkdown',
  'sessionFiles.share',
  'sessionFiles.collectGarbage',
  'models.providers',
  'models.models',
  'models.setApiKey',
  'models.loadApiKeys',
  'models.clearApiKey',
  'models.storedApiKeys',
  'models.loginProviders',
  'models.logout',
  'models.setModelEnabled',
  'models.defaultModel',
  'models.defaultSelection',
  'models.setDefaultModel',
  'models.defaultThinking',
  'models.setDefaultThinking',
  'models.modelRoles',
  'models.setModelRole',
  'models.upsertCustomProvider',
  'models.removeCustomProvider',
  'settings.catalog',
  'settings.set',
  'settings.reset',
  'settings.injectSecret',
  'settings.capabilities',
  'settings.setCapability',
  'settings.getPythonInterpreter',
  'settings.setPythonInterpreter',
  'skills.list',
  'skills.setEnabled',
  'skills.installFromDirectory',
  'skills.installFromZip',
  'skills.forget',
  'skills.read',
  'mcp.list',
  'mcp.upsert',
  'mcp.remove',
  'mcp.status',
  'mcp.catalog',
  'plugins.list',
  'plugins.marketplace',
  'plugins.discover',
  'plugins.marketplaces',
  'plugins.addMarketplace',
  'plugins.refreshMarketplace',
  'plugins.install',
  'plugins.uninstall',
  'plugins.setEnabled',
] as const
export type ArpEngineCallMethod = (typeof arpEngineCallMethods)[number]

export const arpEngineCallSchemas = {
  draftControls: {
    params: z.tuple([DraftControlInit.nullable().optional()]),
    result: Controls,
  },
  commandCatalog: {
    params: z.tuple([z.string().nullable(), CommandCatalogOptions.nullable().optional()]),
    result: z.array(SlashCommand),
  },
  freezeTools: { params: z.tuple([]), result: arpVoidResult },
  'sessionFiles.exists': { params: z.tuple([z.string()]), result: z.boolean() },
  'sessionFiles.readPage': {
    params: z.tuple([z.string(), z.string(), z.string().nullable(), PageOptions.nullable().optional()]),
    result: transcriptPageSchema,
  },
  'sessionFiles.sideTopics': { params: z.tuple([z.string()]), result: z.array(SideTopic) },
  'sessionFiles.fork': {
    params: z.tuple([z.string(), z.number().int().nullable().optional(), z.string().nullable().optional()]),
    result: SessionFileRef,
  },
  'sessionFiles.rename': { params: z.tuple([z.string(), z.string()]), result: arpVoidResult },
  'sessionFiles.delete': { params: z.tuple([z.string()]), result: arpVoidResult },
  'sessionFiles.exportHtml': { params: z.tuple([z.string(), z.string()]), result: arpVoidResult },
  'sessionFiles.exportMarkdown': { params: z.tuple([z.string()]), result: z.string() },
  'sessionFiles.share': { params: z.tuple([z.string()]), result: ShareResult },
  'sessionFiles.collectGarbage': { params: z.tuple([]), result: MediaGcResult },
  'models.providers': { params: z.tuple([]), result: z.array(ProviderInfo) },
  'models.models': { params: z.tuple([]), result: z.array(ModelInfo) },
  'models.setApiKey': { params: z.tuple([z.string(), z.string()]), result: arpVoidResult },
  'models.loadApiKeys': { params: z.tuple([z.array(ApiKeyEntry)]), result: arpVoidResult },
  'models.clearApiKey': { params: z.tuple([z.string()]), result: arpVoidResult },
  'models.storedApiKeys': { params: z.tuple([]), result: z.array(ApiKeyEntry) },
  'models.loginProviders': { params: z.tuple([]), result: z.array(LoginProvider) },
  'models.logout': { params: z.tuple([z.string()]), result: arpVoidResult },
  'models.setModelEnabled': { params: z.tuple([ModelRef, z.boolean()]), result: arpVoidResult },
  'models.defaultModel': { params: z.tuple([]), result: ModelRef.nullable() },
  'models.defaultSelection': { params: z.tuple([]), result: DefaultSelection },
  'models.setDefaultModel': {
    params: z.tuple([ModelRef, z.string().nullable().optional()]),
    result: arpVoidResult,
  },
  'models.defaultThinking': { params: z.tuple([]), result: z.string().nullable() },
  'models.setDefaultThinking': { params: z.tuple([z.string().nullable()]), result: arpVoidResult },
  'models.modelRoles': { params: z.tuple([]), result: z.array(ModelRoleInfo) },
  'models.setModelRole': { params: z.tuple([z.string(), z.string().nullable()]), result: arpVoidResult },
  'models.upsertCustomProvider': { params: z.tuple([CustomProviderDef]), result: arpVoidResult },
  'models.removeCustomProvider': { params: z.tuple([z.string()]), result: arpVoidResult },
  'settings.catalog': { params: z.tuple([]), result: z.array(SettingDescriptor) },
  'settings.set': { params: z.tuple([z.string(), z.unknown()]), result: arpVoidResult },
  'settings.reset': { params: z.tuple([z.string()]), result: arpVoidResult },
  'settings.injectSecret': { params: z.tuple([z.string(), z.string().nullable()]), result: arpVoidResult },
  'settings.capabilities': { params: z.tuple([]), result: Capabilities },
  'settings.setCapability': {
    params: z.tuple([z.enum(['computerUse', 'browserControl']), z.boolean()]),
    result: arpVoidResult,
  },
  'settings.getPythonInterpreter': { params: z.tuple([]), result: z.string().nullable() },
  'settings.setPythonInterpreter': { params: z.tuple([z.string().nullable()]), result: arpVoidResult },
  'skills.list': { params: z.tuple([z.string().nullable()]), result: z.array(SkillInfo) },
  'skills.setEnabled': { params: z.tuple([z.string(), z.boolean()]), result: arpVoidResult },
  'skills.installFromDirectory': { params: z.tuple([z.string()]), result: SkillInfo },
  'skills.installFromZip': { params: z.tuple([z.string()]), result: SkillInfo },
  'skills.forget': { params: z.tuple([z.string()]), result: arpVoidResult },
  'skills.read': { params: z.tuple([z.string()]), result: SkillReadResult },
  'mcp.list': { params: z.tuple([]), result: z.array(McpServerInfo) },
  'mcp.upsert': { params: z.tuple([McpServerInfo]), result: arpVoidResult },
  'mcp.remove': { params: z.tuple([z.string()]), result: arpVoidResult },
  'mcp.status': { params: z.tuple([]), result: z.array(McpStatus) },
  'mcp.catalog': { params: z.tuple([z.string()]), result: z.array(McpCatalogEntry) },
  'plugins.list': { params: z.tuple([]), result: z.array(PluginInfo) },
  'plugins.marketplace': { params: z.tuple([z.string().nullable()]), result: z.array(MarketplaceEntry) },
  'plugins.discover': { params: z.tuple([z.boolean()]), result: z.array(MarketplaceEntry) },
  'plugins.marketplaces': { params: z.tuple([]), result: z.array(PluginMarketplaceInfo) },
  'plugins.addMarketplace': { params: z.tuple([z.string()]), result: PluginMarketplaceInfo },
  'plugins.refreshMarketplace': { params: z.tuple([z.string()]), result: PluginMarketplaceInfo },
  'plugins.install': { params: z.tuple([z.string()]), result: PluginInfo },
  'plugins.uninstall': { params: z.tuple([z.string()]), result: arpVoidResult },
  'plugins.setEnabled': { params: z.tuple([z.string(), z.boolean()]), result: arpVoidResult },
} as const

export const arpSessionCallParams = z.object({
  key: z.string().min(1),
  method: z.enum(arpSessionCallMethods),
  args: z.array(z.unknown()),
})
export type ArpSessionCallParams = z.infer<typeof arpSessionCallParams>

export const arpEngineCallParams = z.object({
  method: z.enum(arpEngineCallMethods),
  args: z.array(z.unknown()),
})
export type ArpEngineCallParams = z.infer<typeof arpEngineCallParams>
