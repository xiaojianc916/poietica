import { platformContract } from '@poietica/feature-platform/contract'
import type { TypedRpcClient } from '@poietica/rpc'
import type { UiFeatureContext } from '@poietica/ui-kernel'
import type {
  MarketplaceEntry,
  McpCatalogEntry,
  McpServerInfo,
  McpStatus,
  PluginInfo,
  SkillInfo,
  SkillInstallSource,
} from '../contract'
import { extensionsContract } from '../contract'
import { createSkillDocumentOpener } from './skill-document-pane'

/*
 * 名册两份（设置页与加号面板）都读同一条 RPC，且设置页每次进入都重挂载。缓存只做三件事：
 * 同一份数据同一时刻只发一次（单飞）、短窗口内来回切页不再重扫、自己写完立刻作废。
 * 读的是「装了什么 / 配置了什么」这类外部也可能改的事实，所以 TTL 只给 5 秒；
 * `peek` 不看 TTL —— 过期数据先画出来、随后那次刷新再覆盖，界面不必为一次后台刷新空一屏。
 */
const CACHE_TTL_MS = 5_000

interface Cached<T> {
  at: number
  value: T
}

/** 按 key 分格的只读缓存：失效前发出的请求晚到时只留成「过期」的一份，不冒充新鲜数据。 */
function createKeyedRead<T>(load: (key: string) => Promise<T>) {
  const entries = new Map<string, Cached<T>>()
  const pending = new Map<string, Promise<T>>()
  let generation = 0

  const read = (key: string): Promise<T> => {
    const hit = entries.get(key)
    if (hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS) {
      return Promise.resolve(hit.value)
    }

    const inFlight = pending.get(key)
    if (inFlight !== undefined) {
      return inFlight
    }

    const at = generation
    const request = load(key).then((value) => {
      /* 失效前发出的请求也把结果留成「过期」的一份：首屏照画，紧接着的那次读再刷新 —— 不留白。 */
      entries.set(key, { at: at === generation ? Date.now() : 0, value })
      return value
    })
    pending.set(key, request)
    /* 在途的那一份不管成败都要撤掉：失败后下一次读必须能重试。 */
    void request.then(
      () => {
        if (pending.get(key) === request) pending.delete(key)
      },
      () => {
        if (pending.get(key) === request) pending.delete(key)
      },
    )
    return request
  }

  return {
    read,
    /** 只读不看 TTL：哪怕过期，也比空屏好；调用方紧接着会用 `read` 刷新。 */
    peek(key: string): T | undefined {
      return entries.get(key)?.value
    },
    invalidate(): void {
      generation += 1
      for (const [key, entry] of entries) {
        entries.set(key, { at: 0, value: entry.value })
      }
    },
  }
}

/** 技能的 key：`''` 是入口那一格（不传 workspaceId），与旧接口 `list(null)` 同义。 */
const SKILLS_KEY = ''

