import { AgentFace, agentColor } from '@poietica/design-system/nsh'
import { type StatusGitData, SubagentPanel, ThreadSession, ThreadView } from '@poietica/feature-conversation/ui-nsh'
import { Dock } from '@poietica/workbench/nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 子代理派发行与右坞子代理格、状态条其余胶囊的夹具：
 * 真实 ThreadSession（主通道 + 子代理通道）与可推进任务的假 Core。
 * 顶部调试条显示已发生的调用；右侧坞用真实 Dock 标签条 + SubagentPanel。
 */

const THREAD = 'subagent-thread'

interface TaskState {
  taskId: string
  kind: 'subagent' | 'shell'
  state: 'running' | 'completed' | 'failed'
  detached: boolean
  description: string
  agentId?: string
  startedAt: string
  endedAt?: string
  outputTail?: string
}

interface FixtureTask extends TaskState {
  readonly kind: 'subagent' | 'shell'
}

function initialTasks(): FixtureTask[] {
  const now = Date.now()
  return [
    {
      taskId: 'task-1',
      kind: 'subagent',
      state: 'running',
      detached: false,
      description: '调研缓存路径',
      agentId: 'a1',
      startedAt: new Date(now - 5000).toISOString(),
    },
    {
      taskId: 'bg-1',
      kind: 'shell',
      state: 'running',
      detached: true,
      description: '构建缓存索引',
      startedAt: new Date(now - 8000).toISOString(),
    },
  ]
}

function mainPage(tasks: readonly FixtureTask[]): Record<string, unknown> {
  return {
    items: [
      {
        kind: 'turn',
        turnId: 'turn-1',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'user' },
        prompt: '派个子代理调研缓存',
        attachmentIds: [],
        steps: [
          {
            stepId: 'step-1',
            state: 'running',
            frames: [
              {
                kind: 'tool',
                frameId: 'frame-delegate',
                toolCallId: 'call-delegate',
                name: 'task',
                state: 'running',
                input: { tasks: [{ agent: 'scout', description: '调研缓存路径' }] },
                agentRefs: [{ agentId: 'a1' }],
              },
            ],
          },
        ],
      },
    ],
    interactions: [],
    tasks: tasks.map((task) => ({ ...task })),
    todos: [
      {
        todoId: 'todo-1',
        items: [
          { title: '调研缓存路径', status: 'in_progress' },
          { title: '写调研报告', status: 'pending' },
        ],
        updatedAt: '2026-12-16T00:00:00.000Z',
      },
    ],
    hasMoreOlder: false,
  }
}

