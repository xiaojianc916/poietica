import { createHash } from 'node:crypto'
import path from 'node:path'
import type { AgentToolRegistry } from '@poietica/core-kernel'
import { AppError, type Disposable, errorMessageOf, type Logger } from '@poietica/foundation'
import type { EngineToolContext, EngineToolResult, EngineToolSpec } from '@poietica/runtime/contract'
import { z } from 'zod'
import { extensionsErrors, type HostPluginInfo } from '../../contract'
import type { HostPluginManifest, HostPluginTool, HostToolClassification } from './manifest'
import type { HostPluginRecord } from './registry'
import type { HostPluginService, HostPluginSettingsView } from './service'
import { HostPluginWorkerClient } from './worker-client'

export interface HostPluginManagerDeps {
  readonly service: HostPluginService
  readonly tools: AgentToolRegistry
  readonly logger: Logger
  readonly readyTimeoutMs?: number
  readonly drainTimeoutMs?: number
  readonly launch: (pluginId: string, apiVersion: number, entryPath: string) => readonly string[]
}

interface RunningPlugin {
  readonly client: HostPluginWorkerClient
  readonly manifest: HostPluginManifest
  readonly registrations: readonly Disposable[]
}

interface RuntimeState {
  readonly state: 'starting' | 'reloading' | 'active' | 'failed'
  readonly error: string | null
}

const DEFAULT_DRAIN_TIMEOUT_MS = 5_000

const APPROVAL: Readonly<Record<HostToolClassification, EngineToolSpec['approval']>> = {
  read: 'read',
  write: 'write',
  exec: 'exec',
  ask: 'exec',
}

export function hostToolAliasOf(pluginId: string, toolName: string): string {
  const base = `host_${`${pluginId}_${toolName}`.replace(/[^a-z0-9_]/gi, '_').toLowerCase()}`
  if (base.length <= 64) return base
  const digest = createHash('sha1').update(base).digest('hex').slice(0, 8)
  return `${base.slice(0, 55)}_${digest}`
}

function parametersOf(inputSchema: Readonly<Record<string, unknown>>): z.ZodType {
  try {
    return z.fromJSONSchema(inputSchema as never)
  } catch {
    return z.record(z.string(), z.unknown())
  }
}

export class HostPluginManager {
  readonly #running = new Map<string, RunningPlugin>()
  readonly #runtime = new Map<string, RuntimeState>()
  readonly #generations = new Map<string, number>()
  #closed = false

  constructor(private readonly d: HostPluginManagerDeps) {}

  async list(): Promise<HostPluginInfo[]> {
    const rows = await this.d.service.list()
    return rows.map((row) => {
      const runtime = this.#runtime.get(row.id)
      return runtime === undefined ? row : { ...row, status: runtime.state, error: runtime.error }
    })
  }

