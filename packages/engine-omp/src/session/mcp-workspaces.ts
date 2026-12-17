import { randomUUID } from 'node:crypto'
import type { AgentSession, Settings } from '@oh-my-pi/pi-coding-agent'
import type { LoadedCustomCommand } from '@oh-my-pi/pi-coding-agent/extensibility/custom-commands/types'
import type { loadAllMCPConfigs, shouldFilterBrowserMCPForPrelude } from '@oh-my-pi/pi-coding-agent/mcp/config'
import type { MCPManager } from '@oh-my-pi/pi-coding-agent/mcp/manager'
import type { createMCPProxyTools, followMCPTools } from '@oh-my-pi/pi-coding-agent/task/executor'
import type { Logger } from '@poietica/foundation'
import { listenSetting, readSetting, type SettingsScope } from '../settings-access'

export interface McpRuntime {
  readonly MCPManager: typeof MCPManager
  readonly loadAllMCPConfigs: typeof loadAllMCPConfigs
  readonly shouldFilterBrowserMCPForPrelude: typeof shouldFilterBrowserMCPForPrelude
  readonly createMCPProxyTools: typeof createMCPProxyTools
  readonly followMCPTools: typeof followMCPTools
  readonly turnWaitMs: number
}

export const MCP_IDLE_GRACE_MS = 5 * 60_000
export const MAX_IDLE_WORKSPACES = 2

export interface McpWorkspacesOptions {
  readonly runtime: McpRuntime
  readonly root: SettingsScope
  readonly authStorage: unknown
  readonly logger: Logger
  readonly onStatus: () => void
  readonly idleGraceMs?: number
}

export interface McpLease {
  readonly manager: MCPManager
  readonly scope: string
  attach(session: AgentSession): Promise<void>
  release(): void
}

interface Workspace {
  readonly cwd: string
  readonly fingerprint: string
  readonly manager: MCPManager
  readonly sessions: Set<AgentSession>
  refs: number
  discovery: Promise<void> | null
  settled: boolean
  idleSince: number
  idleTimer: ReturnType<typeof setTimeout> | null
  retired: boolean
  disposed: boolean
  readonly debounce: Map<string, ReturnType<typeof setTimeout>>
  readonly unsubscribe: () => void
}

/**
 * MCP 服务器归工作区（omp 知识 #22）。omp 在不给 mcpManager 时给**每个会话**新建一个
 * MCPManager、后台拉起全部服务器、dispose 时全杀 —— 而 MCP 配置与 roots 都是工作区的资源，
 * Poietica 的会话又随线程表面挂载 / 卸载，于是每切一次对话全部 MCP 进程重启一遍。
 * 这里按 cwd 持有一份共享 manager、会话只借用（omp 对借来的不做发现、不断开，单槽回调
 * 只由创建者设置）。工具跟随用 omp 给子代理的那套；复用判据是指纹（omp 的配置解析结果 +
 * 影响发现的设置），指纹变了换新的，旧的留给还在用的会话，最后一个关掉时释放。
 */
export class McpWorkspaces {
  readonly #current = new Map<string, Workspace>()
  readonly #live = new Set<Workspace>()
  readonly #teardowns = new Set<Promise<void>>()
  readonly #unlisten: (() => void)[]
  readonly #graceMs: number
  #statusScheduled = false
  #closed = false

  constructor(private readonly o: McpWorkspacesOptions) {
    this.#graceMs = o.idleGraceMs ?? MCP_IDLE_GRACE_MS
    this.#unlisten = [
      listenSetting(o.root, 'mcp.notifications', (enabled) => {
        for (const ws of this.#live) ws.manager.setNotificationsEnabled(enabled === true)
      }),
      listenSetting(o.root, 'mcp.enableProjectConfig', (enabled) => {
        for (const ws of this.#live) {
          void ws.manager.reconcileProjectConfig(enabled !== false).catch((error: unknown) =>
            this.o.logger.warn('mcp project config reconcile failed', {
              event: 'mcp.project_config.reconcile_failed',
              ...errorOf(error),
            }),
          )
        }
      }),
    ]
  }

