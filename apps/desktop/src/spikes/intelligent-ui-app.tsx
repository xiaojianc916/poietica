import { ThreadSession, ThreadView, type ToolCardRenderer } from '@poietica/feature-conversation/ui-nsh'
import { IntelligentUiCard, type IntelligentUiRowView } from '@poietica/feature-intelligent-ui/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 智能界面卡片夹具：真实 ThreadSession + 假 Core + 真实 IntelligentUiCard。
 * 初始运行中的 intelligent_ui（参数还在流）→ 按「定稿」原地换成 succeeded 的真界面；
 * 断言待生成文案、卡片存在与（外壳能跑时）工具条、导出与动作落到顶部调试条。
 */

const THREAD = 'ui-thread'
const HTML = '<h1>方案对比</h1><button onclick="poietica.send(\'选 B\')">选 B</button>'

function page() {
  return {
    items: [
      {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'user' },
        prompt: '给我几个方案对比',
        attachmentIds: [] as string[],
        steps: [
          {
            stepId: 's0',
            state: 'running',
            frames: [
              {
                kind: 'tool',
                frameId: 'tool.intelligent-ui-1',
                toolCallId: 'intelligent-ui-1',
                name: 'intelligent_ui',
                state: 'running',
                inputPending: true,
                input: { title: '方案对比', html: '<p>正在写</p>' },
              },
            ],
          },
        ],
      },
    ],
    interactions: [],
    hasMoreOlder: false,
  }
}

type Listener = (params: unknown) => void

class FakeCore {
  readonly listeners = new Map<string, Set<Listener>>()
  seq = 0
  readonly actions = signal<readonly string[]>([])
  readonly state = signal<unknown>(null)

  on(method: string, listener: Listener): () => void {
    const held = this.listeners.get(method) ?? new Set<Listener>()
    held.add(listener)
    this.listeners.set(method, held)
    return () => held.delete(listener)
  }

  emit(method: string, params: unknown): void {
    for (const listener of this.listeners.get(method) ?? []) listener(params)
  }

  record(action: string): void {
    this.actions.update((held) => [...held, action])
  }

  complete(): void {
    this.seq += 1
    this.emit('timeline.events', {
      threadId: THREAD,
      agentId: 'main',
      epoch: 1,
      seq: this.seq,
      events: [
        {
          type: 'item.completed',
          durability: 'committed',
          turnId: 't1',
          frame: {
            kind: 'tool',
            frameId: 'tool.intelligent-ui-1',
            toolCallId: 'intelligent-ui-1',
            name: 'intelligent_ui',
            state: 'done',
            input: { title: '方案对比', html: HTML },
            output: '已展示界面',
          },
        },
      ],
    })
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'timeline.subscribe') {
      return { epoch: 1, seq: 0, page: page(), submissions: [] } as T
    }
    if (method === 'intelligentUi.getState') return { state: null } as T
    if (method === 'intelligentUi.setState') {
      this.state.set(params)
      this.record('state')
      return {} as T
    }
    if (method === 'timeline.unsubscribe' || method === 'turns.cancel') return {} as T
    throw new Error(`fixture core: ${method}`)
  }
}

function IntelligentUiApp() {
  const core = new FakeCore()
  const session = new ThreadSession(core as unknown as CoreClient, THREAD)
  const row = (): IntelligentUiRowView => {
    const found = session.rows().find((item) => item.kind === 'tool' && item.toolCallId === 'intelligent-ui-1')
    if (found === undefined || found.kind !== 'tool') {
      return { key: 'tool.intelligent-ui-1', toolCallId: 'intelligent-ui-1', name: 'intelligent_ui', state: 'running' }
    }
    return found
  }
  effect(() => {
    void session.start()
    return () => session.dispose()
  })

  const renderer: ToolCardRenderer = {
    handles: (name) => name === 'intelligent_ui',
    render: (args) => (
      <IntelligentUiCard
        row={() => args.row()}
        threadId={THREAD}
        deps={{
          send: (_target, text) => core.record(`send:${text}`),
          draft: (_target, text) => core.record(`draft:${text}`),
          openExternal: (url) => core.record(`open:${url}`),
          loadState: async () => null,
          saveState: async (state) => {
            core.state.set(state)
            core.record('save')
          },
          exportHtml: async (input) => {
            core.record(`export:${input.title}:${input.html.length}`)
            return '/tmp/ui.html'
          },
          showInFolder: (path) => core.record(`show:${path}`),
          copyImage: async (rect) => {
            core.record(`copy:${Math.round(rect.x)},${Math.round(rect.y)}`)
          },
          banner: (banner) => core.record(`banner:${banner.title}`),
          bannerError: (cause, title) => core.record(`error:${title}:${String(cause)}`),
        }}
      />
    ),
  }

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1280, height: 900 }} restoreBounds={false}>
      <View style={{ flex: 1, backgroundColor: '#ffffffff' }}>
        <View
          style={{
            height: 28,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 8,
          }}
        >
          <Text testID="fixture-actions" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.actions().join('|')}
          </Text>
          <Text
            testID="fixture-complete"
            role="button"
            accessibilityLabel="定稿界面"
            onPress={() => core.complete()}
            style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}
          >
            定稿
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <ThreadView
            session={session}
            title="智能界面测试"
            workspaceName="poietica"
            error={null}
            toolRenderer={renderer}
          />
        </View>
        <Text testID="fixture-row" style={{ fontSize: 11, color: '#888888' }}>
          {row().state}
        </Text>
      </View>
    </Window>
  )
}

mount(IntelligentUiApp)
