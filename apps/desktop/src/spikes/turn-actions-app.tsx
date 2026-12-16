import {
  ThreadSession,
  ThreadView,
  type TurnChangesView,
  type TurnRewindPreview,
} from '@poietica/feature-conversation/ui-nsh'
import { FilesSession, type TurnDiffView } from '@poietica/feature-files/ui-nsh/session'
import { FilesViewerPanel } from '@poietica/feature-files/ui-nsh/viewer'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 回合改动条与回复操作行夹具：真实 ThreadSession + 假 Core。
 * 两轮都已完成的对话（第二轮带 usage 与文件改动账）；点文件行时把这一轮的 diff 放进真实的 FilesSession / FilesViewerPanel。
 * 顶部按钮 `fixture-blocked` 让下一次重写检查返回不可撤销的文件；调用串显示在顶部。
 */

const THREAD = 'turn-actions-thread'
const ORIGINAL = '这是完整回答。'

function page() {
  return {
    items: [
      {
        kind: 'turn',
        turnId: 't1',
        ordinal: 1,
        state: 'completed',
        origin: { kind: 'user' },
        prompt: '第一问',
        attachmentIds: [],
        steps: [
          {
            stepId: 's1',
            state: 'completed',
            frames: [{ kind: 'text', frameId: 'a1', role: 'assistant', text: '第一答' }],
          },
        ],
      },
      {
        kind: 'turn',
        turnId: 't2',
        ordinal: 2,
        state: 'completed',
        origin: { kind: 'user' },
        prompt: '第二问',
        attachmentIds: [],
        usage: { inputTokens: 1200, outputTokens: 300, cachedTokens: 0 },
        steps: [
          {
            stepId: 's2',
            state: 'completed',
            frames: [{ kind: 'text', frameId: 'a2', role: 'assistant', text: ORIGINAL }],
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

type Listener = (params: unknown) => void

class ActionsCore {
  readonly #listeners = new Map<string, Set<Listener>>()
  on(method: string, listener: Listener): () => void {
    const held = this.#listeners.get(method) ?? new Set<Listener>()
    held.add(listener)
    this.#listeners.set(method, held)
    return () => held.delete(listener)
  }
  async request(method: string): Promise<unknown> {
    if (method === 'timeline.subscribe') {
      return { epoch: 1, seq: 0, page: page(), submissions: [] }
    }
    if (method === 'timeline.unsubscribe' || method === 'turns.cancel') return {}
    if (method === 'controls.get') return controlsPayload()
    if (method === 'queue.get') return { items: [] }
    if (method === 'commands.list') {
      return {
        commands: [{ name: 'retry', aliases: [], description: null, hint: null, source: 'builtin', subcommands: [] }],
      }
    }
    throw new Error(`turn-actions fixture: ${method}`)
  }
}

function TurnActionsApp() {
  const core = new ActionsCore()
  const session = new ThreadSession(core as unknown as CoreClient, THREAD, { warn: () => undefined })
  const files = new FilesSession(
    {
      request<T>(): Promise<T> {
        throw new Error('files rpc unused in turn-actions fixture')
      },
    },
    'ws',
  )
  const calls = signal<readonly string[]>([])
  const blocked = signal(false)
  const changes = signal<readonly TurnChangesView[]>([
    {
      turn: 2,
      fileCount: 2,
      added: 12,
      removed: 6,
      reverted: false,
      files: [
        { path: 'src/cache.ts', added: 10, removed: 2 },
        { path: 'README.md', added: 2, removed: 4 },
      ],
    },
  ])
  const showDiff = signal(false)

  effect(() => {
    void session.start()
    return () => session.dispose()
  })

  const record = (entry: string): void => calls.update((held) => [...held, entry])
  const openTurnDiff = (turn: number, path: string): void => {
    record(`diff:${String(turn)}:${path}`)
    const diff: TurnDiffView = {
      turn,
      path,
      before: 'const oldValue = 1\n',
      after: 'const newValue = 2\n',
      binary: false,
    }
    files.setTurnDiff(diff)
    showDiff.set(true)
  }
  const previewRewind = async (turn: number): Promise<TurnRewindPreview> => {
    record(`preview:${String(turn)}`)
    if (blocked()) {
      return {
        safe: [{ path: 'src/cache.ts' }],
        unsafe: [{ path: 'README.md', reason: 'externally_modified' }],
        canApply: false,
      }
    }
    return {
      safe: [{ path: 'src/cache.ts' }, { path: 'README.md' }],
      unsafe: [],
      canApply: true,
    }
  }
  const applyRewind = async (turn: number): Promise<void> => {
    record(`apply:${String(turn)}`)
    changes.update((held) => held.map((view) => (view.turn === turn ? { ...view, reverted: true } : view)))
  }

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1440, height: 860 }} restoreBounds={false}>
      <View style={{ flex: 1, backgroundColor: '#ffffffff' }}>
        <View
          style={{
            height: 30,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 8,
            backgroundColor: '#eeeeeeff',
          }}
        >
          <View
            testID="fixture-blocked"
            role="button"
            onPress={() => blocked.set(true)}
            style={{ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 4, backgroundColor: '#d8d8d8ff' }}
          >
            <Text style={{ fontSize: 11 }}>不可撤销</Text>
          </View>
          <Text testID="calls" style={{ fontSize: 11 }}>
            {calls().join('|')}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0, flexDirection: 'row' }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <ThreadView
              session={session}
              title="回合改动与回复操作"
              workspaceName="测试项目"
              error={null}
              turnChanges={() => changes()}
              onOpenTurnDiff={openTurnDiff}
              onPreviewRewind={previewRewind}
              onApplyRewind={applyRewind}
              onFork={(keepTurns) => record(`fork:${String(keepTurns)}`)}
              onRewrite={(turn) => record(`rewrite:${String(turn)}`)}
            />
          </View>
          <If when={showDiff()}>
            <View
              testID="fixture-diff-dock"
              style={{ width: 640, flexShrink: 0, minHeight: 0, borderLeftWidth: 1, borderLeftColor: '#d0d0d0' }}
            >
              <FilesViewerPanel session={files} />
            </View>
          </If>
        </View>
      </View>
    </Window>
  )
}

mount(TurnActionsApp)
