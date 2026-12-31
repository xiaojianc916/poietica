import { createHash } from 'node:crypto'
import path from 'node:path'
import type { AgentToolRegistry } from '@poietica/core-kernel'
import { AppError, type Disposable, errorMessageOf, type Logger } from '@poietica/foundation'
import type { EngineToolContext, EngineToolResult, EngineToolSpec } from '@poietica/runtime/contract'
import { z } from 'zod'
import { extensionsErrors, type HostPluginInfo } from '../../contract'
import type { HostPluginManifest, HostPluginTool, HostToolClassification } from './manifest'
import type { HostPluginService } from './service'
import { HostPluginWorkerClient } from './worker-client'

export interface HostPluginManagerDeps {
  readonly service: HostPluginService
  readonly tools: AgentToolRegistry
  readonly logger: Logger
  readonly readyTimeoutMs?: number
  readonly launch: (pluginId: string, apiVersion: number, entryPath: string) => readonly string[]
}

interface RunningPlugin {
  readonly client: HostPluginWorkerClient
  readonly manifest: HostPluginManifest
  readonly registrations: readonly Disposable[]
}

interface RuntimeState {
  readonly state: 'starting' | 'active' | 'failed'
  readonly error: string | null
}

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
    const installed = await this.d.service.install(source)
    return (await this.list()).find((plugin) => plugin.id === installed.id) ?? installed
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

  async #start(pluginId: string): Promise<void> {
    const { record, manifest } = await this.d.service.manifestOf(pluginId)
    await this.#stop(pluginId)
    const generation = (this.#generations.get(pluginId) ?? 0) + 1
    this.#generations.set(pluginId, generation)
    this.#runtime.set(pluginId, { state: 'starting', error: null })
    const entryPath = path.join(record.installPath, manifest.entry)
    const client = new HostPluginWorkerClient({
      pluginId,
      apiVersion: manifest.apiVersion,
      entryPath,
      launch: this.d.launch(pluginId, manifest.apiVersion, entryPath),
      logger: this.d.logger,
      events: manifest.events,
      ...(this.d.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: this.d.readyTimeoutMs }),
      onState: (status) => {
        if (generation !== this.#generations.get(pluginId)) return
        if (status.state === 'active') this.#runtime.set(pluginId, { state: 'active', error: null })
        else if (status.state === 'failed') this.#runtime.set(pluginId, { state: 'failed', error: status.error })
        else this.#runtime.set(pluginId, { state: 'starting', error: null })
      },
      onLog: (log) => this.d.logger.debug('host plugin log', { pluginId, ...log }),
    })
    try {
      await client.start()
    } catch (error) {
      this.#runtime.set(pluginId, { state: 'failed', error: errorMessageOf(error) })
      await client.stop('启动失败').catch(() => undefined)
      throw error
    }
    if (this.#closed || generation !== this.#generations.get(pluginId)) {
      await client.stop('启动已取消')
      return
    }
    const registrations = this.#registerTools(manifest, client)
    this.#running.set(pluginId, { client, manifest, registrations })
    this.#runtime.set(pluginId, { state: 'active', error: null })
  }

  async #stop(pluginId: string): Promise<void> {
    this.#generations.set(pluginId, (this.#generations.get(pluginId) ?? 0) + 1)
    this.#runtime.delete(pluginId)
    const running = this.#running.get(pluginId)
    if (running === undefined) return
    this.#running.delete(pluginId)
    for (const registration of running.registrations) registration.dispose()
    await running.client.stop('停用').catch((error: unknown) => {
      this.d.logger.warn('host plugin stop failed', { pluginId, error: errorMessageOf(error) })
    })
  }

  #registerTools(manifest: HostPluginManifest, client: HostPluginWorkerClient): Disposable[] {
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
