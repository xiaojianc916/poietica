import { AutomationsSession } from '@poietica/feature-automations/ui-nsh/session'
import { AUTOMATION_TOOL_NAME, AutomationToolCard } from '@poietica/feature-automations/ui-nsh/tool-card'
import { ThreadSession, ThreadView, type ToolCardRenderer } from '@poietica/feature-conversation/ui-nsh'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'
import type { CoreClient } from '../host/core-client'

/*
 * 对话里「定时任务」工具卡的动态夹具：真实 ThreadSession（假 Core 一张含 automation_* 调用的页）
 * + 真实 AutomationsSession（两条任务，a1 启用、a2 暂停）+ 真实 AutomationToolCard。
 * 点任务卡上的「打开任务 / 立即运行 / 查看这次运行」的动作写到顶部调试条供断言。
 */

const THREAD = 'live-thread'
const TZ = 'Asia/Shanghai'
const NOW = Date.parse('2026-05-04T07:30:00+08:00')

function taskView(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'a1',
    title: '每日 CI 巡检',
    prompt: '检查 main 分支最近的 CI 失败\n汇总原因',
    enabled: true,
    schedule: { type: 'cron', cron: '0 9 * * 1-5', timeZone: TZ },
    nextRunAt: '2026-05-04T09:00:00+08:00',
    workspace: { id: 'ws1', name: 'poietica' },
    model: { provider: 'anthropic', id: 'claude-sonnet', label: 'Claude Sonnet' },
    thinking: 'high',
    posture: 'auto-edit',
    thread: 'new',
    threadId: null,
    notify: 'attention',
    catchUp: true,
    issue: null,
    lastRun: null,
    upcoming: ['2026-05-04T09:00:00+08:00', '2026-05-05T09:00:00+08:00', '2026-05-06T09:00:00+08:00'],
    ...over,
  }
}

const LIST_TASKS = [
  taskView(),
  taskView({
    id: 'a2',
    title: '发布简报',
    enabled: false,
    schedule: { type: 'once', at: '2026-05-05T09:00:00+08:00', timeZone: TZ },
    nextRunAt: null,
    upcoming: [],
  }),
]

const PAGE = {
  items: [
    {
      kind: 'turn',
      turnId: 't1',
      ordinal: 1,
      state: 'running',
      origin: { kind: 'user' },
      prompt: '帮我设个每日巡检的定时任务',
      steps: [
        {
          stepId: 's0',
          state: 'running',
          frames: [
            {
              kind: 'tool',
              frameId: 'auto-create',
              toolCallId: 'c1',
              name: 'automation_create',
              state: 'done',
              input: { title: '每日 CI 巡检' },
              output: { content: [{ type: 'text', text: JSON.stringify(taskView()) }] },
            },
            {
              kind: 'tool',
              frameId: 'auto-list',
              toolCallId: 'c2',
              name: 'automation_list',
              state: 'done',
              input: {},
              output: { content: [{ type: 'text', text: JSON.stringify(LIST_TASKS) }] },
            },
            {
              kind: 'tool',
              frameId: 'auto-run',
              toolCallId: 'c3',
              name: 'automation_run',
              state: 'done',
              input: { id: 'a1' },
              output: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      id: 'a1',
                      title: '每日 CI 巡检',
                      run: { id: 'r1', outcome: 'running', threadId: 't9' },
                    }),
                  },
                ],
              },
            },
            {
              kind: 'tool',
              frameId: 'auto-fail',
              toolCallId: 'c4',
              name: 'automation_delete',
              state: 'error',
              input: { id: 'a1' },
              output: { content: [{ type: 'text', text: '定时任务运行中不能删除' }] },
              error: '定时任务运行中不能删除',
            },
            {
              kind: 'tool',
              frameId: 'auto-ghost',
              toolCallId: 'c5',
              name: 'automation_update',
              state: 'done',
              input: { id: 'ghost', title: '幽灵任务', enabled: false },
              output: {
                content: [{ type: 'text', text: JSON.stringify(taskView({ id: 'ghost', title: '幽灵任务' })) }],
              },
            },
            {
              kind: 'tool',
              frameId: 'auto-running',
              toolCallId: 'c6',
              name: 'automation_create',
              state: 'running',
              input: { title: '巡检' },
            },
          ],
        },
      ],
    },
  ],
  interactions: [],
  hasMoreOlder: false,
}

