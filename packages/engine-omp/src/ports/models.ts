import { extractExplicitThinkingSelector, resolveModelRoleValue } from '@oh-my-pi/pi-coding-agent/config/model-resolver'
import { AppError, Emitter, type Logger, SystemErrorCode } from '@poietica/foundation'
import type {
  ApiKeyEntry,
  CustomProviderDef,
  DefaultSelection,
  LoginIdentity,
  LoginIO,
  LoginProvider,
  ModelInfo,
  ModelRef,
  ModelRoleInfo,
  ModelsPort,
  ProviderInfo,
} from '@poietica/runtime/contract'
import type { z } from 'zod'
import { toEngineError } from '../errors'
import { filterEnabledModels } from '../model-resolve'
import { readSetting, type SettingsScope, unsetGlobalSetting, writeGlobalSetting } from '../settings-access'
import { loginAuthText, loginProgressText, loginPromptText } from './login-text'
import {
  aliasOf,
  canonicalModelRef,
  canonicalModels,
  ENABLED_MODELS_PATH,
  nextEnabledPatterns,
  type OmpModelLike,
  type RegistryPort,
  splitThinkingSuffixes,
  stringArrayOf,
  THINKING_ORDER,
} from './model-helpers'
import type { CustomProvidersFile } from './models-file'
import { roleFallbackOf } from './role-catalog'
import { flushOf, modelRoleOf, setModelRoleOf, settingsInstanceOf } from './settings-writes'

const DEFAULT_ROLE_KEY = 'default'
const DEFAULT_THINKING_PATH = 'defaultThinkingLevel'
const MAGPIE_PROVIDER = 'magpie'

export interface ModelsPortDeps {
  readonly registry: RegistryPort
  readonly credentials: {
    has(provider: string): boolean
    list(provider?: string): readonly {
      readonly id: number
      readonly provider: string
      readonly credential: { readonly type: string; readonly key?: string }
    }[]
    removeById(provider: string, credentialId: number): Promise<boolean>
  }
  readonly runtimeKeys: {
    set(provider: string, key: string): void
    remove(provider: string): void
  }
  readonly oauth: OmpOAuth
  readonly roles: OmpRoles
  readonly root: SettingsScope
  readonly customProviders: CustomProvidersFile
  readonly logger: Logger
  /** 写完参数目录后让 omp 重新读取（组合根传 registry.refresh('offline')；omp 知识 #18 没有 reload） */
  readonly reload: () => Promise<void>
}

export interface OmpRoles {
  known(): readonly string[]
  info(role: string): { readonly name: string; readonly description: string | null; readonly section: 'chat' | 'kind' }
  candidates(role: string): readonly OmpModelLike[]
  auto(role: string): OmpModelLike | null
}

export interface OmpOAuth {
  providers(): readonly {
    id: string
    name: string
    available: boolean
    storeCredentialsAs?: string
    kind: 'account' | 'browser-key' | 'manual-key'
  }[]
  authenticated(provider: string): boolean
  account(provider: string): string | null
  logout(provider: string): Promise<void>
  login(
    providerId: string,
    ctrl: {
      onAuth(info: { url: string; launchUrl?: string; instructions?: string }): void
      onProgress(message: string): void
      onPrompt(prompt: {
        message: string
        placeholder?: string
        secret?: boolean
        allowEmpty?: boolean
      }): Promise<string>
      signal: AbortSignal
    },
  ): Promise<{ type: 'oauth' | 'api_key'; email?: string; orgName?: string } | undefined>
}

export class OmpModelsPort implements ModelsPort {
  readonly #change = new Emitter<void>()
  readonly onDidChange = this.#change.event
  readonly #defaults = new Emitter<void>()
  readonly onDidChangeDefaults = this.#defaults.event

  constructor(private readonly d: ModelsPortDeps) {}

