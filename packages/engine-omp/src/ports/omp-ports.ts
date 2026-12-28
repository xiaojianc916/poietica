import path from 'node:path'
import { getOAuthProviders, getProviderDefinition } from '@oh-my-pi/pi-ai'
import { resolveModelRoleValue } from '@oh-my-pi/pi-coding-agent/config/model-resolver'
import {
  formatModelRoleAlias,
  getKnownRoleIds,
  getRoleInfo,
  MODEL_ROLES,
  roleCandidatePool,
} from '@oh-my-pi/pi-coding-agent/config/model-roles'
import { type Logger, systemClock } from '@poietica/foundation'
import type { DataLayout } from '@poietica/runtime-layout'
import type { AgentEngine } from '@poietica/runtime-protocol'
import type { OmpMcpManager, OmpModelRegistry } from '../omp-context'
import type { MediaRef } from '../projector/media'
import { type SettingsScope, secretsModeOf } from '../settings-access'
import { watchAgentFiles } from './agent-file-watch'
import { OmpMcpPort } from './mcp'
import { registryPortOf } from './model-helpers'
import { type ModelsPortDeps, OmpModelsPort, type OmpOAuth, type OmpRoles } from './models'
import { CustomProvidersFile, modelsFilePath } from './models-file'
import { ompMediaGc } from './omp-gc'
import { OmpPluginsPort } from './plugins'
import { roleTextOf } from './role-catalog'
import { OmpSessionFilesPort } from './session-files'
import { SessionHistoryReader } from './session-history'
import { OmpSettingsPort } from './settings'
import { settingsInstanceOf } from './settings-writes'
import { OmpSkillsPort } from './skills'

export interface OmpPortsOptions {
  readonly layout: DataLayout
  readonly logger: Logger
  readonly root: SettingsScope
  readonly registry: OmpModelRegistry
  readonly authStorage: object
  /** 各工作区共享的 MCP manager（omp 知识 #22，session/mcp-workspaces.ts）：状态按名汇总它们 */
  readonly mcpManagers: () => Iterable<OmpMcpManager>
  readonly onMcpConfigChanged?: () => void
  readonly mediaRef: MediaRef
  /** 监视外部进程对 models.yml / config.yml 的改写（生产组合根开启） */
  readonly watchAgentFiles?: boolean
  readonly watchIntervalMs?: number
}

export async function ompPorts(o: OmpPortsOptions): Promise<{
  sessionFiles: AgentEngine['sessionFiles']
  models: AgentEngine['models']
  settings: AgentEngine['settings']
  skills: AgentEngine['skills']
  mcp: AgentEngine['mcp']
  plugins: AgentEngine['plugins']
  mcpRefreshStatus: () => void
  dispose: () => void
}> {
  const dirs = await import('@oh-my-pi/pi-utils/dirs')
  const sessionDir = dirs.getSessionsDir(o.layout.ompAgentDir)
  /*
   * omp 知识 #18：ModelRegistry **没有** `reload()` —— 旧代码的 `registry.reload?.()` 每次都
   * 静默落到 undefined，写完 models.yml 之后内存目录保持旧样，用户新加的服务商要等下次启动才出现。
   * 写完本地配置走 refresh('offline') 直接重读磁盘：refreshIfStale() 会先 await 启动时发起的
   * 后台在线发现（网络慢时可达十几秒），把本地写配置拖死；
   * 离线刷新仍会从缓存恢复其余运行期发现结果，不等网络。
   */
  const reload = async (): Promise<void> => {
    await o.registry.refresh('offline')
  }
  const customProviders = new CustomProvidersFile({
    file: modelsFilePath(o.layout.ompAgentDir),
    logger: o.logger,
    reload,
  })
  const mcp = new OmpMcpPort({
    ompAgentDir: o.layout.ompAgentDir,
    managers: o.mcpManagers,
    logger: o.logger,
    ...(o.onMcpConfigChanged === undefined ? {} : { onConfigChanged: o.onMcpConfigChanged }),
  })
  const history = new SessionHistoryReader({
    mediaRef: o.mediaRef,
    obfuscatorFor: async (cwd) => {
      if (secretsModeOf(o.root) === 'off') return undefined
      const secrets = await import('@oh-my-pi/pi-coding-agent/secrets')
      return await secrets.buildSecretObfuscator({ cwd, agentDir: dirs.getAgentDir(), includeScanner: true })
    },
    now: () => systemClock.now(),
    logger: o.logger,
  })
  const models = new OmpModelsPort({
    registry: registryPortOf(o.registry),
    credentials: (o.authStorage as { credentials: never }).credentials,
    runtimeKeys: runtimeKeysOf(o.authStorage as OmpAuthStorageWithKeys),
    oauth: ompOAuthOf(o.authStorage as OmpAuthStorageWithOAuth, getOAuthProviders, getProviderDefinition),
    roles: ompRolesOf(o.root, o.registry),
    root: o.root,
    customProviders,
    logger: o.logger,
    reload,
  })
  const watcher =
    o.watchAgentFiles === true
      ? watchAgentFiles({
          modelsFile: modelsFilePath(o.layout.ompAgentDir),
          configFile: path.join(o.layout.ompAgentDir, 'config.yml'),
          intervalMs: o.watchIntervalMs ?? 700,
          onChange: (change) => models.reloadExternal(change),
        })
      : null
  return {
    sessionFiles: new OmpSessionFilesPort({
      sessionDir,
      mediaGc: ompMediaGc(o.layout.ompAgentDir),
      history,
      logger: o.logger,
      ompAgentDir: o.layout.ompAgentDir,
    }),
    models,
    settings: new OmpSettingsPort({ root: o.root, logger: o.logger, registry: registryPortOf(o.registry) }),
    skills: new OmpSkillsPort({
      root: o.root,
      ompAgentDir: o.layout.ompAgentDir,
      builtinSkillsDir: o.layout.ompBuiltinSkillsDir,
      logger: o.logger,
    }),
    mcp,
    mcpRefreshStatus: () => mcp.refreshStatus(),
    plugins: new OmpPluginsPort({ cwd: o.layout.coreCwd, logger: o.logger }),
    dispose: () => watcher?.dispose(),
  }
}

