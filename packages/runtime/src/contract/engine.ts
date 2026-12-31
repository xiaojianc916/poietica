import type { Disposable } from '@poietica/foundation'
import type { BrowserRelayEndpoint } from './browser-relay'
import type { McpPort, ModelsPort, PluginsPort, SessionFilesPort, SettingsPort, SkillsPort } from './ports'
import type { EngineSession, OpenSessionSpec } from './session'
import type { EngineToolSpec } from './tools'
import type { Controls, ModelRef, Posture, SlashCommand } from './values'

export interface EngineInfo {
  readonly name: 'omp'
  readonly version: string
}

export interface DraftControlInit {
  readonly model?: ModelRef | null
  readonly thinking?: string | null
  readonly posture?: Posture
  readonly hidden?: readonly string[]
}

export interface CommandCatalogOptions {
  readonly history?: boolean
}

export interface AgentEngine {
  readonly info: EngineInfo
  draftControls(init?: DraftControlInit): Promise<Controls>
  commandCatalog(cwd: string | null, options?: CommandCatalogOptions): Promise<readonly SlashCommand[]>
  registerTool(spec: EngineToolSpec): Disposable
  registerDynamicTool(spec: EngineToolSpec): Disposable
  freezeTools(): void
  openSession(spec: OpenSessionSpec): Promise<EngineSession>
  readonly sessionFiles: SessionFilesPort
  readonly models: ModelsPort
  readonly settings: SettingsPort
  readonly skills: SkillsPort
  readonly mcp: McpPort
  readonly plugins: PluginsPort
  browserRelay(): BrowserRelayEndpoint | null
  dispose(): Promise<void>
}