  async install(source: string): Promise<HostPluginInfo> {
    const staged = await this.d.service.stage(source)
    const pluginId = staged.record.id
    if (!staged.record.enabled) {
      await this.d.service.commit(staged)
      return this.#infoOf(pluginId)
    }
    try {
      await this.#activate(pluginId, staged.record, staged.manifest, async () => {
        await this.d.service.commit(staged)
      })
    } catch (error) {
      await this.d.service.discard(staged).catch((failure: unknown) => {
        this.d.logger.warn('host plugin discard failed', { pluginId, error: errorMessageOf(failure) })
      })
      const active = staged.previousRecord?.version ?? '原有版本'
      throw new AppError(
        extensionsErrors.host_plugin_update_failed,
        `新版本启动失败，继续使用 ${active}：${errorMessageOf(error)}`,
      )
    }
    return this.#infoOf(pluginId)
  }

  async reload(pluginId: string): Promise<HostPluginInfo> {
    const { record } = await this.d.service.manifestOf(pluginId)
    if (!record.enabled) throw new AppError(extensionsErrors.host_plugin_disabled, `插件已停用：${pluginId}`)
    await this.#start(pluginId)
    return this.#infoOf(pluginId)
  }

  publish(name: string, payload: unknown): void {
    for (const running of this.#running.values()) {
      if (!running.manifest.events.includes(name)) continue
      try {
        running.client.publish({ name, payload })
      } catch (error) {
        this.d.logger.warn('host plugin event publish failed', {
          pluginId: running.manifest.id,
          event: name,
          error: errorMessageOf(error),
        })
      }
    }
  }

  async settings(pluginId: string): Promise<HostPluginSettingsView> {
    return this.d.service.settingsOf(pluginId)
  }

  async setSettings(pluginId: string, values: Readonly<Record<string, unknown>>): Promise<HostPluginInfo> {
    await this.d.service.saveSettings(pluginId, values)
    const { record, manifest } = await this.d.service.manifestOf(pluginId)
    if (record.enabled) await this.#activate(pluginId, record, manifest)
    return this.#infoOf(pluginId)
  }

  async uninstall(pluginId: string): Promise<void> {
    await this.#stop(pluginId)
    await this.d.service.uninstall(pluginId)
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<void> {
    await this.d.service.setEnabled(pluginId, enabled)
    if (enabled) {
      await this.#start(pluginId)
      return
    }
    await this.#stop(pluginId)
  }

  async startEnabled(): Promise<void> {
    for (const plugin of await this.d.service.list()) {
      if (!plugin.enabled || this.#closed) continue
      await this.#start(plugin.id).catch((error: unknown) => {
        this.d.logger.warn('host plugin start failed', { pluginId: plugin.id, error: errorMessageOf(error) })
      })
    }
  }

  async dispose(): Promise<void> {
    this.#closed = true
    for (const pluginId of [...this.#running.keys()]) await this.#stop(pluginId)
  }

  async #infoOf(pluginId: string): Promise<HostPluginInfo> {
    const rows = await this.list()
    const found = rows.find((row) => row.id === pluginId)
    if (found === undefined) {
      throw new AppError(extensionsErrors.host_plugin_not_found, `没有这个 Host 插件：${pluginId}`)
    }
    return found
  }

  async #start(pluginId: string): Promise<void> {
    const { record, manifest } = await this.d.service.manifestOf(pluginId)
    try {
      await this.#activate(pluginId, record, manifest)
    } catch (error) {
      if (record.previous === null) throw error
      await this.#rollback(pluginId, record.version, error)
    }
  }

  async #rollback(pluginId: string, failedVersion: string, cause: unknown): Promise<void> {
    const reverted = await this.d.service.rollback(pluginId)
    this.d.logger.warn('host plugin rollback', {
      pluginId,
      failedVersion,
      fallbackVersion: reverted.record.version,
      error: errorMessageOf(cause),
    })
    await this.#activate(pluginId, reverted.record, reverted.manifest)
  }

  async #activate(
    pluginId: string,
    record: HostPluginRecord,
    manifest: HostPluginManifest,
    commit?: () => Promise<void>,
  ): Promise<void> {
    const previous = this.#running.get(pluginId)
    const generation = (this.#generations.get(pluginId) ?? 0) + 1
    this.#generations.set(pluginId, generation)
    this.#runtime.set(pluginId, { state: previous === undefined ? 'starting' : 'reloading', error: null })
    const settings = await this.d.service.settingsValues(pluginId)
    const client = this.#clientOf(record, manifest, generation, settings)
    try {
      await client.start()
      if (commit !== undefined) await commit()
    } catch (error) {
      await client.stop('启动失败').catch(() => undefined)
      if (generation === this.#generations.get(pluginId)) {
        this.#runtime.set(
          pluginId,
          previous === undefined
            ? { state: 'failed', error: errorMessageOf(error) }
            : { state: 'active', error: null },
        )
      }
      throw error
    }
    if (this.#closed || generation !== this.#generations.get(pluginId)) {
      await client.stop('启动已取消')
      return
    }
    if (previous !== undefined) await this.#drain(pluginId, previous)
    const registrations = this.#registerTools(manifest)
    this.#running.set(pluginId, { client, manifest, registrations })
    this.#runtime.set(pluginId, { state: 'active', error: null })
  }

  async #drain(pluginId: string, previous: RunningPlugin): Promise<void> {
    this.#running.delete(pluginId)
    for (const registration of previous.registrations) registration.dispose()
    const drained = await previous.client.drain(this.d.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS)
    if (!drained) this.d.logger.warn('host plugin drain timeout', { pluginId })
    await previous.client.stop('切换新版本').catch((error: unknown) => {
      this.d.logger.warn('host plugin stop failed', { pluginId, error: errorMessageOf(error) })
    })
  }

  async #stop(pluginId: string): Promise<void> {
    this.#generations.set(pluginId, (this.#generations.get(pluginId) ?? 0) + 1)
    this.#runtime.delete(pluginId)
    const running = this.#running.get(pluginId)
    if (running === undefined) return
    this.#running.delete(pluginId)
    for (const registration of running.registrations) registration.dispose()
    await running.client.drain(this.d.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS)
    await running.client.stop('停用').catch((error: unknown) => {
      this.d.logger.warn('host plugin stop failed', { pluginId, error: errorMessageOf(error) })
    })
  }

  #clientOf(
    record: HostPluginRecord,
    manifest: HostPluginManifest,
    generation: number,
    settings: Readonly<Record<string, unknown>>,
  ): HostPluginWorkerClient {
    const entryPath = path.join(record.installPath, manifest.entry)
    return new HostPluginWorkerClient({
      pluginId: record.id,
      apiVersion: manifest.apiVersion,
      entryPath,
      dataDir: this.d.service.dataDirOf(record.id),
      launch: this.d.launch(record.id, manifest.apiVersion, entryPath),
      logger: this.d.logger,
      events: manifest.events,
      settings,
      ...(this.d.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: this.d.readyTimeoutMs }),
      onState: (status) => {
        if (generation !== this.#generations.get(record.id) || this.#closed) return
        if (status.state === 'active') this.#runtime.set(record.id, { state: 'active', error: null })
        else if (status.state === 'failed') this.#runtime.set(record.id, { state: 'failed', error: status.error })
        else this.#runtime.set(record.id, { state: 'starting', error: null })
      },
      onLog: (log) => this.d.logger.debug('host plugin log', { pluginId: record.id, ...log }),
    })
  }

  #registerTools(manifest: HostPluginManifest): Disposable[] {
    const registrations: Disposable[] = []
    for (const tool of manifest.tools) {
      try {
        registrations.push(
          this.d.tools.registerDynamic({
            name: hostToolAliasOf(manifest.id, tool.name),
            label: `${manifest.name} / ${tool.name}`,
            description: tool.description,
            parameters: parametersOf(tool.inputSchema),
            parametersJsonSchema: tool.inputSchema,
            approval: APPROVAL[tool.classification],
            execute: (input, ctx) => this.#execute(manifest.id, tool, input, ctx),
          }),
        )
      } catch (error) {
        this.d.logger.warn('host plugin tool registration failed', {
          pluginId: manifest.id,
          tool: tool.name,
          error: errorMessageOf(error),
        })
      }
    }
    return registrations
  }

  async #execute(
    pluginId: string,
    tool: HostPluginTool,
    input: unknown,
    ctx: EngineToolContext,
  ): Promise<EngineToolResult> {
    const running = this.#running.get(pluginId)
    if (running === undefined || !running.manifest.tools.some((entry) => entry.name === tool.name)) {
      throw new AppError(extensionsErrors.host_plugin_disabled, `插件已停用：${pluginId}`)
    }
    const result = await running.client.executeTool({
      toolName: tool.name,
      input,
      sessionKey: ctx.sessionKey,
      workspaceRoot: ctx.cwd,
      timeoutMs: tool.timeoutMs,
      signal: ctx.signal,
    })
    return {
      text: result.text,
      ...(result.details === undefined ? {} : { details: result.details }),
      ...(result.isError === undefined ? {} : { isError: result.isError }),
    }
  }
}