  async providers(): Promise<z.infer<typeof ProviderInfo>[]> {
    try {
      const models = new Map<string, OmpModelLike>()
      for (const model of this.d.registry.all()) models.set(model.provider, model)
      for (const model of this.d.registry.available()) {
        if (!models.has(model.provider)) models.set(model.provider, model)
      }
      const sorted = [...models].sort(([left], [right]) => left.localeCompare(right))
      const custom = await this.d.customProviders.entriesMany(sorted.map(([id]) => id))
      return sorted.map(([id, model]) => {
        const endpoint = custom.get(id)
        return {
          id,
          name: id,
          /*
           * omp 知识 #18：`configured` 必须与 omp 自己「这家能不能用」的判据同源，否则界面会把 models.yml
           * 里写死 apiKey、或声明 `auth: none` 的免密钥服务商误报成没配 —— 真机上入口页因此挂着「还没有配置
           * 任何模型服务商」，而模型选择器一条不少地列着它们。hasConfiguredAuth 认四类来源，只查 credentials.has 就只认了凭据表这一类。
           */
          configured: this.d.registry.hasConfiguredAuth(model),
          custom: endpoint !== undefined,
          authKind: 'api_key' as const,
          docsUrl: null,
          api: endpoint?.api ?? null,
          baseUrl: endpoint?.baseUrl ?? null,
        }
      })
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async models(): Promise<z.infer<typeof ModelInfo>[]> {
    try {
      const all = canonicalModels(this.d.registry.all())
      const patterns = stringArrayOf(readSetting(this.d.root, ENABLED_MODELS_PATH))
      const allowed = new Set(
        filterEnabledModels(all, patterns, this.d.root).map((model) => aliasOf(model).toLowerCase()),
      )
      return all.map((model) => ({
        provider: model.provider,
        id: model.id,
        name: model.name ?? model.id,
        enabled: allowed.has(aliasOf(model).toLowerCase()),
        contextWindow: model.contextWindow ?? null,
        reasoning: model.reasoning === true,
        vision: model.input?.includes('image') === true,
      }))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  /**
   * ADR-008：钥匙只进 omp 的运行时层（内存），持久化归宿主的凭据库。omp 知识 #12 的旧写法
   * （credentials.set(provider, { type: 'api_key', key, source: 'login' })）把明文落进 agent.db，已废弃；
   * 这家在 agent.db 里留下的旧钥匙顺手删掉，免得磁盘上还有一份、而且鉴权时与新钥匙互相遮挡。
   */
  async setApiKey(provider: string, key: string): Promise<void> {
    await this.loadApiKeys([{ provider, key }])
    this.d.logger.info('api key set', { event: 'models.api_key.set', provider })
  }

  async loadApiKeys(entries: readonly ApiKeyEntry[]): Promise<void> {
    if (entries.length === 0) return
    try {
      for (const entry of entries) this.d.runtimeKeys.set(entry.provider, entry.key)
      for (const entry of entries) {
        await this.#removeStoredApiKeys(entry.provider)
      }
      await this.#refreshCredentials()
      this.#change.fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async clearApiKey(provider: string): Promise<void> {
    try {
      this.d.runtimeKeys.remove(provider)
      await this.#removeStoredApiKeys(provider)
      await this.#refreshCredentials()
      this.d.logger.info('api key cleared', { event: 'models.api_key.cleared', provider })
      this.#change.fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async storedApiKeys(): Promise<readonly ApiKeyEntry[]> {
    try {
      const entries: ApiKeyEntry[] = []
      for (const row of this.d.credentials.list()) {
        const key = row.credential.key
        if (row.credential.type === 'api_key' && typeof key === 'string' && key !== '') {
          entries.push({ provider: row.provider, key })
        }
      }
      return entries
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async #removeStoredApiKeys(provider: string): Promise<void> {
    const rows = this.d.credentials.list(provider).filter((row) => row.credential.type === 'api_key')
    for (const row of rows) await this.d.credentials.removeById(provider, row.id)
  }

  async loginProviders(): Promise<z.infer<typeof LoginProvider>[]> {
    try {
      return this.d.oauth
        .providers()
        .filter((entry) => entry.kind !== 'manual-key')
        .map((entry) => {
          const provider = entry.storeCredentialsAs ?? entry.id
          const issuesApiKey = entry.kind === 'browser-key'
          const authenticated = !issuesApiKey && this.d.oauth.authenticated(provider)
          return {
            id: entry.id,
            name: entry.name,
            provider,
            available: entry.available,
            authenticated,
            account: authenticated ? this.d.oauth.account(provider) : null,
            issuesApiKey,
          }
        })
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async logout(provider: string): Promise<void> {
    try {
      if (!this.d.oauth.authenticated(provider)) return
      await this.d.oauth.logout(provider)
      await this.d.registry.refreshProvider(provider)
      await this.#refreshCredentials()
      this.d.logger.info('account logout', { event: 'models.account.logout', provider })
      this.#change.fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async login(providerId: string, io: LoginIO): Promise<z.infer<typeof LoginIdentity> | null> {
    try {
      const known = this.d.oauth.providers().find((entry) => entry.id === providerId)
      if (known === undefined) throw new AppError(SystemErrorCode.invalidParams, `不支持用账号登录：${providerId}`)
      const identity = await this.d.oauth.login(providerId, {
        onAuth: (info) =>
          io.onAuth({ url: info.url, launchUrl: info.launchUrl ?? null, ...loginAuthText(info.instructions ?? null) }),
        onProgress: (message) => {
          const text = loginProgressText(message)
          if (text !== null) io.onProgress(text)
        },
        onPrompt: (prompt) =>
          io.onPrompt({
            ...loginPromptText(prompt.message, prompt.placeholder ?? null),
            secret: prompt.secret === true,
            allowEmpty: prompt.allowEmpty === true,
          }),
        signal: io.signal,
      })
      await this.d.registry.refreshProvider(known.storeCredentialsAs ?? known.id)
      await this.#refreshCredentials()
      this.d.logger.info('account login stored', { event: 'models.account.login', provider: providerId })
      this.#change.fire()
      if (identity === undefined) return null
      return { kind: identity.type, email: identity.email ?? null, orgName: identity.orgName ?? null }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async setModelEnabled(ref: ModelRef, enabled: boolean): Promise<void> {
    try {
      const patterns = stringArrayOf(readSetting(this.d.root, ENABLED_MODELS_PATH))
      const available = this.d.registry.available().map(aliasOf)
      const next = nextEnabledPatterns(patterns, available, ref, enabled)
      if (next !== patterns) {
        writeGlobalSetting(this.d.root, ENABLED_MODELS_PATH, next)
        await this.#flush()
      }
      this.#change.fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async defaultModel(): Promise<ModelRef | null> {
    return (await this.defaultSelection()).model
  }

  async defaultSelection(): Promise<DefaultSelection> {
    try {
      const read = this.#readDefault()
      return { model: read.model, thinking: levelOrNull(read.explicit) }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async setDefaultModel(ref: ModelRef, thinking?: string | null): Promise<void> {
    try {
      const all = this.d.registry.all()
      const canonical = canonicalModelRef(ref, all)
      const isMagpie = canonical.provider === MAGPIE_PROVIDER
      if (!isAllowedThinking(thinking, isMagpie)) {
        throw new AppError(SystemErrorCode.invalidParams, `omp 不认这个思考档位：${thinking}`)
      }
      if (isMagpie) {
        const read = thinking === undefined ? this.#readDefault().explicit : thinking
        setModelRoleOf(this.d.root, DEFAULT_ROLE_KEY, aliasOf(canonical))
        if (read === null) unsetGlobalSetting(this.d.root, DEFAULT_THINKING_PATH)
        else if (read !== undefined && read !== 'inherit') writeGlobalSetting(this.d.root, DEFAULT_THINKING_PATH, read)
        await this.#flush()
        this.#defaults.fire()
        return
      }
      const kept = thinking === undefined ? this.#readDefault().explicit : (thinking ?? undefined)
      const suffix = kept === undefined || kept === 'inherit' ? '' : `:${kept}`
      setModelRoleOf(this.d.root, DEFAULT_ROLE_KEY, `${aliasOf(canonical)}${suffix}`)
      await this.#flush()
      this.#defaults.fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async modelRoles(): Promise<z.infer<typeof ModelRoleInfo>[]> {
    try {
      return this.d.roles.known().map((role) => {
        const info = this.d.roles.info(role)
        const selector = modelRoleOf(this.d.root, role)
        return {
          role,
          name: info.name,
          description: info.description,
          section: info.section,
          selector: selector === undefined || selector === '' ? null : selector,
          candidates: canonicalModels(this.d.roles.candidates(role)).map((model) => ({
            selector: aliasOf(model),
            label: model.name ?? model.id,
          })),
          fallback: roleFallbackOf(
            role,
            (other) => (modelRoleOf(this.d.root, other) ?? '') !== '',
            () => {
              const picked = this.d.roles.auto(role)
              return picked === null ? null : (picked.name ?? picked.id)
            },
          ),
        }
      })
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async setModelRole(role: string, selector: string | null): Promise<void> {
    try {
      if (!this.d.roles.known().includes(role)) {
        throw new AppError(SystemErrorCode.invalidParams, `omp 不认这个模型角色：${role}`)
      }
      setModelRoleOf(this.d.root, role, selector === null || selector === '' ? undefined : selector)
      await this.#flush()
      if (role === DEFAULT_ROLE_KEY) this.#defaults.fire()
      else this.#change.fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async defaultThinking(): Promise<string | null> {
    try {
      const value = readSetting(this.d.root, DEFAULT_THINKING_PATH)
      return typeof value === 'string' && value !== '' ? value : null
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async setDefaultThinking(level: string | null): Promise<void> {
    try {
      if (level === null) unsetGlobalSetting(this.d.root, DEFAULT_THINKING_PATH)
      else writeGlobalSetting(this.d.root, DEFAULT_THINKING_PATH, level)
      await this.#flush()
      this.#defaults.fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async upsertCustomProvider(def: CustomProviderDef): Promise<void> {
    try {
      await this.d.customProviders.upsert(def)
      this.#change.fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async removeCustomProvider(id: string): Promise<void> {
    try {
      await this.d.customProviders.remove(id)
      this.#change.fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async reloadExternal(change: { readonly models: boolean; readonly config: boolean }): Promise<void> {
    try {
      if (change.config) await settingsInstanceOf(this.d.root).reloadFromDisk()
      if (change.models) await this.d.reload()
      this.#change.fire()
      this.#defaults.fire()
    } catch (error) {
      this.d.logger.warn('external agent config reload failed', { event: 'models.external_reload_failed', error })
    }
  }

  async #refreshCredentials(): Promise<void> {
    await this.d.registry.hydrateCredentialScopedModelCaches()
    this.d.registry.refreshInBackground()
    await this.d.reload().catch((error: unknown) => {
      this.d.logger.warn('model registry reload failed', { event: 'models.registry.reload_failed', error })
    })
  }

  #readDefault(): { readonly model: ModelRef | null; readonly explicit: string | undefined } {
    const selector = modelRoleOf(this.d.root, DEFAULT_ROLE_KEY)?.trim()
    if (selector === undefined || selector === '') return { model: null, explicit: undefined }
    const settings = settingsInstanceOf(this.d.root)
    const all = this.d.registry.all()
    const magpie = magpieSelectorOf(selector, all)
    const lookup = magpie === null ? selector : magpie.selector
    const explicit =
      magpie === null
        ? extractExplicitThinkingSelector(lookup, settings, {
            isLiteralModelId: (provider, id) =>
              all.some((model) => model.id === id && (provider === undefined || model.provider === provider)),
          })
        : (magpie.level ?? magpieDefaultThinking(this.d.root))
    const resolved = resolveModelRoleValue(lookup, all as never, { settings })
    return {
      model:
        resolved.model === undefined
          ? literalRefOf(lookup, explicit)
          : canonicalModelRef({ provider: resolved.model.provider, id: resolved.model.id }, all),
      explicit,
    }
  }

  async #flush(): Promise<void> {
    await flushOf(this.d.root)
  }

  dispose(): void {
    this.#change.dispose()
    this.#defaults.dispose()
  }
}

function magpieSelectorOf(
  selector: string,
  models: readonly OmpModelLike[],
): { readonly selector: string; readonly level: string | undefined } | null {
  const slash = selector.indexOf('/')
  if (slash <= 0 || selector.slice(0, slash) !== MAGPIE_PROVIDER) return null
  const { base, levels } = splitThinkingSuffixes(selector.slice(slash + 1))
  if (!models.some((model) => model.provider === MAGPIE_PROVIDER && model.id === base)) return null
  return { selector: `${MAGPIE_PROVIDER}/${base}`, level: levels.length === 0 ? undefined : levels[levels.length - 1] }
}

function isAllowedThinking(thinking: string | null | undefined, isMagpie: boolean): boolean {
  if (typeof thinking !== 'string') return true
  if (THINKING_ORDER.includes(thinking)) return true
  return isMagpie && thinking === 'auto'
}

function magpieDefaultThinking(scope: SettingsScope): string | undefined {
  const value = readSetting(scope, DEFAULT_THINKING_PATH)
  return typeof value === 'string' && THINKING_ORDER.includes(value) ? value : undefined
}

function splitAlias(alias: string): ModelRef {
  const cut = alias.indexOf('/')
  if (cut <= 0 || cut === alias.length - 1) return { provider: alias, id: alias }
  return { provider: alias.slice(0, cut), id: alias.slice(cut + 1) }
}

function literalRefOf(selector: string, explicit: string | undefined): ModelRef {
  const suffix = explicit === undefined ? '' : `:${explicit}`
  const bare = suffix !== '' && selector.endsWith(suffix) ? selector.slice(0, -suffix.length) : selector
  return splitAlias(bare)
}

function levelOrNull(level: string | undefined): string | null {
  return level !== undefined && THINKING_ORDER.includes(level) ? level : null
}

export type { OmpModelLike }