class FixtureCore {
  readonly actions = signal<readonly string[]>([])
  readonly #listeners = new Map<string, Set<(params: unknown) => void>>()
  #seq = 0

  on(method: string, listener: (params: unknown) => void): () => void {
    const held = this.#listeners.get(method) ?? new Set<(params: unknown) => void>()
    held.add(listener)
    this.#listeners.set(method, held)
    return () => held.delete(listener)
  }

  emit(method: string, params: unknown): void {
    for (const listener of this.#listeners.get(method) ?? []) listener(params)
  }

  record(action: string): void {
    this.actions.update((held) => [...held, action])
  }

  /** 把还在跑的那条 automation_create 落定：行要原地从「正在创建」变成带展开面的任务卡。 */
  completeRunning(): void {
    this.#seq += 1
    this.emit('timeline.events', {
      threadId: THREAD,
      agentId: 'main',
      epoch: 1,
      seq: this.#seq,
      events: [
        {
          type: 'item.completed',
          durability: 'committed',
          turnId: 't1',
          frame: {
            kind: 'tool',
            frameId: 'auto-running',
            toolCallId: 'c6',
            name: 'automation_create',
            state: 'done',
            input: { title: '巡检' },
            output: {
              content: [{ type: 'text', text: JSON.stringify(taskView({ id: 'a1', title: '巡检任务' })) }],
            },
          },
        },
      ],
    })
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    if (method === 'timeline.subscribe') {
      return { epoch: 1, seq: 0, page: PAGE, submissions: [] } as T
    }
    if (method === 'automations.list') return { automations: LIST_TASKS } as T
    if (method === 'automations.runs') return { runs: [] } as T
    if (method === 'automations.runNow') {
      const automationId = (params as { automationId: string }).automationId
      return {
        id: 'r9',
        automationId,
        threadId: null,
        trigger: 'manual',
        scheduledFor: null,
        startedAt: NOW,
        settledAt: null,
        outcome: 'running',
        message: null,
        summary: null,
        attention: false,
      } as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

function AutomationToolApp() {
  const core = new FixtureCore()
  const session = new ThreadSession(core as unknown as CoreClient, THREAD)
  const automations = new AutomationsSession(core)
  effect(() => {
    void session.start()
    void automations.start()
    return () => {
      session.dispose()
      automations.dispose()
    }
  })

  const renderer: ToolCardRenderer = {
    handles: (name) => AUTOMATION_TOOL_NAME.test(name),
    render: (args) => (
      <AutomationToolCard
        row={args.row}
        open={args.open}
        hovered={args.hovered}
        hoveredLink={args.hoveredLink}
        onToggle={args.onToggle}
        onHover={args.onHover}
        onHoverLink={args.onHoverLink}
        exists={(id) => automations.items().some((row) => row.id === id)}
        onOpenAutomation={(id) => core.record(`open:${id}`)}
        onRunNow={(id) => core.record(`run:${id}`)}
        onOpenThread={(threadId) => core.record(`thread:${threadId}`)}
        now={() => NOW}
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
            testID="fixture-complete-running"
            role="button"
            accessibilityLabel="落定运行中的调用"
            onPress={() => core.completeRunning()}
            style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}
          >
            落定
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <ThreadView
            session={session}
            title="工具卡测试"
            workspaceName="poietica"
            error={null}
            toolRenderer={renderer}
          />
        </View>
      </View>
    </Window>
  )
}

mount(AutomationToolApp)