export function createExtensionsApi(ctx: UiFeatureContext) {
  const rpc: TypedRpcClient<typeof extensionsContract> = ctx.rpc(extensionsContract)
  /* 跨功能的取用口：platform 的 dialog.pickFolder / dialog.pickFiles（技能页的两个安装入口），dependsOn 写在 index.tsx 上。
   * 「查看 SKILL.md」落到右坞那一格是本功能自己的面板（skill-document-pane.tsx）。 */
  const platform = ctx.rpc(platformContract)

  const skillRows = createKeyedRead<readonly SkillInfo[]>((key) =>
    rpc
      .call('skills.list', key === SKILLS_KEY ? {} : { workspaceId: key })
      .then((r: { skills: readonly SkillInfo[] }) => r.skills),
  )
  const mcpRows = createKeyedRead<readonly McpServerInfo[]>(() =>
    rpc.call('mcp.list', {}).then((r: { servers: readonly McpServerInfo[] }) => r.servers),
  )
  const mcpStates = createKeyedRead<readonly McpStatus[]>(() =>
    rpc.call('mcp.status', {}).then((r: { servers: readonly McpStatus[] }) => r.servers),
  )

  const dropSkills = (): void => {
    skillRows.invalidate()
  }
  const dropMcp = (): void => {
    mcpRows.invalidate()
    mcpStates.invalidate()
  }

  /* 缓存自己听通知：技能装 / 删 / 拨开关都会发 skills.changed；MCP 的状态推送只作废状态那一份。 */
  ctx.lifecycle.onDispose(rpc.on('skills.changed', dropSkills).dispose)
  ctx.lifecycle.onDispose(rpc.on('mcp.statusChanged', () => mcpStates.invalidate()).dispose)

  return {
    platform: () => platform,
    openSkillDocument: createSkillDocumentOpener(ctx),
    skills: {
      list: (workspaceId: string | null): Promise<readonly SkillInfo[]> => skillRows.read(workspaceId ?? SKILLS_KEY),
      /** 上一次读到的名册（不看 TTL；从没读过为 undefined）：设置页首帧先画它，再让 list 去刷新。 */
      peek: (workspaceId: string | null): readonly SkillInfo[] | undefined => skillRows.peek(workspaceId ?? SKILLS_KEY),
      setEnabled: (id: string, enabled: boolean): Promise<void> =>
        rpc.call('skills.setEnabled', { skillId: id, enabled }).then(() => {
          dropSkills()
          return undefined
        }),
      install: (source: SkillInstallSource): Promise<SkillInfo> =>
        rpc.call('skills.install', { source }).then((r) => {
          dropSkills()
          return r
        }),
      remove: (id: string): Promise<void> =>
        rpc.call('skills.remove', { skillId: id }).then(() => {
          dropSkills()
          return undefined
        }),
      read: (id: string): Promise<string> =>
        rpc.call('skills.read', { skillId: id }).then((r: { markdown: string }) => r.markdown),
      onChanged: (listener: () => void) => rpc.on('skills.changed', listener),
    },
    mcp: {
      list: (): Promise<readonly McpServerInfo[]> => mcpRows.read(''),
      status: (): Promise<readonly McpStatus[]> => mcpStates.read(''),
      /** 设置页的首屏快照：配置与连接状态都可能有、也可能都还没读过。 */
      peek: (): {
        readonly servers: readonly McpServerInfo[] | undefined
        readonly statuses: readonly McpStatus[] | undefined
      } => ({ servers: mcpRows.peek(''), statuses: mcpStates.peek('') }),
      upsert: (server: McpServerInfo): Promise<void> =>
        rpc.call('mcp.upsert', server).then(() => {
          dropMcp()
          return undefined
        }),
      remove: (name: string): Promise<void> =>
        rpc.call('mcp.remove', { name }).then(() => {
          dropMcp()
          return undefined
        }),
      catalog: (query: string): Promise<readonly McpCatalogEntry[]> =>
        rpc.call('mcp.catalog', { query }).then((r) => r.entries),
      onStatusChanged: (listener: (statuses: readonly McpStatus[]) => void) =>
        rpc.on('mcp.statusChanged', (p) => listener(p.servers)),
    },
    plugins: {
      list: (): Promise<readonly PluginInfo[]> =>
        rpc.call('plugins.list', {}).then((r: { plugins: PluginInfo[] }) => r.plugins),
      marketplace: (query: string | null): Promise<readonly MarketplaceEntry[]> =>
        rpc.call('plugins.marketplace', { query }).then((r: { entries: MarketplaceEntry[] }) => r.entries),
      install: (id: string): Promise<PluginInfo> => rpc.call('plugins.install', { pluginId: id }).then((r) => r),
      uninstall: (id: string): Promise<void> => rpc.call('plugins.uninstall', { pluginId: id }).then(() => undefined),
      setEnabled: (id: string, enabled: boolean): Promise<void> =>
        rpc.call('plugins.setEnabled', { pluginId: id, enabled }).then(() => undefined),
      onChanged: (listener: () => void) => rpc.on('plugins.changed', listener),
    },
    /** 进入设置时预取：设置页挂载时就能从缓存里画出内容，不必再等一趟往返。 */
    warm(): void {
      void skillRows.read(SKILLS_KEY).catch(() => undefined)
      void mcpRows.read('').catch(() => undefined)
      void mcpStates.read('').catch(() => undefined)
    },
    /** Core 换代：UI 进程里的缓存全部作废，等下一次读重新问 Core。 */
    invalidate(): void {
      dropSkills()
      dropMcp()
    },
  }
}

export type ExtensionsApi = ReturnType<typeof createExtensionsApi>
