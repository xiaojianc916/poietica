import { McpPage, McpSession } from '@poietica/feature-extensions/ui-nsh/mcp'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * MCP 页夹具：两条已装服务器（一条内置托管、一条可删）+ 一条连接状态。
 */

class FixtureCore {
  readonly servers = signal<
    readonly { name: string; transport: 'stdio' | 'http' | 'sse'; enabled: boolean; config: Record<string, unknown> }[]
  >([
    { name: 'poietica-automations', transport: 'stdio', enabled: true, config: { command: 'bun' } },
    { name: 'memory', transport: 'stdio', enabled: true, config: { command: 'npx' } },
  ])
  readonly upserts = signal('')
  readonly removed = signal('')

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'mcp.list') return { servers: this.servers() } as T
    if (method === 'mcp.status') {
      return { servers: [{ name: 'memory', state: 'connected', toolCount: 3, error: null }] } as T
    }
    if (method === 'mcp.upsert') {
      const server = params as {
        name: string
        transport: 'stdio' | 'http' | 'sse'
        enabled: boolean
        config: Record<string, unknown>
      }
      this.upserts.set(`${server.name}:${String(server.enabled)}`)
      const held = this.servers().filter((row) => row.name !== server.name)
      this.servers.set([
        ...held,
        { name: server.name, transport: server.transport, enabled: server.enabled, config: server.config },
      ])
      return {} as T
    }
    if (method === 'mcp.remove') {
      const name = (params as { name: string }).name
      this.removed.set(name)
      this.servers.set(this.servers().filter((row) => row.name !== name))
      return {} as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

const core = new FixtureCore()
const session = new McpSession(core)

function McpApp() {
  effect(() => () => session.dispose())
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 800, height: 900 }} restoreBounds={false}>
      <View style={{ width: 800, height: 900, flexDirection: 'column' }}>
        <View style={{ height: 32, flexDirection: 'row', gap: 8, paddingHorizontal: 8, alignItems: 'center' }}>
          <Text testID="fixture-upserts" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.upserts()}
          </Text>
          <Text testID="fixture-removed" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.removed()}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <McpPage session={session} />
        </View>
      </View>
    </Window>
  )
}

mount(McpApp)
