import { readFile } from 'node:fs/promises'
import { AppError, errorMessageOf, isAppError } from '@poietica/foundation'
import { extensionsErrors, type HostPluginInfo, type HostSettingsField } from '../../contract'
import { normalizeSettings, settingsFieldsOf } from '../../contract/settings-schema'
import {
  commitHostPlugin,
  discardHostPlugin,
  hostPluginDataDirOf,
  manifestFileOf,
  rollbackHostPlugin,
  type StagedHostPlugin,
  setHostPluginEnabled,
  stageHostPlugin,
  uninstallHostPlugin,
} from './installer'
import { HOST_PLUGIN_API_VERSION, type HostPluginManifest, parseHostPluginManifest } from './manifest'
import { type HostPluginRecord, readHostPluginRegistry, recordOf } from './registry'
import { readHostPluginSettings, writeHostPluginSettings } from './settings'

export interface HostPluginServiceDeps {
  readonly pluginsDir: string
  readonly registryFile: string
  readonly settingsFile: string
  readonly now: () => string
}

export interface HostPluginSettingsView {
  readonly settings: Record<string, unknown>
  readonly fields: readonly HostSettingsField[]
}

export interface HostPluginManifestView {
  readonly record: HostPluginRecord
  readonly manifest: HostPluginManifest
}

export class HostPluginService {
  constructor(private readonly d: HostPluginServiceDeps) {}

  async list(): Promise<HostPluginInfo[]> {
    const registry = await readHostPluginRegistry(this.d.registryFile)
    const rows: HostPluginInfo[] = []
    for (const record of registry.plugins) rows.push(await infoOf(record))
    return rows
  }

  async manifestOf(pluginId: string): Promise<HostPluginManifestView> {
    const registry = await readHostPluginRegistry(this.d.registryFile)
    const record = recordOf(registry, pluginId)
    if (record === undefined) {
      throw new AppError(extensionsErrors.host_plugin_not_found, `没有这个 Host 插件：${pluginId}`)
    }
    const manifest = parseHostPluginManifest(JSON.parse(await readFile(manifestFileOf(record.installPath), 'utf8')))
    return { record, manifest }
  }

  async stage(source: string): Promise<StagedHostPlugin> {
    return stageHostPlugin({
      sourceDir: source,
      pluginsDir: this.d.pluginsDir,
      registryFile: this.d.registryFile,
      now: this.d.now,
    }).catch(installFailure)
  }

  async commit(staged: StagedHostPlugin): Promise<HostPluginRecord> {
    return commitHostPlugin({
      pluginsDir: this.d.pluginsDir,
      registryFile: this.d.registryFile,
      staged,
    }).catch(installFailure)
  }

  async discard(staged: StagedHostPlugin): Promise<void> {
    await discardHostPlugin({ pluginsDir: this.d.pluginsDir, staged })
  }

  async rollback(pluginId: string): Promise<HostPluginManifestView> {
    await rollbackHostPlugin({
      pluginsDir: this.d.pluginsDir,
      registryFile: this.d.registryFile,
      pluginId,
      now: this.d.now,
    }).catch(installFailure)
    return this.manifestOf(pluginId)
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

  async settingsOf(pluginId: string): Promise<HostPluginSettingsView> {
    const { manifest } = await this.manifestOf(pluginId)
    const settings = await readHostPluginSettings(this.d.settingsFile, pluginId)
    return { settings: { ...settings }, fields: settingsFieldsOf(manifest.settingsSchema) }
  }

  async settingsValues(pluginId: string): Promise<Record<string, unknown>> {
    return { ...(await readHostPluginSettings(this.d.settingsFile, pluginId)) }
  }

  async saveSettings(pluginId: string, values: Readonly<Record<string, unknown>>): Promise<void> {
    const { manifest } = await this.manifestOf(pluginId)
    const settings = normalizeSettings(manifest.settingsSchema, values)
    await writeHostPluginSettings(this.d.settingsFile, pluginId, settings)
  }

  dataDirOf(pluginId: string): string {
    return hostPluginDataDirOf(this.d.pluginsDir, pluginId)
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
      hasSettings: manifest.settingsSchema !== null,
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
      hasSettings: false,
      source: record.source,
      error: errorMessageOf(error),
    }
  }
}
