import { describe, expect, test } from 'bun:test'
import { type AppError, SystemErrorCode } from '@poietica/foundation'
import { EngineErrorCode } from '@poietica/runtime-protocol'
import type { SettingsScope } from '../../settings-access'
import {
  applyGoal,
  applyPlanMode,
  type GoalCapableSession,
  type GoalHostActions,
  type PlanCapableSession,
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
  test('进模式：状态落上、只读组 + write，bash/eval/task 被摘掉', async () => {
    const h = planHarness()
    const next = await applyPlanMode({
      session: h.session,
      root: ROOT,
      availability: availabilityOf(true, true),
      enabled: true,
      planTools: undefined,
      onProposal: async () => 'proposal',
    })
    expect(h.planState?.enabled).toBe(true)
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
    expect(h.planState).toBeUndefined()
    expect(h.proposalHandler).toBeNull()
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

describe('计划提交：四档答复的边界', () => {
  const details = { planFilePath: 'local://x-plan.md', title: '重构输入层', planExists: true }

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

  test('P3 正文没变：什么都不做', async () => {
    const h = goalHarness()
    h.goalState = { goal: { objective: '甲', status: 'active' } }
    await applyGoal({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON, goal: '  甲 ' })
    expect(h.calls).toEqual([])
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
    expect(created?.message).toContain('计划模式')
    h.goalState = { goal: { objective: '甲', status: 'paused' } }
    const resumed = await errorOf(
      resumeGoalMode({ session: h.session, host: h.host, root: ROOT, availability: GOAL_ON }),
    )
    expect(resumed?.code).toBe(SystemErrorCode.conflict)
    expect(resumed?.message).toContain('计划模式')
    expect(h.calls).toEqual([])
  })
})
