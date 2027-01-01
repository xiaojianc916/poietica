import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  clearPluginRootsAndCaches,
  resolveOrDefaultProjectRegistryPath,
} from '@oh-my-pi/pi-coding-agent/discovery/helpers'
import { type InstalledPlugin, PluginManager } from '@oh-my-pi/pi-coding-agent/extensibility/plugins'
import {
  getInstalledPluginsRegistryPath,
  getMarketplacesCacheDir,
  getMarketplacesRegistryPath,
  getPluginsCacheDir,
  type InstalledPluginEntry,
  MarketplaceManager,
  type MarketplacePluginEntry,
  type MarketplaceRegistryEntry,
  parsePluginId,
  readMarketplacesRegistry,
} from '@oh-my-pi/pi-coding-agent/extensibility/plugins/marketplace'
import { AppError, type Logger, SystemErrorCode } from '@poietica/foundation'
import type { MarketplaceEntry, PluginInfo, PluginMarketplaceInfo, PluginsPort } from '@poietica/runtime/contract'
import type { z } from 'zod'
import { toEngineError } from '../errors'

type PluginInfoValue = z.infer<typeof PluginInfo>
type MarketplaceEntryValue = z.infer<typeof MarketplaceEntry>
type PluginMarketplaceInfoValue = z.infer<typeof PluginMarketplaceInfo>

export interface PluginsPortDeps {
  readonly cwd: string
  readonly logger: Logger
}

export interface PluginManifestFacts {
  readonly name?: string
  readonly version?: string
  readonly description?: string
}

const OMP_DISCOVERY_KEYWORDS = ['omp-plugin', 'omp-extension', 'omp-package', 'oh-my-pi-plugin'] as const
const OMP_DISCOVERY_TTL_MS = 10 * 60 * 1000
const OMP_DISCOVERY_PAGE_SIZE = 250
const NPM_REGISTRY_URL = 'https://registry.npmjs.org'

export interface DiscoveredOmpPlugin {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
}

interface NpmSearchResult {
  readonly objects?: readonly { readonly package?: NpmSearchPackage }[]
}

interface NpmSearchPackage {
  readonly name?: unknown
  readonly version?: unknown
  readonly description?: unknown
  readonly keywords?: unknown
}

let discoveryCache: { readonly at: number; readonly rows: readonly DiscoveredOmpPlugin[] } | null = null

function packageKeywords(pkg: NpmSearchPackage): readonly string[] {
  return Array.isArray(pkg.keywords)
    ? pkg.keywords.filter((keyword): keyword is string => typeof keyword === 'string')
    : []
}

function isOmpPlugin(pkg: NpmSearchPackage): boolean {
  return packageKeywords(pkg).some((keyword) => (OMP_DISCOVERY_KEYWORDS as readonly string[]).includes(keyword))
}

function displayNameOf(id: string): string {
  const slash = id.indexOf('/')
  return id.startsWith('@') && slash > 0 ? id.slice(slash + 1) : id
}

function toDiscovered(id: string, pkg: NpmSearchPackage): DiscoveredOmpPlugin {
  return {
    id,
    name: displayNameOf(id),
    version: typeof pkg.version === 'string' ? pkg.version : '',
    description: typeof pkg.description === 'string' ? pkg.description : '',
  }
}

function discoverRowsOf(result: NpmSearchResult, seen: Set<string>): DiscoveredOmpPlugin[] {
  const rows: DiscoveredOmpPlugin[] = []
  for (const object of result.objects ?? []) {
    const pkg = object.package
    if (pkg === undefined) continue
    if (typeof pkg.name !== 'string' || pkg.name === '') continue
    if (seen.has(pkg.name) || !isOmpPlugin(pkg)) continue
    seen.add(pkg.name)
    rows.push(toDiscovered(pkg.name, pkg))
  }
  return rows
}

async function askNpmSearch(base: string, keyword: string): Promise<NpmSearchResult> {
  const query = `keywords:${keyword}`
  const url = `${base}/-/v1/search?text=${encodeURIComponent(query)}&size=${OMP_DISCOVERY_PAGE_SIZE}`
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error(`npm registry responded ${String(response.status)}`)
  return (await response.json()) as NpmSearchResult
}