  async lease(cwd: string): Promise<McpLease> {
    const fingerprint = await this.#fingerprint(cwd)
    if (this.#closed) throw new Error('MCP 工作区已关闭')
    let ws = this.#current.get(cwd)
    if (ws !== undefined && ws.fingerprint !== fingerprint) {
      this.#retire(ws)
      ws = undefined
    }
    if (ws === undefined) {
      ws = this.#open(cwd, fingerprint)
      this.#current.set(cwd, ws)
    }
    const workspace = ws
    workspace.refs++
    if (workspace.idleTimer !== null) clearTimeout(workspace.idleTimer)
    workspace.idleTimer = null
    const scope = `poietica:${randomUUID()}`
    const follower = this.o.runtime.followMCPTools(workspace.manager, { scope })
    let attached: AgentSession | null = null
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      if (attached === null) follower.dispose()
      else workspace.sessions.delete(attached)
      this.#unref(workspace)
    }
    return {
      manager: workspace.manager,
      scope,
      release,
      attach: async (session) => {
        if (released || attached !== null) return
        attached = session
        workspace.sessions.add(session)
        follower.bind(session)
        session.addDisposer(release)
        const prompts = promptCommandsOf(workspace.manager)
        if (prompts.length > 0) session.setMCPPromptCommands(prompts)
        if (workspace.discovery === null) workspace.discovery = this.#discover(workspace, session)
        if (!workspace.settled) {
          session.setPendingMCPDiscovery(
            workspace.discovery.then(async () => {
              if (!session.isDisposed)
                await session.refreshMCPTools(this.o.runtime.createMCPProxyTools(workspace.manager, scope))
            }),
          )
          return
        }
        const tools = this.o.runtime.createMCPProxyTools(workspace.manager, scope)
        if (tools.length === 0) return
        await session
          .refreshMCPTools(tools)
          .catch((error: unknown) =>
            this.o.logger.warn('mcp tool refresh failed', { event: 'mcp.tools.refresh_failed', ...errorOf(error) }),
          )
      },
    }
  }

