import { readFile } from 'node:fs/promises'
import { AppError, errorMessageOf, isAppError } from '@poietica/foundation'
import { extensionsErrors, type HostPluginInfo } from '../../contract'
import { installHostPlugin, manifestFileOf, setHostPluginEnabled, uninstallHostPlugin } from './installer'
import { HOST_PLUGIN_API_VERSION, type HostPluginManifest, parseHostPluginManifest } from './manifest'
import { type HostPluginRecord, readHostPluginRegistry, recordOf } from './registry'

export interface HostPluginServiceDeps {
  readonly pluginsDir: string
  readonly registryFile: string
  readonly now: () => string
}

export class HostPluginService {
  constructor(private readonly d: HostPluginServiceDeps) {}

  async list(): Promise<HostPluginInfo[]> {
    const registry = await readHostPluginRegistry(this.d.registryFile)
    const rows: HostPluginInfo[] = []
    for (const record of registry.plugins) rows.push(await infoOf(record))
    return rows
  }

  async manifestOf(pluginId: string): Promise<{ record: HostPluginRecord; manifest: HostPluginManifest }> {
    const registry = await readHostPluginRegistry(this.d.registryFile)
    const record = recordOf(registry, pluginId)
    if (record === undefined) {
      throw new AppError(extensionsErrors.host_plugin_not_found, `没有这个 Host 插件：${pluginId}`)
    }
    const manifest = parseHostPluginManifest(JSON.parse(await readFile(manifestFileOf(record.installPath), 'utf8')))
    return { record, manifest }
  }

  async install(source: string): Promise<HostPluginInfo> {
    const record = await installHostPlugin({
      sourceDir: source,
      pluginsDir: this.d.pluginsDir,
      registryFile: this.d.registryFile,
      now: this.d.now,
    }).catch(installFailure)
    return infoOf(record)
  }

  async uninstall(pluginId: string): Promise<void> {
    await uninstallHostPlugin({
      pluginsDir: this.d.pluginsDir,
      registryFile: this.d.registryFile,
      pluginId,
    }).catch(installFailure)
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<void> {
    await setHostPluginEnabled({
      pluginsDir: this.d.pluginsDir,
      registryFile: this.d.registryFile,
      pluginId,
      enabled,
      now: this.d.now,
    }).catch(installFailure)
  }
}

function installFailure(error: unknown): never {
  if (isAppError(error)) throw error
  throw new AppError(extensionsErrors.host_plugin_install_failed, errorMessageOf(error))
}

async function infoOf(record: HostPluginRecord): Promise<HostPluginInfo> {
  try {
    const manifest = parseHostPluginManifest(JSON.parse(await readFile(manifestFileOf(record.installPath), 'utf8')))
    return {
      id: record.id,
      name: manifest.name,
      version: manifest.version,
      apiVersion: manifest.apiVersion,
      description: manifest.description,
      publisher: manifest.publisher,
      enabled: record.enabled,
      status: record.enabled ? 'installed' : 'disabled',
      tools: manifest.tools.map((tool) => tool.name),
      commands: manifest.commands.map((command) => command.name),
      events: [...manifest.events],
      source: record.source,
      error: null,
    }
  } catch (error) {
    return {
      id: record.id,
      name: record.id,
      version: record.version,
      apiVersion: HOST_PLUGIN_API_VERSION,
      description: '',
      publisher: '',
      enabled: record.enabled,
      status: 'failed',
      tools: [],
      commands: [],
      events: [],
      source: record.source,
      error: errorMessageOf(error),
    }
  }
}