export async function searchOmpPlugins(registryUrl: string = NPM_REGISTRY_URL): Promise<DiscoveredOmpPlugin[]> {
  const base = registryUrl.replace(/\/+$/, '')
  const settled = await Promise.allSettled(OMP_DISCOVERY_KEYWORDS.map((keyword) => askNpmSearch(base, keyword)))
  const rows: DiscoveredOmpPlugin[] = []
  const seen = new Set<string>()
  let failure: unknown = null
  for (const result of settled) {
    if (result.status === 'rejected') {
      failure = result.reason
      continue
    }
    rows.push(...discoverRowsOf(result.value, seen))
  }
  if (rows.length === 0 && failure !== null) throw failure
  return rows
}

export function npmPluginInfo(plugin: InstalledPlugin): PluginInfoValue {
  return {
    id: plugin.name,
    name: plugin.manifest.name ?? plugin.name,
    version: plugin.version,
    description: plugin.manifest.description ?? '',
    enabled: plugin.enabled,
    source: plugin.path,
  }
}

export function marketplacePluginInfo(
  id: string,
  entry: InstalledPluginEntry,
  manifest: PluginManifestFacts,
): PluginInfoValue {
  return {
    id,
    name: manifest.name ?? parsePluginId(id)?.name ?? id,
    version: entry.version === '' ? (manifest.version ?? '') : entry.version,
    description: manifest.description ?? '',
    enabled: entry.enabled !== false,
    source: entry.installPath,
  }
}

export function marketplaceInfoOf(entry: MarketplaceRegistryEntry): PluginMarketplaceInfoValue {
  return { name: entry.name, sourceType: entry.sourceType, sourceUri: entry.sourceUri, updatedAt: entry.updatedAt }
}

export async function manifestFactsAt(dir: string): Promise<PluginManifestFacts> {
  const raw = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8')) as {
    readonly name?: unknown
    readonly version?: unknown
    readonly description?: unknown
    readonly omp?: { readonly description?: unknown }
    readonly pi?: { readonly description?: unknown }
  }
  const description = (raw.omp ?? raw.pi)?.description ?? raw.description
  return {
    ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
    ...(typeof raw.version === 'string' ? { version: raw.version } : {}),
    ...(typeof description === 'string' ? { description } : {}),
  }
}

export class OmpPluginsPort implements PluginsPort {
  constructor(private readonly d: PluginsPortDeps) {}

