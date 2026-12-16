import { type AutomationOpenRequest, AutomationsPage } from '@poietica/feature-automations/ui-nsh'
import type { AutomationRunView, AutomationView } from '@poietica/feature-automations/ui-nsh/editor'
import { AutomationsSession } from '@poietica/feature-automations/ui-nsh/session'
import { effect, mount, signal, Text, View } from 'nsh'
import { Window } from 'nsh/desktop'

/*
 * 自动化页夹具：两条任务（一条周期 + 一条已暂停的一次性）、各一条运行记录，另带一条空目录分支
 * 走不到（`automations` 非空）。模板画廊与新建/编辑都走真页面。
 */

const HOUR = 3_600_000

function at(hoursFromNow: number): number {
  return Date.now() + hoursFromNow * HOUR
}

const AUTOMATIONS: AutomationView[] = [
  {
    id: 'a1',
    title: '每日 CI 巡检',
    prompt: '汇总上一个工作日以来的提交、模块变化与 CI 状态，给出一条不超过 6 条的摘要。',
    schedule: { cron: '0 9 * * 1-5', at: null, timeZone: 'Asia/Shanghai', rule: null },
    workspaceId: 'w1',
    posture: 'auto-edit',
    model: null,
    thinking: null,
    threadMode: 'new',
    threadId: null,
    notify: 'attention',
    catchUp: true,
    enabled: true,
    createdAt: at(-72),
    updatedAt: at(-2),
    nextRunAt: at(20),
    issue: null,
    runCount: 3,
    dispatchStatus: 'idle',
    retryAt: null,
    lastError: null,
    lastRun: null,
  },
  {
    id: 'a2',
    title: '发布简报',
    prompt: '整理本周合并的 PR 与 commit，按功能、修复、体验、工程改进四类归纳。',
    schedule: { cron: null, at: at(48), timeZone: 'Asia/Shanghai', rule: null },
    workspaceId: 'w1',
    posture: 'ask',
    model: { provider: 'magpie', id: 'claude-sonnet-4-5' },
    thinking: 'high',
    threadMode: 'continue',
    threadId: 't1',
    notify: 'always',
    catchUp: false,
    enabled: false,
    createdAt: at(-30),
    updatedAt: at(-30),
    nextRunAt: null,
    issue: '任务记着的时区无效。',
    runCount: 1,
    dispatchStatus: 'failed_to_dispatch',
    retryAt: at(0.5),
    lastError: 'core 暂时不可用',
    lastRun: null,
  },
]

const RUNS: Record<string, AutomationRunView[]> = {
  a1: [
    {
      id: 'r1',
      automationId: 'a1',
      threadId: 't1',
      trigger: 'schedule',
      scheduledFor: at(-4),
      startedAt: at(-4),
      settledAt: at(-3.8),
      outcome: 'succeeded',
      message: null,
      summary: '今天没有新的高风险变更。',
      attention: false,
    },
    {
      id: 'r2',
      automationId: 'a1',
      threadId: null,
      trigger: 'manual',
      scheduledFor: null,
      startedAt: at(-8),
      settledAt: at(-7.9),
      outcome: 'failed',
      message: '派发失败：core 暂时不可用',
      summary: null,
      attention: true,
    },
  ],
  a2: [],
}

const CONTROLS = {
  model: {
    current: { provider: 'magpie', id: 'claude-sonnet-4-5' },
    choices: [
      { ref: { provider: 'magpie', id: 'claude-sonnet-4-5' }, label: 'Claude Sonnet 4.5' },
      { ref: { provider: 'magpie', id: 'gpt-5' }, label: 'GPT-5' },
    ],
  },
  thinking: {
    current: 'medium',
    choices: [
      { id: 'low', label: '低' },
      { id: 'medium', label: '中' },
      { id: 'high', label: '高' },
    ],
  },
  posture: 'auto-edit',
  planMode: false,
  goal: null,
  available: { plan: false, goal: false },
  context: null,
}

class FixtureCore {
  readonly lastCall = signal('')
  readonly saved = signal<readonly string[]>([])
  readonly removed = signal<readonly string[]>([])
  #rows: AutomationView[] = AUTOMATIONS.map((row) => ({ ...row }))

  on(): () => void {
    return () => undefined
  }

