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
import { readSetting, type SettingsScope } from '../settings-access'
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
  /** omp 的 ModelRegistry：端口只认收窄后的 RegistryPort（model-helpers 的 registryPortOf 转） */
  readonly registry: OmpModelRegistry
  readonly authStorage: object
  /** 各工作区共享的 MCP manager（omp 知识 #22，session/mcp-workspaces.ts）：状态按名汇总它们 */
  readonly mcpManagers: () => Iterable<OmpMcpManager>
  /** MCP 配置写入之后：让旧连接退役，新会话按新配置连 */
  readonly onMcpConfigChanged?: () => void
  /** 与活会话共用的那一个（create-engine 里建）：冷读与活会话交出的图片地址必须同一个产地 */
  readonly mediaRef: MediaRef
}

/** 六个端口一次组装好。端口之间不互相依赖，只依赖 omp 对象与设置句柄。 */
export async function ompPorts(o: OmpPortsOptions): Promise<{
  sessionFiles: AgentEngine['sessionFiles']
  models: AgentEngine['models']
  settings: AgentEngine['settings']
  skills: AgentEngine['skills']
  mcp: AgentEngine['mcp']
  plugins: AgentEngine['plugins']
  /** MCP 端口的增量重报（接口上没有这一格：只有实现知道什么时候该重报） */
  mcpRefreshStatus: () => void
}> {
  // 会话目录：<ompAgentDir>/sessions（见 docs/omp-sdk-reference.md §N）
  const dirs = await import('@oh-my-pi/pi-utils/dirs')
  const sessionDir = dirs.getSessionsDir(o.layout.ompAgentDir)
  /*
   * omp 知识 #18：ModelRegistry **没有** `reload()` —— 旧代码的 `registry.reload?.()` 每次都
   * 静默落到 undefined，写完 models.yml 之后内存目录保持旧样，用户新加的服务商要等下次启动才出现。
   * 写完本地配置走 refresh('offline') 直接重读磁盘：refreshIfStale() 会先 await 启动时发起的
   * 后台在线发现（网络慢时可达十几秒），把本地写配置（尤其 WorkBuddy 启动时刷新反代地址）拖死；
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
    /* 与 sdk 同一个判据、同一个目录：secrets.enabled 开着才去读密钥文件（sdk.ts 里 buildSecretObfuscator 那一步） */
    obfuscatorFor: async (cwd) => {
      if (readSetting(o.root, 'secrets.enabled') !== true) return undefined
      const secrets = await import('@oh-my-pi/pi-coding-agent/secrets')
      return await secrets.buildSecretObfuscator(cwd, dirs.getAgentDir())
    },
    now: () => systemClock.now(),
    logger: o.logger,
  })
  return {
    sessionFiles: new OmpSessionFilesPort({
      sessionDir,
      mediaGc: ompMediaGc(o.layout.ompAgentDir),
      history,
      logger: o.logger,
      ompAgentDir: o.layout.ompAgentDir,
    }),
    models: new OmpModelsPort({
      registry: registryPortOf(o.registry),
      credentials: (o.authStorage as { credentials: never }).credentials,
      runtimeKeys: runtimeKeysOf(o.authStorage as OmpAuthStorageWithKeys),
      oauth: ompOAuthOf(o.authStorage as OmpAuthStorageWithOAuth, getOAuthProviders, getProviderDefinition),
      roles: ompRolesOf(o.root, o.registry),
      root: o.root,
      customProviders,
      logger: o.logger,
      reload,
    }),
    /*
     * 设置端口也收模型目录：sharpshooter.model 的选项表要现算（那一格在 schema 里只是
     * string）。与 ModelsPort 用**同一个 registry** —— 另写一份「有钥匙的模型」就是第二个事实。
     */
    settings: new OmpSettingsPort({ root: o.root, logger: o.logger, registry: registryPortOf(o.registry) }),
    skills: new OmpSkillsPort({ root: o.root, ompAgentDir: o.layout.ompAgentDir, logger: o.logger }),
    mcp,
    mcpRefreshStatus: () => mcp.refreshStatus(),
    plugins: new OmpPluginsPort({ cwd: o.layout.coreCwd, logger: o.logger }),
  }
}

/** omp 的角色目录：清单、名字、候选都直接问 config/model-roles（与 omp 自己的 /model 角色面板同一份事实） */
export function ompRolesOf(root: SettingsScope, registry: Pick<OmpModelRegistry, 'getAvailable'>): OmpRoles {
  const settings = () => settingsInstanceOf(root)
  return {
    known: () => getKnownRoleIds(settings()),
    info: (role) => {
      const info = getRoleInfo(role, settings())
      /* 名字没被 modelTags 改过（还是 omp 内置那一个）才换中文；用户自己起的名字原样交回 */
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

/** omp AuthStorage 的运行时钥匙层（pi-ai auth/types.ts 的 KeysApi.setRuntime / removeRuntime） */
interface OmpAuthStorageWithKeys {
  readonly keys: { setRuntime(provider: string, apiKey: string): void; removeRuntime(provider: string): void }
}

function runtimeKeysOf(auth: OmpAuthStorageWithKeys): ModelsPortDeps['runtimeKeys'] {
  return {
    set: (provider, key) => auth.keys.setRuntime(provider, key),
    remove: (provider) => auth.keys.removeRuntime(provider),
  }
}

/** omp AuthStorage 里账号登录用得着的几格（credentials 的 OAuth 那几行 / oauth.login），签名照 pi-ai auth/types.ts */
interface OmpAuthStorageWithOAuth {
  readonly credentials: {
    hasOAuth(provider: string): boolean
    getOAuth(provider: string): { readonly email?: string; readonly orgName?: string } | undefined
    list(provider: string): readonly { readonly id: number; readonly credential: { readonly type: string } }[]
    removeById(provider: string, credentialId: number): Promise<boolean>
  }
  readonly oauth: { login: OmpOAuth['login'] }
}

/** pi-ai 的 ProviderDefinition 里判得出「是不是账号授权」的三格 */
interface LoginDefinition {
  readonly refreshToken?: unknown
  readonly callbackPort?: number
  readonly pasteCodeFlow?: boolean
}

/**
 * 这条登录是哪一种：有刷新令牌的是账号授权（omp 存成 OAuth 凭据）；没有刷新令牌但有本机回调端口或粘贴授权码流程的，
 * 是在浏览器里授权、换回一把 API Key（omp 存成 api_key）；两样都没有的那几十家，「登录」只是让人贴一把 API Key。
 * 插件注册的登录查不到定义，按账号授权算 —— 它们实现的是 OAuthProviderInterface。
 */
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
      /*
       * 逐行删同一个 provider 的凭据：removeById 每次都重算整份 provider 快照，
       * 并发删会让后一条基于旧快照覆盖前一条；顺序执行是一致性前提。
       */
      for (const row of storage.credentials.list(provider)) {
        /* removeById 每次都重算整份 provider 快照，顺序删是一致性前提。 */
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        if (row.credential.type === 'oauth') await storage.credentials.removeById(provider, row.id)
      }
    },
  }
}
