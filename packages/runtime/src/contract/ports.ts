import type { Event } from '@poietica/foundation'
import type { z } from 'zod'
import type { TranscriptPage } from '../model'
import type { PageOptions } from './session'
import type {
  Capabilities,
  LoginIdentity,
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
  ProviderApi,
  ProviderInfo,
  SettingDescriptor,
  SideTopic,
  SkillInfo,
} from './values'

export interface SessionFilesPort {
  exists(sessionFile: string): Promise<boolean>
  readPage(
    sessionFile: string,
    agentId: string,
    beforeTurnId: string | null,
    options?: PageOptions,
  ): Promise<TranscriptPage>
  sideTopics(sessionFile: string): Promise<readonly SideTopic[]>
  fork(sessionFile: string, keepTurns?: number, title?: string): Promise<{ sessionId: string; sessionFile: string }>
  rename(sessionFile: string, title: string): Promise<void>
  delete(sessionFile: string): Promise<void>
  exportHtml(sessionFile: string, outFile: string): Promise<void>
  exportMarkdown(sessionFile: string): Promise<string>
  share(sessionFile: string): Promise<{ url: string; truncated: boolean }>
  collectGarbage(signal?: AbortSignal): Promise<MediaGcResult>
}
export interface MediaGcResult {
  readonly deletedFiles: number
  readonly freedBytes: number
  readonly errors: readonly string[]
}
export interface ApiKeyEntry {
  readonly provider: string
  readonly key: string
}
export interface ModelsPort {
  providers(): Promise<z.infer<typeof ProviderInfo>[]>
  models(): Promise<z.infer<typeof ModelInfo>[]>
  setApiKey(provider: string, key: string): Promise<void>
  loadApiKeys(entries: readonly ApiKeyEntry[]): Promise<void>
  clearApiKey(provider: string): Promise<void>
  storedApiKeys(): Promise<readonly ApiKeyEntry[]>
  loginProviders(): Promise<z.infer<typeof LoginProvider>[]>
  logout(provider: string): Promise<void>
  login(providerId: string, io: LoginIO): Promise<z.infer<typeof LoginIdentity> | null>
  setModelEnabled(ref: ModelRef, enabled: boolean): Promise<void>
  defaultModel(): Promise<ModelRef | null>
  defaultSelection(): Promise<DefaultSelection>
  setDefaultModel(ref: ModelRef, thinking?: string | null): Promise<void>
  defaultThinking(): Promise<string | null>
  setDefaultThinking(level: string | null): Promise<void>
  modelRoles(): Promise<z.infer<typeof ModelRoleInfo>[]>
  setModelRole(role: string, selector: string | null): Promise<void>
  upsertCustomProvider(def: CustomProviderDef): Promise<void>
  removeCustomProvider(id: string): Promise<void>
  readonly onDidChange: Event<void>
  readonly onDidChangeDefaults: Event<void>
}
export interface DefaultSelection {
  readonly model: ModelRef | null
  readonly thinking: string | null
}
export interface LoginIO {
  onAuth(info: {
    readonly url: string
    readonly launchUrl: string | null
    readonly code: string | null
    readonly instructions: string | null
  }): void
  onProgress(message: string): void
  onPrompt(prompt: {
    readonly message: string
    readonly placeholder: string | null
    readonly secret: boolean
    readonly allowEmpty: boolean
    readonly fallback: boolean
  }): Promise<string>
  readonly signal: AbortSignal
}
export interface CustomProviderDef {
  readonly id: string
  readonly name: string
  readonly api: ProviderApi
  readonly baseUrl: string
  readonly sessionHeader?: string | undefined
  readonly models: readonly {
    id: string
    name: string
    contextWindow: number | null
    reasoning: boolean
    vision: boolean
  }[]
}
export interface SettingsPort {
  catalog(): Promise<z.infer<typeof SettingDescriptor>[]>
  readonly groupOrder: readonly string[]
  set(path: string, value: unknown): Promise<void>
  reset(path: string): Promise<void>
  injectSecret(path: string, value: string | null): Promise<void>
  capabilities(): Promise<z.infer<typeof Capabilities>>
  setCapability(name: keyof z.infer<typeof Capabilities>, enabled: boolean): Promise<void>
  getPythonInterpreter(): Promise<string | null>
  setPythonInterpreter(exePath: string | null): Promise<void>
  readonly onDidChange: Event<{ readonly paths: readonly string[] }>
}
export interface SkillsPort {
  list(cwd: string | null): Promise<z.infer<typeof SkillInfo>[]>
  setEnabled(id: string, enabled: boolean): Promise<void>
  installFromDirectory(dir: string): Promise<z.infer<typeof SkillInfo>>
  installFromZip(zipFile: string): Promise<z.infer<typeof SkillInfo>>
  forget(id: string): Promise<void>
  read(id: string): Promise<{ markdown: string }>
}
export interface McpPort {
  list(): Promise<z.infer<typeof McpServerInfo>[]>
  upsert(server: z.infer<typeof McpServerInfo>): Promise<void>
  remove(name: string): Promise<void>
  status(): Promise<z.infer<typeof McpStatus>[]>
  catalog(query: string): Promise<z.infer<typeof McpCatalogEntry>[]>
  readonly onDidChangeStatus: Event<z.infer<typeof McpStatus>[]>
}
export interface PluginsPort {
  list(): Promise<z.infer<typeof PluginInfo>[]>
  marketplace(query: string | null): Promise<z.infer<typeof MarketplaceEntry>[]>
  discover(refresh: boolean): Promise<z.infer<typeof MarketplaceEntry>[]>
  marketplaces(): Promise<z.infer<typeof PluginMarketplaceInfo>[]>
  addMarketplace(source: string): Promise<z.infer<typeof PluginMarketplaceInfo>>
  refreshMarketplace(name: string): Promise<z.infer<typeof PluginMarketplaceInfo>>
  install(id: string): Promise<z.infer<typeof PluginInfo>>
  uninstall(id: string): Promise<void>
  setEnabled(id: string, enabled: boolean): Promise<void>
}