  async request<T>(method: string, params?: unknown): Promise<T> {
    this.lastCall.set(method)
    if (method === 'automations.list') return { automations: this.#rows } as T
    if (method === 'automations.runs') {
      const id = (params as { automationId: string }).automationId
      return { runs: RUNS[id] ?? [] } as T
    }
    if (method === 'automations.previewSchedule') {
      return { times: [at(20), at(44)], problem: null } as T
    }
    if (method === 'controls.draft') return CONTROLS as T
    if (method === 'automations.create') {
      const draft = params as Partial<AutomationView>
      this.saved.update((held) => [...held, `create:${draft.title ?? ''}`])
      this.#rows = [
        {
          ...(AUTOMATIONS[0] as AutomationView),
          ...draft,
          id: 'a3',
          enabled: true,
          runCount: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          nextRunAt: at(24),
          issue: null,
          dispatchStatus: 'idle',
          retryAt: null,
          lastError: null,
          lastRun: null,
        },
      ]
      return this.#rows[0] as T
    }
    if (method === 'automations.update') {
      const patch = (params as { automationId: string; patch: { title: string } }).patch
      this.saved.update((held) => [...held, `update:${patch.title}`])
      return this.#rows[0] as T
    }
    if (method === 'automations.setEnabled') {
      const change = params as { automationId: string; enabled: boolean }
      this.saved.update((held) => [...held, `enable:${change.automationId}:${String(change.enabled)}`])
      this.#rows = this.#rows.map((row) => (row.id === change.automationId ? { ...row, enabled: change.enabled } : row))
      return (this.#rows.find((row) => row.id === change.automationId) ?? this.#rows[0]) as T
    }
    if (method === 'automations.runNow') {
      const id = (params as { automationId: string }).automationId
      this.saved.update((held) => [...held, `run:${id}`])
      return {
        id: 'r9',
        automationId: id,
        threadId: null,
        trigger: 'manual',
        scheduledFor: null,
        startedAt: Date.now(),
        settledAt: null,
        outcome: 'running',
        message: null,
        summary: null,
        attention: false,
      } as T
    }
    if (method === 'automations.remove') {
      const id = (params as { automationId: string }).automationId
      this.removed.update((held) => [...held, id])
      this.#rows = this.#rows.filter((row) => row.id !== id)
      return {} as T
    }
    if (method === 'automations.cancelRun') {
      this.saved.update((held) => [...held, `cancel:${(params as { runId: string }).runId}`])
      return {} as T
    }
    throw new Error(`fixture core: ${method}`)
  }
}

const core = new FixtureCore()
const session = new AutomationsSession(core)

function AutomationsApp() {
  const request = signal<AutomationOpenRequest | null>(null)
  effect(() => {
    void session.start()
    return () => session.dispose()
  })
  return (
    <Window id="main" title="Poietica" frame="none" defaultSize={{ width: 1100, height: 900 }} restoreBounds={false}>
      <View style={{ width: 1100, height: 900, flexDirection: 'column' }}>
        <View style={{ height: 28, flexDirection: 'row', gap: 8, paddingHorizontal: 8, alignItems: 'center' }}>
          <Text testID="fixture-last-call" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.lastCall()}
          </Text>
          <Text testID="fixture-saved" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.saved().join('|')}
          </Text>
          <Text testID="fixture-removed" style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}>
            {core.removed().join('|')}
          </Text>
          <Text
            testID="fixture-request"
            role="button"
            accessibilityLabel="预填定时任务"
            onPress={() => {
              request.set({
                id: 1,
                draft: {
                  title: '从对话预填',
                  prompt: '第一条用户消息',
                  schedule: { cron: '0 9 * * *', at: null, timeZone: 'Asia/Shanghai' },
                  workspaceId: 'w1',
                  posture: 'auto-edit',
                  model: null,
                  thinking: null,
                  threadMode: 'new',
                  threadId: null,
                  notify: 'attention',
                  catchUp: true,
                },
              })
            }}
            style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}
          >
            预填
          </Text>
          <Text
            testID="fixture-open-existing"
            role="button"
            accessibilityLabel="打开已有任务"
            onPress={() => {
              request.set({ id: 2, draft: null, automationId: 'a1' })
            }}
            style={{ fontSize: 11, lineHeight: 15, color: '#888888' }}
          >
            打开已有
          </Text>
        </View>
        <View style={{ flex: 1, minHeight: 0 }}>
          <AutomationsPage
            session={session}
            workspaces={[
              { id: 'w1', name: 'poietica' },
              { id: 'w2', name: 'Veylo' },
            ]}
            activeWorkspaceId="w1"
            onOpenThread={() => undefined}
            onAddWorkspace={() => undefined}
            request={() => request()}
            onRequestConsumed={(id) => {
              if (request()?.id === id) request.set(null)
            }}
          />
        </View>
      </View>
    </Window>
  )
}

mount(AutomationsApp)
