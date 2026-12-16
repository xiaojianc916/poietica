import { ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 目标状态条夹具：真实 ThreadSession + 假 Core。controls.get 带回一份 active 的目标快照；
 * 顶部按钮切换「下一次动作失败」与把目标置为已完成（发 controls.changed 通知）。
 */

const THREAD = 'goal-thread'

interface Snapshot {
  objective: string
  completionCriterion: string | null
  status: 'active' | 'paused' | 'blocked' | 'complete'
  turnsUsed: number
  tokensUsed: number
  wallClockMs: number
}

function controlsOf(status: Snapshot['status']): Record<string, unknown> {
  const goalSnapshot: Snapshot = {
    objective: '完成设置页迁移',
    completionCriterion: null,
    status,
    turnsUsed: 2,
    tokensUsed: 1200,
    wallClockMs: 65_000,
  }
  return {
    model: { current: null, choices: [] },
    thinking: { current: null, choices: [] },
    posture: 'auto-edit',
    planMode: false,
    goal: status === 'complete' ? null : '完成设置页迁移',
    goalSnapshot,
    available: { plan: false, goal: true },
    context: null,
  }
}

type Listener = (params: unknown) => void

class GoalCore {
  readonly calls = signal<readonly string[]>([])
  readonly failNext = signal(false)
  readonly #listeners = new Map<string, Set<Listener>>()
  #status: Snapshot['status'] = 'active'

  on(method: string, listener: Listener): () => void {
    const held = this.#listeners.get(method) ?? new Set<Listener>()
    held.add(listener)
    this.#listeners.set(method, held)
    return () => held.delete(listener)
  }

  emit(method: string, params: unknown): void {
    for (const listener of this.#listeners.get(method) ?? []) listener(params)
  }

  complete(): void {
    this.#status = 'complete'
    this.emit('controls.changed', { threadId: THREAD, controls: controlsOf('complete') })
  }

  async request(method: string): Promise<unknown> {
    this.calls.update((held) => [...held, method])
    if (method === 'timeline.subscribe') {
      return {
        epoch: 1,
        seq: 0,
        page: { items: [], interactions: [], hasMoreOlder: false },
        submissions: [],
      }
    }
    if (method === 'controls.get') return controlsOf(this.#status)
    if (method === 'queue.get') return { items: [] }
    if (method === 'controls.pauseGoal') {
      if (this.failNext()) {
        this.failNext.set(false)
        throw new Error('引擎忙')
      }
      this.#status = 'paused'
      return controlsOf('paused')
    }
    if (method === 'controls.resumeGoal') {
      this.#status = 'active'
      return controlsOf('active')
    }
    throw new Error(`goal fixture: ${method}`)
  }
}

function GoalApp() {
  const core = new GoalCore()
  const session = new ThreadSession(core as unknown as CoreClient, THREAD, { warn: () => undefined })
  effect(() => {
    void session.start()
    return () => session.dispose()
  })
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1100, height: 760 }} restoreBounds={false}>
      <View style={{ flex: 1, backgroundColor: '#ffffffff' }}>
        <View style={{ height: 30, flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 4 }}>
          <View
            testID="goal-fail-next"
            role="button"
            onPress={() => core.failNext.set(true)}
            style={{ paddingHorizontal: 6, paddingVertical: 3, backgroundColor: '#e8e8e8ff', borderRadius: 4 }}
          >
            <Text style={{ fontSize: 11 }}>下次失败</Text>
          </View>
          <View
            testID="goal-complete"
            role="button"
            onPress={() => core.complete()}
            style={{ paddingHorizontal: 6, paddingVertical: 3, backgroundColor: '#e8e8e8ff', borderRadius: 4 }}
          >
            <Text style={{ fontSize: 11 }}>目标完成</Text>
          </View>
          <Text testID="goal-calls" style={{ fontSize: 11 }}>
            {core.calls().join('|')}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <ThreadView session={session} title="目标测试" workspaceName="poietica" error={null} />
        </View>
      </View>
    </Window>
  )
}

mount(GoalApp)