export function ompRolesOf(root: SettingsScope, registry: Pick<OmpModelRegistry, 'getAvailable'>): OmpRoles {
  const settings = () => settingsInstanceOf(root)
  return {
    known: () => getKnownRoleIds(settings()),
    info: (role) => {
      const info = getRoleInfo(role, settings())
      const builtinName = (MODEL_ROLES as Record<string, { name: string } | undefined>)[role]?.name
      const text = roleTextOf(role, info.name === builtinName)
      return {
        name: text.name ?? info.name,
        description: text.description,
        section: info.section === 'kind' ? 'kind' : 'chat',
      }
    },
    candidates: (role) => roleCandidatePool(role, settings(), registry as never),
    auto: (role) => {
      const s = settings()
      const pool = roleCandidatePool(role, s, registry as never)
      return pool.length === 0
        ? null
        : (resolveModelRoleValue(formatModelRoleAlias(role), pool, { settings: s }).model ?? null)
    },
  }
}

interface OmpAuthStorageWithKeys {
  readonly keys: { setRuntime(provider: string, apiKey: string): void; removeRuntime(provider: string): void }
}

function runtimeKeysOf(auth: OmpAuthStorageWithKeys): ModelsPortDeps['runtimeKeys'] {
  return {
    set: (provider, key) => auth.keys.setRuntime(provider, key),
    remove: (provider) => auth.keys.removeRuntime(provider),
  }
}

interface OmpAuthStorageWithOAuth {
  readonly credentials: {
    hasOAuth(provider: string): boolean
    getOAuth(provider: string): { readonly email?: string; readonly orgName?: string } | undefined
    list(provider: string): readonly { readonly id: number; readonly credential: { readonly type: string } }[]
    removeById(provider: string, credentialId: number): Promise<boolean>
  }
  readonly oauth: { login: OmpOAuth['login'] }
}

interface LoginDefinition {
  readonly refreshToken?: unknown
  readonly callbackPort?: number
  readonly pasteCodeFlow?: boolean
}

export function loginKindOf(definition: LoginDefinition | undefined): 'account' | 'browser-key' | 'manual-key' {
  if (definition === undefined || definition.refreshToken !== undefined) return 'account'
  if (definition.callbackPort !== undefined || definition.pasteCodeFlow === true) return 'browser-key'
  return 'manual-key'
}

function ompOAuthOf(
  storage: OmpAuthStorageWithOAuth,
  providers: () => readonly { id: string; name: string; available: boolean; storeCredentialsAs?: string }[],
  definitionOf: (id: string) => LoginDefinition | undefined,
): OmpOAuth {
  return {
    providers: () => providers().map((entry) => ({ ...entry, kind: loginKindOf(definitionOf(entry.id)) })),
    authenticated: (provider) => storage.credentials.hasOAuth(provider),
    account: (provider) => {
      const credential = storage.credentials.getOAuth(provider)
      return credential?.email ?? credential?.orgName ?? null
    },
    login: (providerId, ctrl) => storage.oauth.login(providerId, ctrl),
    logout: async (provider) => {
      for (const row of storage.credentials.list(provider)) {
        if (row.credential.type === 'oauth') await storage.credentials.removeById(provider, row.id)
      }
    },
  }
}
