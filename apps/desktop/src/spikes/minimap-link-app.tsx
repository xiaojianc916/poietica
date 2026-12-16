import { ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 时间线链接卡与迷你地图夹具：真实 ThreadSession + 假 Core。
 * 对话有四轮目录 t1..t4，初始页只载入 t3、t4（hasMoreOlder）；点 minimap 冷条目 t1 会发 timeline.page(throughTurnId=t1)。
 * t3 里带两条连接状态帧（retrying / recovered），点击展开原因。
 */

const THREAD = 'minimap-link-thread'

const OUTLINE = [
  { turnId: 't1', ordinal: 1, prompt: '旧问题一', reply: '旧回答一' },
  { turnId: 't2', ordinal: 2, prompt: '旧问题二', reply: '旧回答二' },
  { turnId: 't3', ordinal: 3, prompt: '第三问：断线了吗', reply: '第三答' },
  { turnId: 't4', ordinal: 4, prompt: '第四问：现在呢', reply: '第四答' },
] as const

function turnOf(turnId: string, ordinal: number, prompt: string, frames: readonly unknown[]) {
  return {
    kind: 'turn',
    turnId,
    ordinal,
    state: 'completed',
    origin: { kind: 'user' },
    prompt,
    attachmentIds: [],
    steps: [{ stepId: `${turnId}-s`, state: 'completed', frames }],
  }
}

function oldLinked(turnId: string, ordinal: number, prompt: string, reply: string) {
  return turnOf(turnId, ordinal, prompt, [{ kind: 'text', frameId: `${turnId}-a`, role: 'assistant', text: reply }])
}

function initialPage() {
  return {
    items: [
      turnOf('t3', 3, '第三问：断线了吗', [
        {
          kind: 'link',
          frameId: 'link-1',
          link: { state: 'retrying', attempt: 1, of: 3, retryAt: Date.now(), reason: '连接超时，正在重拨' },
        },
        {
          kind: 'link',
          frameId: 'link-2',
          link: { state: 'recovered', reason: '网络恢复' },
        },
        { kind: 'text', frameId: 't3-a', role: 'assistant', text: '第三答' },
      ]),
      turnOf('t4', 4, '第四问：现在呢', [
        {
          kind: 'text',
          frameId: 't4-a',
          role: 'assistant',
          text: ['第四答', ...Array(36).fill('补充说明一行')].join('\n\n'),
        },
      ]),
    ],
    interactions: [],
    tasks: [],
    todos: [],
    hasMoreOlder: true,
    outline: [...OUTLINE],
  }
}

function olderPage(turnId: string) {
  return {
    items: [
      ...(turnId === 't1' ? [oldLinked('t1', 1, '旧问题一', '旧回答一')] : []),
      oldLinked('t2', 2, '旧问题二', '旧回答二'),
    ],
    interactions: [],
    tasks: [],
    todos: [],
    hasMoreOlder: false,
    outline: [...OUTLINE],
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

type Listener = (params: unknown) => void

class MinimapCore {
  readonly listeners = new Map<string, Set<Listener>>()
  readonly calls = signal<readonly string[]>([])
  on(method: string, listener: Listener): () => void {
    const held = this.listeners.get(method) ?? new Set<Listener>()
    held.add(listener)
    this.listeners.set(method, held)
    return () => held.delete(listener)
  }
  emit(method: string, params: unknown): void {
    for (const listener of this.listeners.get(method) ?? []) listener(params)
  }
  async request(method: string, params?: unknown): Promise<unknown> {
    if (method === 'timeline.subscribe') {
      return { epoch: 1, seq: 0, page: initialPage(), submissions: [] }
    }
    if (method === 'timeline.page') {
      const input = (params ?? {}) as { beforeTurnId?: string | null; throughTurnId?: string }
      this.calls.update((held) => [...held, `page:${input.beforeTurnId ?? 'null'}:${input.throughTurnId ?? ''}`])
      return olderPage(input.throughTurnId ?? 't1')
    }
    if (method === 'timeline.unsubscribe' || method === 'turns.cancel') return {}
    if (method === 'controls.get') return controlsPayload()
    if (method === 'queue.get') return { items: [] }
    if (method === 'commands.list') return { commands: [] }
    throw new Error(`minimap fixture: ${method}`)
  }
}

function MinimapLinkApp() {
  const core = new MinimapCore()
  const session = new ThreadSession(core as unknown as CoreClient, THREAD, { warn: () => undefined })
  effect(() => {
    void session.start()
    return () => session.dispose()
  })
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1280, height: 820 }} restoreBounds={false}>
      <View style={{ flex: 1, backgroundColor: '#ffffffff' }}>
        <View
          style={{
            height: 28,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 8,
            backgroundColor: '#eeeeeeff',
          }}
        >
          <Text testID="calls" style={{ fontSize: 11 }}>
            {core.calls().join('|')}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <ThreadView session={session} title="链接卡与迷你地图" workspaceName="测试项目" error={null} />
        </View>
      </View>
    </Window>
  )
}

mount(MinimapLinkApp)
