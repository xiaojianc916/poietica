import { ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 末轮报错后的「重试这一轮」夹具：真实 ThreadSession + 假 Core。
 * 命令表带 `/retry`，时间线末轮以错误提示收尾；按下尾部重试钮应发 `commands.run` `/retry`。
 */

const THREAD = 'retry-turn-thread'

function page() {
  return {
    items: [
      {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'failed',
        origin: { kind: 'user' },
        prompt: '会失败的一轮',
        attachmentIds: [],
        error: '模型 x/y 不可用。',
        steps: [
          {
            stepId: 's1',
            state: 'failed',
            frames: [{ kind: 'notice', frameId: 'err-1', level: 'error', message: '模型 x/y 不可用。' }],
          },
        ],
      },
    ],
    interactions: [],
    tasks: [],
    todos: [],
    hasMoreOlder: false,
  }
}

function controlsPayload() {
  return {
    model: { current: null, choices: [] },
    thinking: { current: null, choices: [] },
    posture: 'auto-edit',
    planMode: false,
    goal: null,
    goalSnapshot: null,
    available: { plan: false, goal: false },
    context: null,
  }
}

class RetryCore {
  readonly calls = signal<readonly string[]>([])
  readonly #listeners = new Map<string, Set<(params: unknown) => void>>()
  on(method: string, listener: (params: unknown) => void): () => void {
    const held = this.#listeners.get(method) ?? new Set<(params: unknown) => void>()
    held.add(listener)
    this.#listeners.set(method, held)
    return () => held.delete(listener)
  }
  async request(method: string, params?: unknown): Promise<unknown> {
    if (method === 'timeline.subscribe') return { epoch: 1, seq: 0, page: page(), submissions: [] }
    if (method === 'timeline.unsubscribe' || method === 'turns.cancel') return {}
    if (method === 'controls.get') return controlsPayload()
    if (method === 'queue.get') return { items: [] }
    if (method === 'commands.list') {
      return {
        commands: [{ name: 'retry', aliases: [], description: null, hint: null, source: 'builtin', subcommands: [] }],
      }
    }
    if (method === 'commands.run') {
      const text = (params as { text?: string } | undefined)?.text ?? ''
      this.calls.update((held) => [...held, text])
      return {}
    }
    throw new Error(`retry fixture: ${method}`)
  }
}

function RetryTurnApp() {
  const core = new RetryCore()
  const session = new ThreadSession(core as unknown as CoreClient, THREAD, { warn: () => undefined })
  effect(() => {
    void session.start()
    return () => session.dispose()
  })
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1100, height: 760 }} restoreBounds={false}>
      <View style={{ flex: 1, backgroundColor: '#ffffffff' }}>
        <Text testID="calls" style={{ fontSize: 12, padding: 4 }}>
          {core.calls().join('|')}
        </Text>
        <View style={{ flex: 1, minHeight: 0 }}>
          <ThreadView
            session={session}
            title="重试夹具"
            workspaceName="测试项目"
            error={null}
            onRetry={() => {
              void session.runRetry().catch(() => undefined)
            }}
          />
        </View>
      </View>
    </Window>
  )
}

mount(RetryTurnApp)