  retireAll(): void {
    for (const ws of [...this.#live]) this.#retire(ws)
  }

  *managers(): Iterable<MCPManager> {
    const current = new Set(this.#current.values())
    for (const ws of current) yield ws.manager
    for (const ws of this.#live) if (!current.has(ws)) yield ws.manager
  }

  async dispose(): Promise<void> {
    this.#closed = true
    for (const stop of this.#unlisten) stop()
    for (const ws of [...this.#live]) this.#release(ws)
    await Promise.allSettled([...this.#teardowns])
  }

  async #fingerprint(cwd: string): Promise<string> {
    const enableProjectConfig = readSetting(this.o.root, 'mcp.enableProjectConfig') !== false
    const extensionRoots = this.#extensionRoots()
    let configs: unknown
    try {
      configs = (
        await this.o.runtime.loadAllMCPConfigs(cwd, {
          enableProjectConfig,
          filterExa: true,
          filterBrowser: false,
          extensionRoots,
        })
      ).configs
    } catch (error) {
      configs = `error:${error instanceof Error ? error.message : String(error)}`
    }
    const text = JSON.stringify({
      configs,
      enableProjectConfig,
      startupTimeoutMs: readSetting(this.o.root, 'mcp.startupTimeoutMs'),
      browserEnabled: readSetting(this.o.root, 'browser.enabled'),
      extensionRoots,
    })
    return Bun.hash(text).toString(36)
  }

  #extensionRoots() {
    return {
      explicit: [] as string[],
      mode: 'merge' as const,
      configured: (readSetting(this.o.root, 'extensions') as string[] | undefined) ?? [],
      configuredLevel: (this.o.root as unknown as Settings).extensionsSourceLevel(),
    }
  }

  #open(cwd: string, fingerprint: string): Workspace {
    const { MCPManager } = this.o.runtime
    const manager = new MCPManager(cwd, undefined, 0)
    manager.setAuthStorage(this.o.authStorage as never)
    if (readSetting(this.o.root, 'mcp.notifications') === true) manager.setNotificationsEnabled(true)
    const ws: Workspace = {
      cwd,
      fingerprint,
      manager,
      sessions: new Set(),
      refs: 0,
      discovery: null,
      settled: false,
      idleSince: 0,
      idleTimer: null,
      retired: false,
      disposed: false,
      debounce: new Map(),
      unsubscribe: manager.addConnectionStatusListener(() => this.#notifyStatus()),
    }
    manager.setOnPromptsChanged(() => {
      const commands = promptCommandsOf(manager)
      for (const session of ws.sessions) if (!session.isDisposed) session.setMCPPromptCommands(commands)
    })
    manager.setOnResourcesChanged((serverName, uri) => this.#resourceChanged(ws, serverName, uri))
    this.#live.add(ws)
    return ws
  }

  async #discover(ws: Workspace, session: AgentSession): Promise<void> {
    try {
      const result = await ws.manager.discoverAndConnect({
        startupTimeoutMs: readSetting(this.o.root, 'mcp.startupTimeoutMs') as number,
        enableProjectConfig: readSetting(this.o.root, 'mcp.enableProjectConfig') !== false,
        filterExa: true,
        filterBrowser: this.o.runtime.shouldFilterBrowserMCPForPrelude({
          restrictToolNames: false,
          browserEnabled: readSetting(this.o.root, 'browser.enabled') === true,
          evalRegistered: session.getToolByName('eval') !== undefined,
          evalActive: session.getActiveToolNames().includes('eval'),
        }),
        extensionRoots: this.#extensionRoots(),
      })
      if (ws.disposed) return
      const exaKey = result.exaApiKeys[0]
      if (exaKey !== undefined && !Bun.env.EXA_API_KEY) Bun.env.EXA_API_KEY = exaKey
      for (const [server, error] of result.errors) {
        this.o.logger.warn('mcp server failed', { event: 'mcp.server.failed', server, error })
      }
      await ws.manager.waitForStartup(this.o.runtime.turnWaitMs)
      this.o.logger.info('mcp discovery completed', {
        event: 'mcp.discovery.completed',
        failed: result.errors.size,
        status: 'completed',
      })
    } catch (error) {
      this.o.logger.warn('mcp discovery failed', { event: 'mcp.discovery.failed', ...errorOf(error) })
    } finally {
      ws.settled = true
      this.#notifyStatus()
    }
  }

  #resourceChanged(ws: Workspace, serverName: string, uri: string): void {
    if (readSetting(this.o.root, 'mcp.notifications') !== true) return
    const key = `${serverName}:${uri}`
    const existing = ws.debounce.get(key)
    if (existing !== undefined) clearTimeout(existing)
    const debounceMs = readSetting(this.o.root, 'mcp.notificationDebounceMs') as number
    ws.debounce.set(
      key,
      setTimeout(() => {
        ws.debounce.delete(key)
        if (readSetting(this.o.root, 'mcp.notifications') !== true) return
        for (const session of ws.sessions) {
          if (!session.isDisposed) session.yieldQueue.enqueue('mcp-notification', { serverName, uri })
        }
      }, debounceMs),
    )
  }

  #retire(ws: Workspace): void {
    if (this.#current.get(ws.cwd) === ws) this.#current.delete(ws.cwd)
    ws.retired = true
    if (ws.refs === 0) this.#release(ws)
  }

  #unref(ws: Workspace): void {
    ws.refs--
    if (ws.refs > 0 || ws.disposed) return
    if (ws.retired || this.#closed) {
      this.#release(ws)
      return
    }
    ws.idleSince = performance.now()
    ws.idleTimer = setTimeout(() => this.#release(ws), this.#graceMs)
    ;(ws.idleTimer as { unref?: () => void }).unref?.()
    const idle = [...this.#live].filter((w) => w.refs === 0).sort((a, b) => b.idleSince - a.idleSince)
    for (const stale of idle.slice(MAX_IDLE_WORKSPACES)) this.#release(stale)
  }

  #release(ws: Workspace): void {
    if (ws.disposed) return
    ws.disposed = true
    if (ws.idleTimer !== null) clearTimeout(ws.idleTimer)
    for (const timer of ws.debounce.values()) clearTimeout(timer)
    ws.debounce.clear()
    ws.unsubscribe()
    this.#live.delete(ws)
    if (this.#current.get(ws.cwd) === ws) this.#current.delete(ws.cwd)
    const { MCPManager } = this.o.runtime
    if (MCPManager.instance() === ws.manager) MCPManager.setInstance(undefined)
    const teardown = (async () => {
      await ws.manager.disconnectAll()
      if (ws.discovery !== null) {
        await ws.discovery
        await ws.manager.disconnectAll()
      }
    })().catch((error: unknown) =>
      this.o.logger.warn('mcp disconnect failed', { event: 'mcp.disconnect_failed', ...errorOf(error) }),
    )
    this.#teardowns.add(teardown)
    void teardown.finally(() => this.#teardowns.delete(teardown))
    this.#notifyStatus()
  }

  #notifyStatus(): void {
    if (this.#statusScheduled) return
    this.#statusScheduled = true
    queueMicrotask(() => {
      this.#statusScheduled = false
      this.o.onStatus()
    })
  }
}

function promptCommandsOf(manager: MCPManager): LoadedCustomCommand[] {
  const commands: LoadedCustomCommand[] = []
  for (const serverName of manager.getConnectedServers()) {
    for (const prompt of manager.getServerPrompts(serverName) ?? []) {
      const name = `${serverName}:${prompt.name}`
      commands.push({
        path: `mcp:${name}`,
        resolvedPath: `mcp:${name}`,
        source: 'bundled',
        command: {
          name,
          description: prompt.description ?? `MCP prompt from ${serverName}`,
          execute: async (args: string[]) =>
            promptTextOf(await manager.executePrompt(serverName, prompt.name, promptArgsOf(args))),
        },
      })
    }
  }
  return commands
}

function promptArgsOf(args: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const arg of args) {
    const at = arg.indexOf('=')
    if (at > 0) out[arg.slice(0, at)] = arg.slice(at + 1)
  }
  return out
}

function promptTextOf(result: Awaited<ReturnType<MCPManager['executePrompt']>>): string {
  if (result === undefined) return ''
  const parts: string[] = []
  for (const message of result.messages) {
    const items = Array.isArray(message.content) ? message.content : [message.content]
    for (const item of items) {
      if (item.type === 'text') parts.push(item.text)
      else if (item.type === 'resource' && item.resource.text) parts.push(item.resource.text)
    }
  }
  return parts.join('\n\n')
}

function errorOf(error: unknown): { error: string } {
  return { error: error instanceof Error ? error.message : String(error) }
}
