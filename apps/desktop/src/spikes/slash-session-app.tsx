import { type CommandOutputTone, type SlashCommandWire, ThreadSession } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/* 斜杠命令会话夹具：假 Core 提供 commands.list / commands.run 与 commands.output，验证命令表、状态与输出收件。 */

const BASE_COMMANDS: readonly SlashCommandWire[] = [
  { name: 'compact', aliases: [], description: null, hint: null, source: 'builtin' },
  { name: 'retry', aliases: [], description: null, hint: null, source: 'builtin' },
  { name: 'rename', aliases: [], description: null, hint: null, source: 'builtin' },
]

class FakeCommandCore {
  readonly asks: string[] = []
  readonly #listeners = new Map<string, Set<(params: unknown) => void>>()
  #commands: SlashCommandWire[] = [...BASE_COMMANDS]

  on(method: string, listener: (params: unknown) => void): () => void {
    const set = this.#listeners.get(method) ?? new Set()
    set.add(listener)
    this.#listeners.set(method, set)
    return () => set.delete(listener)
  }

  emit(method: string, params: unknown): void {
    for (const listener of this.#listeners.get(method) ?? []) listener(params)
  }

  addCommand(command: SlashCommandWire): void {
    this.#commands = [...this.#commands, command]
    this.emit('commands.changed', { threadId: 'thread-1' })
  }

  output(text: string, tone: CommandOutputTone): void {
    this.emit('commands.output', { threadId: 'thread-1', text, tone })
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'timeline.subscribe') {
      return {
        page: {
          items: [
            {
              kind: 'turn',
              turnId: 't1',
              ordinal: 1,
              state: 'failed',
              origin: { kind: 'user' },
              prompt: 'hi',
              steps: [],
            },
          ],
        },
        epoch: 1,
        seq: 0,
        submissions: [],
      } as T
    }
    if (method === 'timeline.unsubscribe' || method === 'queue.get')
      return (method === 'queue.get' ? { items: [] } : {}) as T
    if (method === 'commands.list') return { commands: this.#commands } as T
    if (method === 'commands.run') {
      const text = (params as { text: string }).text
      this.asks.push(text)
      if (text === '/rename') {
        this.output('已生成标题', 'success')
        return {} as T
      }
      if (text === '/deploy') {
        this.output('第一行\n第二行', 'info')
        return {} as T
      }
      throw new Error('当前模型不支持慢速模式')
    }
    if (method === 'controls.get') throw new Error('fixture: no controls')
    return {} as T
  }
}

function SlashSessionApp() {
  const core = new FakeCommandCore()
  const session = new ThreadSession(core, 'thread-1', { warn: () => undefined })
  effect(() => {
    void session.start()
    return () => session.dispose()
  })
  const output = () => {
    const held = session.commandOutput()
    return held === null ? '' : `${held.tone}|${held.command}|${held.text}`
  }
  const probe = (testID: string, label: string, run: () => void) => (
    <View
      testID={testID}
      role="button"
      accessibilityLabel={label}
      onPress={run}
      style={{ height: 22, paddingHorizontal: 6, justifyContent: 'center', backgroundColor: '#e8e8e8' }}
    >
      <Text style={{ fontSize: 11 }}>{label}</Text>
    </View>
  )
  return (
    <Window
      id="main"
      title="Slash session fixture"
      frame="none"
      defaultSize={{ width: 520, height: 300 }}
      restoreBounds={false}
    >
      <View style={{ flex: 1, padding: 8, gap: 4 }}>
        <Text testID="session-status" style={{ fontSize: 12 }}>
          {session.status()}
        </Text>
        <Text testID="session-commands" style={{ fontSize: 12 }}>
          {session
            .commands()
            .map((command) => command.name)
            .join(',')}
        </Text>
        <Text testID="session-command-status" style={{ fontSize: 12 }}>
          {session.commandStatus()}
        </Text>
        <Text testID="session-retry" style={{ fontSize: 12 }}>
          {String(session.retryAvailable())}
        </Text>
        <Text testID="session-output" style={{ fontSize: 12 }}>
          {output()}
        </Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {probe('probe-run-rename', '运行改名', () => void session.runCommand('/rename'))}
          {probe('probe-run-deploy', '运行发布', () => void session.runCommand('/deploy'))}
          {probe('probe-run-bad', '运行失败', () => void session.runCommand('/bad'))}
          {probe('probe-add-command', '加命令', () =>
            core.addCommand({ name: 'deploy', aliases: [], description: null, hint: null, source: 'file' }),
          )}
        </View>
      </View>
    </Window>
  )
}

mount(() => SlashSessionApp())
