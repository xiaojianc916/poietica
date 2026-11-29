import type { TypedRpcClient } from '@poietica/rpc'
import type { UiFeatureContext } from '@poietica/ui-kernel'
import type {
  CustomProviderDef,
  LoginEvent,
  LoginProvider,
  ModelInfo,
  ModelRef,
  ModelRoleInfo,
  ProviderInfo,
} from '../contract'
import { modelsContract } from '../contract'
import { catalogDataOf } from './catalog-read'
import type { ModelCatalogData } from './model-catalog'

/*
 * 设置里同一份数据会被反复要：通用页的角色组、「模型」页的目录快照、各服务商面板的登录名单，
 * 每次进入设置都重挂载一次。缓存只做三件事：同一时刻只发一次（单飞）、一分钟内复用、
 * 应用里模型目录一变（models.changed）就作废。`peek` 不看 TTL —— 过期数据先画出来，
 * 挂载后那一趟刷新再覆盖，界面不为一次后台刷新空一屏。外部改 models.yml 最迟一分钟后被刷新带走。
 */
const CACHE_TTL_MS = 60_000

interface Cached<T> {
  at: number
  value: T
}

/** 单值只读缓存：失效前发出的请求晚到时只留成「过期」的一份，不冒充新鲜数据。 */
function createCachedRead<T>(load: () => Promise<T>) {
  let entry: Cached<T> | undefined
  let pending: Promise<T> | undefined
  let generation = 0

  const read = (fresh = false): Promise<T> => {
    if (!fresh) {
      if (entry !== undefined && Date.now() - entry.at < CACHE_TTL_MS) {
        return Promise.resolve(entry.value)
      }
      if (pending !== undefined) {
        return pending
      }
    }

    const at = generation
    const request = load().then((value) => {
      entry = { at: at === generation ? Date.now() : 0, value }
      return value
    })
    pending = request
    /* 在途那一份不管成败都要撤掉：失败后下一次读必须能重试。 */
    void request.then(
      () => {
        if (pending === request) pending = undefined
      },
      () => {
        if (pending === request) pending = undefined
      },
    )
    return request
  }

  return {
    read,
    /** 绕过缓存与在途的那一份，直接问一次（写完配置、用户按「刷新元数据」时用）。 */
    readFresh(): Promise<T> {
      generation += 1
      if (entry !== undefined) entry = { at: 0, value: entry.value }
      return read(true)
    },
    /** 只读不看 TTL：哪怕过期，也比空屏好；调用方紧接着会用 `read` 刷新。 */
    peek: (): T | undefined => entry?.value,
    invalidate(): void {
      generation += 1
      if (entry !== undefined) entry = { at: 0, value: entry.value }
    },
  }
}

export function createModelsApi(ctx: UiFeatureContext) {
  const rpc: TypedRpcClient<typeof modelsContract> = ctx.rpc(modelsContract)

  const roles = createCachedRead(() =>
    rpc.call('models.roles', {}).then((r: { roles: readonly ModelRoleInfo[] }) => r.roles),
  )
  const catalogSnapshot = createCachedRead(async (): Promise<ModelCatalogData> => {
    const [providers, models, defaults] = await Promise.all([
      rpc.call('models.providers', {}).then((r: { providers: readonly ProviderInfo[] }) => r.providers),
      rpc.call('models.catalog', {}).then((r: { models: readonly ModelInfo[] }) => r.models),
      rpc.call('models.defaults', {}),
    ])
    return catalogDataOf(providers, models, defaults.model)
  })
  const logins = createCachedRead(() =>
    rpc.call('models.loginProviders', {}).then((r: { providers: LoginProvider[] }) => r.providers),
  )

  /* 目录一变：全部标成过期。正挂着的页面由自己的 store 刷新；下次进设置先画旧的一份、挂载后那一趟再刷新。 */
  const dropAll = (): void => {
    roles.invalidate()
    catalogSnapshot.invalidate()
    logins.invalidate()
  }
  ctx.lifecycle.onDispose(rpc.on('models.changed', dropAll).dispose)

  return {
    providers: (): Promise<ProviderInfo[]> =>
      rpc.call('models.providers', {}).then((r: { providers: ProviderInfo[] }) => r.providers),
    setApiKey: (provider: string, apiKey: string): Promise<void> =>
      rpc.call('models.setApiKey', { provider, apiKey }).then(() => undefined),
    clearApiKey: (provider: string): Promise<void> =>
      rpc.call('models.clearApiKey', { provider }).then(() => undefined),
    upsertCustomProvider: (def: CustomProviderDef): Promise<void> =>
      rpc.call('models.upsertCustomProvider', def).then(() => undefined),
    removeCustomProvider: (providerId: string): Promise<void> =>
      rpc.call('models.removeCustomProvider', { providerId }).then(() => undefined),
    catalog: (): Promise<ModelInfo[]> => rpc.call('models.catalog', {}).then((r: { models: ModelInfo[] }) => r.models),
    setEnabled: (model: ModelRef, enabled: boolean): Promise<void> =>
      rpc.call('models.setEnabled', { model, enabled }).then(() => undefined),
    defaults: (): Promise<{ model: ModelRef | null; thinking: string | null }> => rpc.call('models.defaults', {}),
    setDefaults: (patch: { model?: ModelRef; thinking?: string | null }): Promise<void> =>
      rpc.call('models.setDefaults', patch).then(() => undefined),
    roles: roles.read,
    /** 上一次读到的角色表（不看 TTL；从没读过为 undefined）：设置页首帧先画它，再让 roles 去刷新。 */
    peekRoles: (): readonly ModelRoleInfo[] | undefined => roles.peek(),
    /** 「模型」页那一张快照（已配置的服务商 / 模型 / 没配的目录 / 默认模型）。 */
    catalogSnapshot: catalogSnapshot.read,
    peekCatalog: (): ModelCatalogData | undefined => catalogSnapshot.peek(),
    /** 写完配置或用户按「刷新元数据」时用：绕过缓存与在途那一次，直接问 Core 取新的。 */
    refreshCatalog: () => catalogSnapshot.readFresh(),
    /** 进入设置时预取：通用页的角色组与「模型」页的目录都在这里热好，挂载时不再等往返。 */
    warm: (): void => {
      void roles.read().catch(() => undefined)
      void catalogSnapshot.read().catch(() => undefined)
      void logins.read().catch(() => undefined)
    },
    /** Core 换代：缓存作废，等下一次读重新问 Core。 */
    invalidate: dropAll,
    setRole: (role: string, selector: string | null): Promise<void> =>
      rpc.call('models.setRole', { role, selector }).then(() => undefined),
    onChanged: (l: () => void) => rpc.on('models.changed', l),
    /* 账号登录：流程在 Core 那台机器上的 omp 里跑，这里只开头、答格、取消、听事件 */
    loginProviders: (): Promise<LoginProvider[]> => logins.read(),
    startLogin: (providerId: string): Promise<string> =>
      rpc.call('models.startLogin', { providerId }).then((r) => r.loginId),
    answerLogin: (loginId: string, promptId: string, value: string): Promise<void> =>
      rpc.call('models.answerLogin', { loginId, promptId, value }).then(() => undefined),
    cancelLogin: (loginId: string): Promise<void> => rpc.call('models.cancelLogin', { loginId }).then(() => undefined),
    logout: (provider: string): Promise<void> => rpc.call('models.logout', { provider }).then(() => undefined),
    onLoginEvent: (l: (p: { loginId: string; event: LoginEvent }) => void) => rpc.on('models.loginEvent', l),
  }
}

export type ModelsApi = ReturnType<typeof createModelsApi>
