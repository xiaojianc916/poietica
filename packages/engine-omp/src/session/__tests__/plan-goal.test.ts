import { describe, expect, test } from 'bun:test'
import { type AppError, SystemErrorCode } from '@poietica/foundation'
import { EngineErrorCode } from '@poietica/runtime-protocol'
import { planApprovedText, planRejectedText, planRevisionText } from '../../interactions/plan'
import type { SettingsScope } from '../../settings-access'
import {
  applyGoal,
  applyPlanMode,
  type GoalCapableSession,
  type GoalHostActions,
  type PlanCapableSession,
  pauseGoalMode,
  resumeGoalMode,
  settlePlanProposal,
} from '../plan-goal'

function availabilityOf(plan: boolean, goal: boolean): () => { plan: boolean; goal: boolean } {
  return () => ({ plan, goal })
}

const ROOT = undefined as unknown as SettingsScope

interface PlanHarness {
  readonly session: PlanCapableSession
  readonly calls: string[]
  readonly tools: string[]
  planState: { enabled: boolean; planFilePath: string; workflow?: string } | undefined
  readonly referencePaths: string[]
  proposalHandler: ((title: string) => Promise<unknown>) | null
  streaming: boolean
}

function planHarness(active: readonly string[] = ['read', 'write', 'bash', 'eval', 'task', 'goal']): PlanHarness {
  const calls: string[] = []
  const h: PlanHarness = {
    calls,
    tools: [...active],
    planState: undefined,
    referencePaths: [],
    proposalHandler: null,
    streaming: false,
    session: undefined as never,
  }
  const session: PlanCapableSession = {
    getEnabledToolNames: () => [...h.tools],
    hasBuiltInTool: (name) => name === 'write',
    setActiveToolsByName: async (names) => {
      calls.push(`setActiveTools:${names.join(',')}`)
      h.tools.length = 0
      h.tools.push(...names)
    },
    getPlanModeState: () => h.planState,
    setPlanModeState: (state) => {
      calls.push(`setPlanModeState:${state === undefined ? 'off' : 'on'}`)
      h.planState = state
    },
    setPlanProposalHandler: (handler) => {
      calls.push(`setPlanProposalHandler:${handler === null ? 'null' : 'fn'}`)
      h.proposalHandler = handler
    },
    setPlanReferencePath: (path) => {
      calls.push(`setPlanReferencePath:${path}`)
      h.referencePaths.push(path)
    },
    get isStreaming() {
      return h.streaming
    },
    sendPlanModeContext: async () => {
      calls.push('sendPlanModeContext')
    },
  }
  return Object.assign(h, { session })
}

describe('计划模式：进 / 出与工具集', () => {
  test('进模式先落状态再改工具集；只读组 + write，bash/eval/task 被摘掉', async () => {
    const h = planHarness()
    const next = await applyPlanMode({
      session: h.session,
      root: ROOT,
      availability: availabilityOf(true, true),
      enabled: true,
      planTools: undefined,
      onProposal: async () => 'proposal',
    })
    expect(h.calls[0]).toBe('setPlanModeState:on')
    expect(h.calls.indexOf('setPlanModeState:on')).toBeLessThan(
      h.calls.findIndex((c) => c.startsWith('setActiveTools')),
    )
    expect(h.tools).toContain('read')
    expect(h.tools).toContain('write')
    expect(h.tools).not.toContain('bash')
    expect(h.tools).not.toContain('eval')
    expect(h.tools).not.toContain('task')
    expect(h.proposalHandler).not.toBeNull()
    expect(next.planTools).toEqual(['read', 'write', 'bash', 'eval', 'task', 'goal'])
  })

  test('退出模式：处理器置 null、状态清掉、工具集原样还原', async () => {
    const h = planHarness()
    const entered = await applyPlanMode({
      session: h.session,
      root: ROOT,
      availability: availabilityOf(true, true),
      enabled: true,
      planTools: undefined,
      onProposal: async () => 'proposal',
    })
    h.calls.length = 0

    const left = await applyPlanMode({
      session: h.session,
      root: ROOT,
      availability: availabilityOf(true, true),
      enabled: false,
      planTools: entered.planTools,
      onProposal: null,
    })
    expect(h.calls).toEqual([
      'setPlanProposalHandler:null',
      'setPlanModeState:off',
      'setActiveTools:read,write,bash,eval,task,goal',
    ])
    expect(h.tools).toEqual(['read', 'write', 'bash', 'eval', 'task', 'goal'])
    expect(left.planTools).toBeUndefined()
  })

  test('正在流式输出时进模式要把模式上下文 steer 进去', async () => {
    const h = planHarness()
    h.streaming = true
    await applyPlanMode({
      session: h.session,
      root: ROOT,
      availability: availabilityOf(true, true),
      enabled: true,
      planTools: undefined,
      onProposal: async () => 'proposal',
    })
    expect(h.calls).toContain('sendPlanModeContext')
  })

  test('设置里关掉计划模式时进模式抛 engine.plan_unavailable', async () => {
    const h = planHarness()
    const error = await applyPlanMode({
      session: h.session,
      root: ROOT,
      availability: availabilityOf(false, true),
      enabled: true,
      planTools: undefined,
      onProposal: async () => 'proposal',
    }).catch((e: unknown) => e)
    expect((error as AppError).code).toBe(EngineErrorCode.planUnavailable)
    expect(h.calls).toEqual([])
  })
})

