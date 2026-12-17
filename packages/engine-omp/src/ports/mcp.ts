import path from 'node:path'
import { loadAllMCPConfigs } from '@oh-my-pi/pi-coding-agent/mcp/config'
import {
  addMCPServer,
  readMCPConfigFile,
  removeMCPServer,
  setServerDisabled,
  updateMCPServer,
  validateServerName,
} from '@oh-my-pi/pi-coding-agent/mcp/config-writer'
import { AppError, Emitter, type Logger, SystemErrorCode } from '@poietica/foundation'
import type { McpCatalogEntry, McpPort, McpServerInfo, McpStatus } from '@poietica/runtime-protocol'
import type { z } from 'zod'
import { toEngineError } from '../errors'
import type { OmpMcpManager } from '../omp-context'

const MCP_CONFIG_NAME = 'mcp.json'

const NAME_HINT = '只能包含字母、数字、连字符、下划线、点与冒号，词之间只允许一个空格，最长 100 个字符'

export interface McpPortDeps {
  readonly ompAgentDir: string
  /** 各工作区共享的 MCP manager（omp 知识 #22）：服务器归工作区，不再归某个会话 */
  readonly managers: () => Iterable<OmpMcpManager>
  readonly logger: Logger
  readonly onConfigChanged?: () => void
}

export class OmpMcpPort implements McpPort {
  readonly #change = new Emitter<z.infer<typeof McpStatus>[]>()
  readonly onDidChangeStatus = this.#change.event

  constructor(private readonly d: McpPortDeps) {}

  async list(): Promise<z.infer<typeof McpServerInfo>[]> {
    try {
      const loaded = await loadAllMCPConfigs(process.cwd())
      const rows = new Map<string, z.infer<typeof McpServerInfo>>()
      for (const [name, config] of Object.entries(loaded.configs)) {
        rows.set(name, {
          name,
          transport: transportOf(config),
          enabled: config.enabled !== false,
          config: { ...(config as unknown as Record<string, unknown>) },
        })
      }
      const file = await readMCPConfigFile(this.#configFile())
      const disabled = new Set(file.disabledServers ?? [])
      for (const [name, config] of Object.entries(file.mcpServers ?? {})) {
        if (!disabled.has(name) || rows.has(name)) continue
        rows.set(name, {
          name,
          transport: transportOf(config),
          enabled: false,
          config: { ...(config as unknown as Record<string, unknown>) },
        })
      }
      return [...rows.values()].sort((left, right) => left.name.localeCompare(right.name))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async upsert(server: z.infer<typeof McpServerInfo>): Promise<void> {
    try {
      const nameProblem = validateServerName(server.name)
      if (nameProblem !== undefined) {
        throw new AppError(SystemErrorCode.invalidParams, `MCP 服务器名称不合法：${NAME_HINT}`, { omp: nameProblem })
      }
      const file = this.#configFile()
      const config = mcpConfigOf(server)
      const known = (await loadAllMCPConfigs(process.cwd())).configs
      if (server.name in known) await updateMCPServer(file, server.name, config)
      else await addMCPServer(file, server.name, config)
      await setServerDisabled(file, server.name, !server.enabled)
      this.d.onConfigChanged?.()
      this.#fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async remove(name: string): Promise<void> {
    try {
      await removeMCPServer(this.#configFile(), name)
      this.d.onConfigChanged?.()
      this.#fire()
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async status(): Promise<z.infer<typeof McpStatus>[]> {
    try {
      const merged = new Map<string, z.infer<typeof McpStatus>>()
      for (const manager of this.d.managers()) {
        for (const row of statusOf(manager)) {
          if (!merged.has(row.name)) merged.set(row.name, row)
        }
      }
      return [...merged.values()]
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async catalog(_query: string): Promise<z.infer<typeof McpCatalogEntry>[]> {
    return []
  }

  refreshStatus(): void {
    void this.status().then(
      (rows) => this.#change.fire(rows),
      (error: unknown) => this.d.logger.warn('mcp status refresh failed', { error: String(error) }),
    )
  }

  dispose(): void {
    this.#change.dispose()
  }

  async #fire(): Promise<void> {
    this.#change.fire(await this.status())
  }

  #configFile(): string {
    return path.join(this.d.ompAgentDir, MCP_CONFIG_NAME)
  }
}

function transportOf(config: { type?: string }): 'stdio' | 'http' | 'sse' {
  if (config.type === 'http') return 'http'
  if (config.type === 'sse') return 'sse'
  return 'stdio'
}

function mcpConfigOf(server: z.infer<typeof McpServerInfo>): never {
  const raw = server.config
  if (server.transport === 'stdio') {
    const command = raw.command
    if (typeof command !== 'string' || command === '') {
      throw new Error('stdio 的 MCP 服务器必须给 command')
    }
    return { type: 'stdio', command, ...raw } as never
  }
  const url = raw.url
  if (typeof url !== 'string' || url === '') throw new Error('远程 MCP 服务器必须给 url')
  return { type: server.transport, url, ...raw } as never
}

function statusOf(manager: OmpMcpManager): readonly z.infer<typeof McpStatus>[] {
  const names = manager.getAllServerNames?.() ?? []
  return names.map((name) => ({
    name,
    state: stateOf(manager.getConnectionStatus?.(name)),
    toolCount: manager.getConnection?.(name)?.tools?.length ?? 0,
    error: null,
  }))
}

function stateOf(state: string | undefined): 'connecting' | 'connected' | 'failed' | 'disabled' {
  if (state === 'connected') return 'connected'
  if (state === 'connecting') return 'connecting'
  if (state === 'disabled') return 'disabled'
  return 'failed'
}
