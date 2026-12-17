import {
  clearPluginRootsAndCaches,
  resolveOrDefaultProjectRegistryPath,
} from '@oh-my-pi/pi-coding-agent/discovery/helpers'
import { PluginManager } from '@oh-my-pi/pi-coding-agent/extensibility/plugins'
import {
  getInstalledPluginsRegistryPath,
  getMarketplacesCacheDir,
  getMarketplacesRegistryPath,
  getPluginsCacheDir,
  MarketplaceManager,
  parsePluginId,
} from '@oh-my-pi/pi-coding-agent/extensibility/plugins/marketplace'
import { AppError, type Logger, SystemErrorCode } from '@poietica/foundation'
import type { MarketplaceEntry, PluginInfo, PluginsPort } from '@poietica/runtime-protocol'
import type { z } from 'zod'
import { toEngineError } from '../errors'

export interface PluginsPortDeps {
  readonly cwd: string
  readonly logger: Logger
}

export class OmpPluginsPort implements PluginsPort {
  constructor(private readonly d: PluginsPortDeps) {}

  async list(): Promise<z.infer<typeof PluginInfo>[]> {
    try {
      const installed = await this.#manager().list()
      return installed.map((plugin) => ({
        id: plugin.name,
        name: plugin.manifest.name ?? plugin.name,
        version: plugin.version,
        description: plugin.manifest.description ?? '',
        enabled: plugin.enabled,
        source: plugin.path,
      }))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async marketplace(query: string | null): Promise<z.infer<typeof MarketplaceEntry>[]> {
    try {
      const manager = await this.#marketplace()
      const [available, installed] = await Promise.all([manager.listAvailablePlugins(), manager.listInstalledPlugins()])
      const owned = new Set(installed.map((row) => row.id))
      const needle = query === null ? null : query.trim().toLowerCase()
      return available
        .filter((entry) => needle === null || entry.name.toLowerCase().includes(needle))
        .map((entry) => ({
          id: entry.name,
          name: entry.name,
          version: entry.version ?? '',
          description: entry.description ?? '',
          installed: owned.has(entry.name),
        }))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async install(id: string): Promise<z.infer<typeof PluginInfo>> {
    try {
      const parsed = parsePluginId(id)
      if (parsed === null) {
        throw new AppError(SystemErrorCode.invalidParams, `插件 id 必须是 name@marketplace：${id}`)
      }
      const manager = await this.#marketplace()
      await manager.installPlugin(parsed.name, parsed.marketplace)
      const installed = (await this.list()).find((plugin) => plugin.id === parsed.name)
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
      await this.#requireInstalled(id)
      const manager = await this.#marketplace()
      const owned = (await manager.listInstalledPlugins()).find((row) => row.id === id)
      if (owned !== undefined) {
        await manager.uninstallPlugin(id)
        return
      }
      await this.#manager().uninstall(id)
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    try {
      await this.#requireInstalled(id)
      const manager = await this.#marketplace()
      const owned = (await manager.listInstalledPlugins()).find((row) => row.id === id)
      if (owned !== undefined) {
        await manager.setPluginEnabled(id, enabled)
        return
      }
      await this.#manager().setEnabled(id, enabled)
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async #requireInstalled(id: string): Promise<void> {
    const known = (await this.list()).some((plugin) => plugin.id === id)
    if (!known) throw new AppError(SystemErrorCode.notFound, `没有这个插件：${id}`)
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
