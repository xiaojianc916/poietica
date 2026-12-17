import type { BrowserRelayEndpoint } from './browser-relay'
import type { AgentEngine, EngineInfo } from './engine'
import type { McpPort, ModelsPort, PluginsPort, SessionFilesPort, SettingsPort, SkillsPort } from './ports'

export interface RuntimeServices {
  readonly info: EngineInfo
  readonly sessions: {
    readonly openSession: AgentEngine['openSession']
    readonly sessionFiles: SessionFilesPort
    readonly draftControls: AgentEngine['draftControls']
    readonly commandCatalog: AgentEngine['commandCatalog']
  }
  readonly models: ModelsPort
  readonly settings: SettingsPort
  readonly skills: SkillsPort
  readonly mcp: McpPort
  readonly plugins: PluginsPort
  readonly browser: {
    readonly relay: () => BrowserRelayEndpoint | null
  }
}
