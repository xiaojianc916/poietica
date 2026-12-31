import { describe, expect, test } from 'bun:test'
import { AppError } from '@poietica/foundation'
import type { Controls, EngineToolContext, EngineToolSpec, ModelRef } from '@poietica/runtime/contract'
import { registerAgentTools } from '../agent-tools'
import { buildCore, fullDraft, stubWorkspaces, testWorkspace } from './helpers'

const MODELS: readonly { ref: ModelRef; label: string }[] = [
  { ref: { provider: 'anthropic', id: 'claude-sonnet' }, label: 'Claude Sonnet' },
  { ref: { provider: 'openai', id: 'gpt-5' }, label: 'GPT-5' },
]

function controlsOf(model: ModelRef | null | undefined): Controls {
  const levels = model?.provider === 'openai' ? ['low', 'medium', 'high'] : ['off', 'high']
  return {
    model: {
      current: model ?? MODELS[0]!.ref,
      choices: MODELS.map((m) => ({ ...m, reasoning: true, images: true })),
    },
    thinking: { current: null, choices: levels.map((id) => ({ id, label: id })) },
    posture: 'auto-edit',
    planMode: false,
    goal: null,
  } as unknown as Controls
}

function rig() {
  const core = buildCore({ workspaces: stubWorkspaces([testWorkspace('ws1'), testWorkspace('ws2', 'D:/ws2')]) })
  const specs = new Map<string, EngineToolSpec>()
  registerAgentTools({
    tools: {
      register: (spec) => void specs.set(spec.name, spec),
      registerDynamic: (spec) => {
        specs.set(spec.name, spec)
        return { dispose: () => specs.delete(spec.name) }
      },
    },
    service: core.service,
    conversation: core.conversation,
    workspaces: core.workspaces,
    agentRuntime: { draftControls: async (init) => controlsOf(init?.model) },
    clock: core.clock,
    localTimeZone: () => 'Asia/Shanghai',
  })
  const thread = core.conversation.createThread({
    workspaceId: 'ws1',
    title: '用户对话',
    origin: 'user',
    posture: 'auto-edit',
    model: null,
    thinking: null,
  })
  const ctx: EngineToolContext = { cwd: 'D:/ws', signal: new AbortController().signal, sessionKey: thread.id }
  const call = async (name: string, params: unknown, c: EngineToolContext = ctx): Promise<any> => {
    const spec = specs.get(name)
    if (spec === undefined) throw new Error(`没有注册 ${name}`)
    const parsed = spec.parameters.parse(params)
    return JSON.parse((await spec.execute(parsed, c)).text)
  }
  const fails = async (name: string, params: unknown, c: EngineToolContext = ctx): Promise<AppError> => {
    try {
      await call(name, params, c)
    } catch (e) {
      if (e instanceof AppError) return e
      throw e
    }
    throw new Error(`${name} 应当失败`)
  }
  return { ...core, specs, thread, ctx, call, fails }
}

const DAILY = { type: 'cron', cron: '0 9 * * *' } as const

describe('R-15 定时任务 agent 工具', () => {
  test('T7 thread=this：每次运行续用这条对话；配别的工作区报错', async () => {
    const { call, fails, thread, db } = rig()
    const v = await call('automation_create', {
      title: '回头看',
      prompt: '构建好了没',
      schedule: { type: 'manual' },
      thread: 'this',
    })
    expect(v).toMatchObject({ thread: 'this', threadId: thread.id })
    const e = await fails('automation_create', {
      title: 'x',
      prompt: 'y',
      schedule: DAILY,
      thread: 'this',
      workspaceId: 'ws2',
    })
    expect(e.message).toContain('this')
    db.close()
  })

  test('T9 定时任务运行中：不许建、改、删、手动运行；查询与汇报照常', async () => {
    const { call, fails, service, db } = rig()
    const a = service.create(fullDraft({ workspaceId: 'ws1' }))
    const run = await service.runNow(a.id)
    const inRun: EngineToolContext = { cwd: 'D:/ws', signal: new AbortController().signal, sessionKey: run.threadId! }
    for (const [name, params] of [
      ['automation_create', { title: 'x', prompt: 'y', schedule: DAILY }],
      ['automation_update', { id: a.id, title: 'z' }],
      ['automation_delete', { id: a.id }],
      ['automation_run', { id: a.id }],
    ] as const) {
      expect((await fails(name, params, inRun)).code).toBe('automations.forbidden_in_run')
    }
    expect(await call('automation_list', {}, inRun)).toHaveLength(1)
    expect((await call('automation_runs', { id: a.id }, inRun)).runs).toHaveLength(1)
    expect(await call('automation_report', { summary: '一切正常' }, inRun)).toMatchObject({ reported: true })
    db.close()
  })

  test('T13 运行中：pause_self 只停后续排程；别的管理操作仍拒绝', async () => {
    const { call, fails, service, ctx, db } = rig()
    const created = service.create(
      fullDraft({ title: '巡检', schedule: { cron: '*/1 * * * *', at: null, timeZone: 'UTC' } }),
    )
    const run = await service.runNow(created.id)
    const runCtx = { ...ctx, sessionKey: run.threadId! }

    const paused = await call('automation_pause_self', {}, runCtx)
    expect(paused).toMatchObject({ id: created.id, title: '巡检', enabled: false })
    expect(service.get(created.id).enabled).toBe(false)

    const e = await fails('automation_update', { id: created.id, title: '改名' }, runCtx)
    expect(e.code).toBe('automations.forbidden_in_run')
    db.close()
  })
})