describe('计划提交：四档答复', () => {
  const details = { planFilePath: 'local://x-plan.md', title: '重构输入层', planExists: true }

  test('approve：登记参考路径、退模式，交回「计划已确认」', async () => {
    const h = planHarness()
    const handled = await settlePlanProposal({
      session: h.session,
      details,
      markdown: '# 计划正文',
      outcome: { decision: 'approve', feedback: null },
    })
    expect(handled.approved).toBe(true)
    expect(h.referencePaths).toEqual(['local://x-plan.md'])
    expect(h.planState).toBeUndefined()
    expect(h.proposalHandler).toBeNull()
    expect(textOf(handled.result)).toBe(planApprovedText('local://x-plan.md'))
    expect(handled.markdown).toBe('# 计划正文')
  })

  test('revise：留在计划模式，交回人的意见（带路径）', async () => {
    const h = planHarness()
    h.planState = { enabled: true, planFilePath: 'local://x-plan.md' }
    const handled = await settlePlanProposal({
      session: h.session,
      details,
      markdown: '# 计划正文',
      outcome: { decision: 'revise', feedback: '补上回滚方案' },
    })
    expect(handled.approved).toBe(false)
    expect(textOf(handled.result)).toBe(planRevisionText('local://x-plan.md', '补上回滚方案'))
    expect(h.planState?.enabled).toBe(true)
    expect(h.referencePaths).toEqual([])
  })

  test('revise 换了计划文件：把新路径写回计划状态（下一次提交才指着同一份）', async () => {
    const h = planHarness()
    h.planState = { enabled: true, planFilePath: 'local://旧-plan.md', workflow: 'parallel' }
    await settlePlanProposal({
      session: h.session,
      details,
      markdown: '# 计划正文',
      outcome: { decision: 'revise', feedback: '补上回滚方案' },
    })
    expect(h.planState).toEqual({
      enabled: true,
      planFilePath: 'local://x-plan.md',
      workflow: 'parallel',
    })
  })

  test('reject：留在计划模式，交回「不要执行，也不要重新提交」', async () => {
    const h = planHarness()
    h.planState = { enabled: true, planFilePath: 'local://x-plan.md' }
    const handled = await settlePlanProposal({
      session: h.session,
      details,
      markdown: null,
      outcome: { decision: 'reject', feedback: null },
    })
    expect(handled.approved).toBe(false)
    expect(textOf(handled.result)).toBe(planRejectedText('local://x-plan.md'))
    expect(h.planState?.enabled).toBe(true)
  })

  test('dismiss（超时 / 中止 / 取消）与 reject 同效：留在计划模式', async () => {
    const h = planHarness()
    h.planState = { enabled: true, planFilePath: 'local://x-plan.md' }
    const handled = await settlePlanProposal({
      session: h.session,
      details,
      markdown: null,
      outcome: { decision: 'reject', feedback: null },
    })
    expect(handled.approved).toBe(false)
    expect(h.planState?.enabled).toBe(true)
    expect(h.calls).toEqual([])
  })

  test('计划正文读不到时如实为空串，不让这次提交失败', async () => {
    const h = planHarness()
    const handled = await settlePlanProposal({
      session: h.session,
      details,
      markdown: null,
      outcome: { decision: 'approve', feedback: null },
    })
    expect(handled.markdown).toBeNull()
    expect(handled.approved).toBe(true)
  })
})

interface GoalHarness {
  readonly session: GoalCapableSession
  readonly host: GoalHostActions
  readonly calls: string[]
  goalState: unknown
  planMode: boolean
  streaming: boolean
}

function goalHarness(): GoalHarness {
  const calls: string[] = []
  const h: GoalHarness = {
    calls,
    goalState: undefined,
    planMode: false,
    streaming: false,
    session: undefined as never,
    host: undefined as never,
  }
  const put = (objective: string, status: string): unknown => {
    h.goalState = { goal: { objective, status } }
    return h.goalState
  }
  const objectiveNow = (): string => (h.goalState as { goal: { objective: string } }).goal.objective
  const session: GoalCapableSession = {
    hasBuiltInTool: (name) => name === 'goal',
    getPlanModeState: () => (h.planMode ? { enabled: true } : undefined),
    getGoalModeState: () => h.goalState as never,
    setGoalModeState: (state) => {
      if (state === undefined) calls.push('clear')
      h.goalState = state
    },
    goalRuntime: {
      replaceGoal: async ({ objective }) => {
        calls.push(`runtime.replace:${objective}`)
        return put(objective, 'active')
      },
      resumeGoal: async () => {
        calls.push('runtime.resume')
        return put(objectiveNow(), 'active')
      },
      pauseGoal: async () => {
        calls.push('runtime.pause')
        return put(objectiveNow(), 'paused')
      },
    },
    get isStreaming() {
      return h.streaming
    },
    sendGoalModeContext: async () => {
      calls.push('steer')
    },
  }
  const host: GoalHostActions = {
    create: async (objective) => {
      calls.push(`host.create:${objective}`)
      put(objective, 'active')
    },
    resume: async () => {
      calls.push('host.resume')
      put(objectiveNow(), 'active')
    },
    pause: async () => {
      calls.push('host.pause')
      put(objectiveNow(), 'paused')
    },
    drop: async () => {
      calls.push('host.drop')
      h.goalState = undefined
    },
  }
  return Object.assign(h, { session, host })
}