  async list(): Promise<PluginInfoValue[]> {
    try {
      const [npm, summaries] = await Promise.all([
        this.#manager().list(),
        (await this.#marketplace()).listInstalledPlugins(),
      ])
      const rows: PluginInfoValue[] = npm.map((plugin) => npmPluginInfo(plugin))
      for (const summary of summaries) {
        if (summary.shadowedBy === 'project') continue
        const entry = summary.entries[0]
        if (entry === undefined) continue
        rows.push(marketplacePluginInfo(summary.id, entry, await manifestFactsAt(entry.installPath)))
      }
      return rows
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async marketplace(query: string | null): Promise<MarketplaceEntryValue[]> {
    try {
      const manager = await this.#marketplace()
      const needle = query === null ? null : query.trim().toLowerCase()
      const registry = await readMarketplacesRegistry(getMarketplacesRegistryPath())
      const installed = new Set((await manager.listInstalledPlugins()).map((summary) => summary.id))
      const rows: MarketplaceEntryValue[] = []
      for (const registered of registry.marketplaces) {
        for (const plugin of await this.#catalogOf(manager, registered.name)) {
          if (needle !== null && !plugin.name.toLowerCase().includes(needle)) continue
          const id = `${plugin.name}@${registered.name}`
          rows.push({
            id,
            name: plugin.name,
            version: plugin.version ?? '',
            description: plugin.description ?? '',
            installed: installed.has(id),
          })
        }
      }
      return rows
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async marketplaces(): Promise<PluginMarketplaceInfoValue[]> {
    try {
      const registry = await readMarketplacesRegistry(getMarketplacesRegistryPath())
      return registry.marketplaces.map((entry) => marketplaceInfoOf(entry))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async discover(refresh: boolean): Promise<MarketplaceEntryValue[]> {
    try {
      const now = Date.now()
      if (refresh || discoveryCache === null || now - discoveryCache.at >= OMP_DISCOVERY_TTL_MS) {
        discoveryCache = { at: now, rows: await searchOmpPlugins() }
      }
      const installed = new Set((await this.#manager().list()).map((plugin) => plugin.name))
      return discoveryCache.rows.map((row) => ({ ...row, installed: installed.has(row.id) }))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async addMarketplace(source: string): Promise<PluginMarketplaceInfoValue> {
    try {
      return marketplaceInfoOf(await (await this.#marketplace()).addMarketplace(source))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async refreshMarketplace(name: string): Promise<PluginMarketplaceInfoValue> {
    try {
      const registry = await readMarketplacesRegistry(getMarketplacesRegistryPath())
      if (!registry.marketplaces.some((entry) => entry.name === name)) {
        throw new AppError(SystemErrorCode.notFound, `没有这个插件市场：${name}`)
      }
      return marketplaceInfoOf(await (await this.#marketplace()).updateMarketplace(name))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async install(id: string): Promise<PluginInfoValue> {
    try {
      const parsed = parsePluginId(id)
      if (parsed === null) {
        const installed = await this.#manager().install(id)
        clearPluginRootsAndCaches()
        return npmPluginInfo(installed)
      }
      const registry = await readMarketplacesRegistry(getMarketplacesRegistryPath())
      if (!registry.marketplaces.some((entry) => entry.name === parsed.marketplace)) {
        throw new AppError(SystemErrorCode.invalidParams, `插件 id 必须是 name@marketplace：${id}`)
      }
      await (await this.#marketplace()).installPlugin(parsed.name, parsed.marketplace)
      const installed = (await this.list()).find((plugin) => plugin.id === id)
      if (installed === undefined) {
        throw new AppError(SystemErrorCode.internal, `插件装完却不在清单里：${id}`)
      }
      return installed
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async uninstall(id: string): Promise<void> {
    try {
      if ((await this.#originOf(id)) === 'marketplace') {
        await (await this.#marketplace()).uninstallPlugin(id)
        return
      }
      await this.#manager().uninstall(id)
      // npm 路径不经过 MarketplaceManager 的缓存清理，这里主动失效，新建会话才读到卸载结果。
      clearPluginRootsAndCaches()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    try {
      if ((await this.#originOf(id)) === 'marketplace') {
        await (await this.#marketplace()).setPluginEnabled(id, enabled)
        return
      }
      await this.#manager().setEnabled(id, enabled)
      clearPluginRootsAndCaches()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async #originOf(id: string): Promise<'marketplace' | 'npm'> {
    const owned = (await (await this.#marketplace()).listInstalledPlugins()).some((summary) => summary.id === id)
    if (owned) return 'marketplace'
    const npm = await this.#manager().list()
    if (!npm.some((plugin) => plugin.name === id)) {
      throw new AppError(SystemErrorCode.notFound, `没有这个插件：${id}`)
    }
    return 'npm'
  }

  async #catalogOf(manager: MarketplaceManager, name: string): Promise<readonly MarketplacePluginEntry[]> {
    try {
      return await manager.listAvailablePlugins(name)
    } catch (error) {
      this.d.logger.warn('plugin marketplace catalog read failed', { marketplace: name, error: String(error) })
      return []
    }
  }

  #manager(): PluginManager {
    return new PluginManager(this.d.cwd)
  }

  async #marketplace(): Promise<MarketplaceManager> {
    const projectInstalledRegistryPath = await resolveOrDefaultProjectRegistryPath(this.d.cwd)
    return new MarketplaceManager({
      marketplacesRegistryPath: getMarketplacesRegistryPath(),
      installedRegistryPath: getInstalledPluginsRegistryPath(),
      ...(projectInstalledRegistryPath === undefined ? {} : { projectInstalledRegistryPath }),
      marketplacesCacheDir: getMarketplacesCacheDir(),
      pluginsCacheDir: getPluginsCacheDir(),
      clearPluginRootsCache: clearPluginRootsAndCaches,
    })
  }
}