function agentPage(): Record<string, unknown> {
  return {
    items: [
      {
        kind: 'turn',
        turnId: 'agent-turn',
        ordinal: 1,
        state: 'running',
        origin: { kind: 'user' },
        prompt: '调研缓存路径',
        attachmentIds: [],
        steps: [
          {
            stepId: 'agent-step',
            state: 'running',
            frames: [{ kind: 'text', frameId: 'agent-reply', role: 'assistant', text: '正在检查缓存命中路径。' }],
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

function controlsPayload(): Record<string, unknown> {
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

class StatusCore {
  readonly listeners = new Map<string, Set<Listener>>()
  readonly calls = signal<readonly string[]>([])
  readonly #seqs = new Map<string, number>()
  #tasks: FixtureTask[] = initialTasks()

  on(method: string, listener: Listener): () => void {
    const held = this.listeners.get(method) ?? new Set<Listener>()
    held.add(listener)
    this.listeners.set(method, held)
    return () => held.delete(listener)
  }

  emit(method: string, params: unknown): void {
    for (const listener of this.listeners.get(method) ?? []) listener(params)
  }

  record(entry: string): void {
    this.calls.update((held) => [...held, entry])
  }

  push(agentId: string, events: readonly unknown[]): void {
    const seq = (this.#seqs.get(agentId) ?? 0) + 1
    this.#seqs.set(agentId, seq)
    this.emit('timeline.events', { threadId: THREAD, agentId, epoch: 1, seq, events })
  }

  finishTask(taskId: string, state: 'completed' | 'failed' = 'completed'): void {
    const target = this.#tasks.find((task) => task.taskId === taskId)
    if (target === undefined) return
    const next: FixtureTask = {
      ...target,
      state,
      endedAt: new Date().toISOString(),
      outputTail: target.outputTail ?? '',
    }
    this.#tasks = this.#tasks.map((task) => (task.taskId === taskId ? next : task))
    this.push('main', [{ type: 'task.finished', durability: 'committed', task: { ...next } }])
  }

  async cancelSubagent(agentId: string): Promise<boolean> {
    const target = this.#tasks.find((task) => task.agentId === agentId && task.state === 'running')
    if (target === undefined) return false
    this.finishTask(target.taskId, 'completed')
    return true
  }

  async cancelBackground(taskId: string): Promise<boolean> {
    const target = this.#tasks.find((task) => task.taskId === taskId && task.state === 'running')
    if (target === undefined) return false
    this.finishTask(taskId, 'completed')
    return true
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    const input = (params ?? {}) as { threadId?: string; agentId?: string; taskId?: string; text?: string }
    if (method === 'subagents.steer') {
      this.record(`steer:${input.agentId ?? ''}:${input.text ?? ''}`)
      return {}
    }
    if (method === 'subagents.cancel') {
      this.record(`cancel:${input.agentId ?? ''}`)
      return { cancelled: await this.cancelSubagent(input.agentId ?? '') }
    }
    if (method === 'backgroundTasks.cancel') {
      this.record(`task-cancel:${input.taskId ?? ''}`)
      return { cancelled: await this.cancelBackground(input.taskId ?? '') }
    }
    return this.#read(method, input.agentId ?? 'main')
  }

  #read(method: string, agentId: string): unknown {
    switch (method) {
      case 'timeline.subscribe':
        return {
          epoch: 1,
          seq: this.#seqs.get(agentId) ?? 0,
          page: agentId === 'main' ? mainPage(this.#tasks) : agentPage(),
          submissions: [],
        }
      case 'timeline.unsubscribe':
      case 'turns.cancel':
        return {}
      case 'controls.get':
        return controlsPayload()
      case 'queue.get':
        return { items: [] }
      default:
        throw new Error(`subagent fixture: ${method}`)
    }
  }
}

function SubagentStatusApp() {
  const core = new StatusCore()
  const session = new ThreadSession(core as unknown as CoreClient, THREAD, { warn: () => undefined })
  const panel = signal<{ readonly agentId: string; readonly title: string; readonly type: string } | null>(null)
  const subSession = signal<ThreadSession | null>(null)
  const branch = signal('main')
  const git: StatusGitData = {
    status: {
      branch: 'main',
      detachedAt: null,
      upstream: 'origin/main',
      upstreamStat: { added: 12, removed: 4 },
      added: 12,
      removed: 4,
      dirtyFileCount: 2,
      stagedCount: 0,
    },
    files: [
      { path: 'src/cache.ts', added: 10, removed: 2 },
      { path: 'README.md', added: 2, removed: 2 },
    ],
    branches: ['main', 'feat'],
    busy: false,
  }

  effect(() => {
    void session.start()
    return () => {
      subSession()?.dispose()
      session.dispose()
    }
  })

  const openSubagent = (subagent: {
    readonly agentId: string
    readonly title: string
    readonly type: string
  }): void => {
    core.record(`open:${subagent.agentId}`)
    if (subSession() === null) {
      const next = new ThreadSession(
        core as unknown as CoreClient,
        THREAD,
        { warn: () => undefined },
        undefined,
        subagent.agentId,
      )
      void next.start()
      subSession.set(next)
    }
    panel.set(subagent)
  }

  const closePanel = (): void => {
    panel.set(null)
    subSession()?.dispose()
    subSession.set(null)
  }

  const gitFacts = (): StatusGitData => ({
    ...git,
    branches: branch() === 'feat' ? ['main', 'feat'] : git.branches,
    status: { ...git.status, branch: branch() },
  })

  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1280, height: 800 }} restoreBounds={false}>
      <View style={{ flex: 1, backgroundColor: '#ffffffff' }}>
        <View
          style={{
            height: 28,
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 8,
            backgroundColor: '#eeeeeeff',
          }}
        >
          <Text testID="calls" style={{ fontSize: 11 }}>
            {core.calls().join('|')}
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0, flexDirection: 'row' }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <ThreadView
              session={session}
              title="子代理与状态条"
              workspaceName="测试项目"
              workspacePath="D:\\work\\poietica"
              error={null}
              onOpenSubagent={openSubagent}
              git={gitFacts}
              onOpenReview={() => core.record('review:all')}
              onOpenReviewFile={(path) => core.record(`review:file:${path}`)}
              onSwitchBranch={async (next) => {
                core.record(`branch:switch:${next}`)
                branch.set(next)
                return true
              }}
              onCreateBranch={async (next) => {
                core.record(`branch:create:${next}`)
                return true
              }}
              onRefreshGit={() => core.record('git:refresh')}
              onCommitGit={async (message, stageAll, push) => {
                core.record(`commit:${message}:${String(stageAll)}:${String(push)}`)
              }}
              onPushGit={async () => {
                core.record('git:push')
              }}
              onCancelBackgroundTask={async (taskId) => {
                core.record(`task:${taskId}`)
                return core.cancelBackground(taskId)
              }}
            />
          </View>
          <If when={panel() !== null}>
            <View
              testID="fixture-dock"
              style={{
                width: 460,
                flexShrink: 0,
                minHeight: 0,
                borderLeftWidth: 1,
                borderLeftColor: '#d0d0d0',
                backgroundColor: '#ffffff',
              }}
            >
              <Dock
                offers={[]}
                tabs={() => {
                  const sub = panel()
                  if (sub === null) return []
                  return [
                    {
                      id: `subagent:${sub.agentId}`,
                      title: sub.title,
                      icon: 'MessageSquareText' as const,
                      iconNode: () => (
                        <AgentFace
                          name={sub.type}
                          color={sub.type === '' ? '#888888' : agentColor(sub.type)}
                          status={undefined}
                          idle
                          size={16}
                        />
                      ),
                    },
                  ]
                }}
                activeId={() => {
                  const sub = panel()
                  return sub === null ? null : `subagent:${sub.agentId}`
                }}
                onSelect={() => undefined}
                onClose={() => closePanel()}
                onOpenOffer={() => undefined}
              >
                {() => (
                  <SubagentPanel
                    agentId={panel()?.agentId ?? 'a1'}
                    title={() => panel()?.title ?? ''}
                    type={() => panel()?.type ?? ''}
                    status={() => session.subagents().find((one) => one.agentId === 'a1')?.status}
                    session={() => subSession()}
                    onSteer={async (agentId, text) => {
                      core.record(`steer:${agentId}:${text}`)
                    }}
                    onCancel={async (agentId) => {
                      core.record(`cancel:${agentId}`)
                      return core.cancelSubagent(agentId)
                    }}
                  />
                )}
              </Dock>
            </View>
          </If>
        </View>
      </View>
    </Window>
  )
}

mount(SubagentStatusApp)