const GOAL_ON = availabilityOf(true, true)

async function errorOf(promise: Promise<unknown>): Promise<AppError | null> {
  return await promise.then(
    () => null,
    (error: unknown) => error as AppError,
  )
}

describe('目标模式：四条路径 + 预检（R-11：建 / 续 / 停 / 弃走目标宿主）', () => {
  test('P1 新建：没有目标时交给宿主建，不自己碰 runtime', async () => {
    const h = goalHarness()
    await applyGoal({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON, goal: '把测试迁完' })
    expect(h.calls).toEqual(['host.create:把测试迁完'])
  })

  test('P2 上一个目标已完成却还挂在状态里：先清残留再建', async () => {
    const h = goalHarness()
    h.goalState = { enabled: true, goal: { objective: '旧目标', status: 'complete' } }
    await applyGoal({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON, goal: '新目标' })
    expect(h.calls).toEqual(['clear', 'host.create:新目标'])
  })

  test('P3 正文没变：什么都不做', async () => {
    const h = goalHarness()
    h.goalState = { goal: { objective: '甲', status: 'active' } }
    await applyGoal({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON, goal: '  甲 ' })
    expect(h.calls).toEqual([])
  })

  test('P4 进行中换正文：runtime.replaceGoal；正在跑时把新目标 steer 进去', async () => {
    const h = goalHarness()
    h.goalState = { goal: { objective: '甲', status: 'active' } }
    h.streaming = true
    await applyGoal({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON, goal: '乙' })
    expect(h.calls).toEqual(['runtime.replace:乙', 'steer'])
  })

  test('P5 已暂停换正文：resume → replace → pause 直接走 runtime，不经宿主（不排续跑）', async () => {
    const h = goalHarness()
    h.goalState = { goal: { objective: '甲', status: 'paused' } }
    await applyGoal({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON, goal: '乙' })
    expect(h.calls).toEqual(['runtime.resume', 'runtime.replace:乙', 'runtime.pause'])
    expect(h.goalState).toMatchObject({ goal: { objective: '乙', status: 'paused' } })
  })

  test('P6 清除：交给宿主 drop，不查可用性', async () => {
    const h = goalHarness()
    h.goalState = { goal: { objective: '甲', status: 'active' } }
    await applyGoal({
      session: h.session,
      host: h.host,
      root: ROOT,
      availability: availabilityOf(true, false),
      goal: null,
    })
    expect(h.calls).toEqual(['host.drop'])
  })

  test('P7 设置里关掉目标模式：建 / 继续抛 engine.goal_unavailable，宿主一下都没碰', async () => {
    const h = goalHarness()
    const off = availabilityOf(true, false)
    const created = await errorOf(
      applyGoal({ session: h.session, host: h.host, root: ROOT, availability: off, goal: '甲' }),
    )
    expect(created?.code).toBe(EngineErrorCode.goalUnavailable)
    h.goalState = { goal: { objective: '甲', status: 'paused' } }
    const resumed = await errorOf(resumeGoalMode({ session: h.session, host: h.host, root: ROOT, availability: off }))
    expect(resumed?.code).toBe(EngineErrorCode.goalUnavailable)
    expect(h.calls).toEqual([])
  })

  test('P8 计划模式中：建 / 继续抛 kernel.conflict，报中文', async () => {
    const h = goalHarness()
    h.planMode = true
    const created = await errorOf(
      applyGoal({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON, goal: '甲' }),
    )
    expect(created?.code).toBe(SystemErrorCode.conflict)
    expect(created?.message).toBe('先退出计划模式，再设定目标')
    h.goalState = { goal: { objective: '甲', status: 'paused' } }
    const resumed = await errorOf(
      resumeGoalMode({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON }),
    )
    expect(resumed?.message).toBe('先退出计划模式，再继续目标')
    expect(h.calls).toEqual([])
  })

  test('P9 暂停 / 继续经宿主；已经是那一档时什么都不做', async () => {
    const h = goalHarness()
    h.goalState = { goal: { objective: '甲', status: 'active' } }
    await pauseGoalMode({ session: h.session, host: h.host })
    await pauseGoalMode({ session: h.session, host: h.host })
    await resumeGoalMode({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON })
    await resumeGoalMode({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON })
    expect(h.calls).toEqual(['host.pause', 'host.resume'])
  })
})

function textOf(result: { readonly content: unknown }): string {
  const content = result.content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((block) => {
      const entry = block as { readonly type?: unknown; readonly text?: unknown }
      return entry.type === 'text' && typeof entry.text === 'string' ? [entry.text] : []
    })
    .join('\n')
}
