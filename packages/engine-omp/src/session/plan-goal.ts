import { AppError, SystemErrorCode } from '@poietica/foundation'
import { EngineErrorCode } from '@poietica/runtime-protocol'
import { type PlanOutcome, planApprovedText, planRejectedText, planRevisionText } from '../interactions/plan'
import type { SettingsScope } from '../settings-access'
import { readSetting } from '../settings-access'

const PLAN_MODE_STRIP: ReadonlySet<string> = new Set(['bash', 'eval', 'task'])

export const DEFAULT_PLAN_FILE = 'local://PLAN.md'

const PLAN_ENABLED_PATH = 'plan.enabled'
const GOAL_ENABLED_PATH = 'goal.enabled'

export interface PlanCapableSession {
  getEnabledToolNames(): string[]
  hasBuiltInTool(name: string): boolean
  setActiveToolsByName(toolNames: string[]): Promise<void>
  getPlanModeState(): { enabled: boolean; planFilePath: string; workflow?: string } | undefined
  setPlanModeState(
    state: { enabled: boolean; planFilePath: string; workflow?: string; reentry?: boolean } | undefined,
  ): void
  setPlanProposalHandler(handler: ((title: string) => Promise<unknown>) | null): void
  setPlanReferencePath(path: string): void
  get isStreaming(): boolean
  sendPlanModeContext(options?: { deliverAs?: 'steer' | 'followUp' | 'nextTurn' | 'aside' }): Promise<void>
}

export interface PlanArtifactSession {
  readonly sessionId: string
  readonly sessionManager: {
    getArtifactsDir(): string | null
    getSessionId(): string
    getCwd(): string
  }
}

export interface GoalCapableSession {
  hasBuiltInTool(name: string): boolean
  getPlanModeState(): { enabled: boolean } | undefined
  getGoalModeState(): { goal: { status: string } } | undefined
  setGoalModeState(state: unknown): void
  readonly goalRuntime: {
    replaceGoal(input: { objective: string }): Promise<unknown>
    resumeGoal(): Promise<unknown>
    pauseGoal(): Promise<unknown>
  }
  get isStreaming(): boolean
  sendGoalModeContext(options?: { deliverAs?: 'steer' | 'followUp' | 'nextTurn' | 'aside' }): Promise<void>
}

export interface GoalHostActions {
  create(objective: string): Promise<void>
  resume(): Promise<void>
  pause(): Promise<void>
  drop(): Promise<void>
}

export type Availability = { readonly plan: boolean; readonly goal: boolean }
export type AvailabilityReader = () => Availability

export function availabilityOf(root: SettingsScope): Availability {
  return { plan: readSetting(root, PLAN_ENABLED_PATH) === true, goal: readSetting(root, GOAL_ENABLED_PATH) === true }
}

function requireAvailable(reader: AvailabilityReader, which: 'plan' | 'goal'): void {
  if (reader()[which]) return
  throw new AppError(
    which === 'plan' ? EngineErrorCode.planUnavailable : EngineErrorCode.goalUnavailable,
    which === 'plan' ? '计划模式已在 Agent 设置里关闭' : '目标模式已在 Agent 设置里关闭',
  )
}

export async function applyPlanMode(input: {
  readonly session: PlanCapableSession
  readonly root: SettingsScope
  readonly enabled: boolean
  readonly planTools: readonly string[] | undefined
  readonly onProposal: ((title: string) => Promise<unknown>) | null
  readonly availability?: AvailabilityReader
}): Promise<{ readonly planTools: readonly string[] | undefined }> {
  const { session } = input
  requireAvailable(input.availability ?? (() => availabilityOf(input.root)), 'plan')

  if (!input.enabled) {
    session.setPlanProposalHandler(null)
    session.setPlanModeState(undefined)
    if (input.planTools !== undefined) await session.setActiveToolsByName([...input.planTools])
    return { planTools: undefined }
  }

  const active = session.getEnabledToolNames()
  const planTools = input.planTools ?? active
  const state = session.getPlanModeState()
  session.setPlanModeState({
    enabled: true,
    planFilePath: state?.planFilePath ?? DEFAULT_PLAN_FILE,
    workflow: state?.workflow ?? 'parallel',
    reentry: state !== undefined,
  })
  const readonly = active.filter((name) => !PLAN_MODE_STRIP.has(name))
  await session.setActiveToolsByName(session.hasBuiltInTool('write') ? [...new Set([...readonly, 'write'])] : readonly)
  session.setPlanProposalHandler(input.onProposal)
  if (session.isStreaming) await session.sendPlanModeContext({ deliverAs: 'steer' })
  return { planTools }
}

export interface PlanProposalDetails {
  readonly planFilePath: string
  readonly title: string
  readonly planExists: boolean
}

export interface PlanProposalHandled {
  readonly result: {
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
    readonly details: unknown
  }
  readonly approved: boolean
  readonly feedback: string | null
  readonly markdown: string | null
}

export async function settlePlanProposal(input: {
  readonly session: PlanCapableSession
  readonly details: PlanProposalDetails
  readonly markdown: string | null
  readonly outcome: PlanOutcome
}): Promise<PlanProposalHandled> {
  const { details, markdown } = input
  const text = (body: string): PlanProposalHandled => ({
    result: { content: [{ type: 'text' as const, text: body }], details },
    approved: false,
    feedback: input.outcome.feedback,
    markdown,
  })

  if (input.outcome.decision === 'revise') {
    const feedback = input.outcome.feedback ?? ''
    const state = input.session.getPlanModeState()
    if (state !== undefined && state.planFilePath !== details.planFilePath) {
      input.session.setPlanModeState({ ...state, planFilePath: details.planFilePath })
    }
    return { ...text(planRevisionText(details.planFilePath, feedback)), feedback }
  }
  if (input.outcome.decision === 'reject') return text(planRejectedText(details.planFilePath))

  input.session.setPlanReferencePath(details.planFilePath)
  input.session.setPlanProposalHandler(null)
  input.session.setPlanModeState(undefined)
  return {
    result: {
      content: [{ type: 'text' as const, text: planApprovedText(details.planFilePath) }],
      details,
    },
    approved: true,
    feedback: null,
    markdown,
  }
}

export async function applyGoal(input: {
  readonly session: GoalCapableSession
  readonly host: GoalHostActions
  readonly root: SettingsScope
  readonly goal: string | null
  readonly availability?: AvailabilityReader
}): Promise<void> {
  const { session, host } = input

  if (input.goal === null) {
    await host.drop()
    return
  }

  requireCanEnter(input, '先退出计划模式，再设定目标')
  const objective = input.goal.trim()
  const current = goalOf(session.getGoalModeState())

  if (current === undefined || current.status === 'complete' || current.status === 'dropped') {
    if (current !== undefined) session.setGoalModeState(undefined)
    await host.create(objective)
    return
  }
  if (current.objective === objective) return
  if (current.status === 'paused') {
    await replacePausedGoal(session, objective)
    return
  }
  session.setGoalModeState(await session.goalRuntime.replaceGoal({ objective }))
  if (session.isStreaming) await session.sendGoalModeContext({ deliverAs: 'steer' })
}

export async function pauseGoalMode(input: {
  readonly session: GoalCapableSession
  readonly host: GoalHostActions
}): Promise<void> {
  const status = goalOf(input.session.getGoalModeState())?.status
  if (status === 'paused') return
  if (!isRunning(status)) throw new AppError(SystemErrorCode.notFound, '这条对话没有进行中的目标')
  await input.host.pause()
}

export async function resumeGoalMode(input: {
  readonly session: GoalCapableSession
  readonly host: GoalHostActions
  readonly root: SettingsScope
  readonly availability?: AvailabilityReader
}): Promise<void> {
  const status = goalOf(input.session.getGoalModeState())?.status
  if (isRunning(status)) return
  if (status !== 'paused') throw new AppError(SystemErrorCode.notFound, '这条对话没有已暂停的目标')
  requireCanEnter(input, '先退出计划模式，再继续目标')
  await input.host.resume()
}

function requireCanEnter(
  input: {
    readonly session: GoalCapableSession
    readonly root: SettingsScope
    readonly availability?: AvailabilityReader
  },
  planModeMessage: string,
): void {
  requireAvailable(input.availability ?? (() => availabilityOf(input.root)), 'goal')
  if (!input.session.hasBuiltInTool('goal')) {
    throw new AppError(EngineErrorCode.goalUnavailable, '这条会话没有 goal 工具')
  }
  if (input.session.getPlanModeState()?.enabled === true) throw new AppError(SystemErrorCode.conflict, planModeMessage)
}

async function replacePausedGoal(session: GoalCapableSession, objective: string): Promise<void> {
  await session.goalRuntime.resumeGoal()
  try {
    await session.goalRuntime.replaceGoal({ objective })
  } finally {
    session.setGoalModeState(await session.goalRuntime.pauseGoal())
  }
}

function isRunning(status: string | undefined): boolean {
  return status === 'active' || status === 'budget-limited'
}

function goalOf(state: unknown): { readonly objective: string; readonly status: string } | undefined {
  const goal = (state as { goal?: { objective?: unknown; status?: unknown } } | undefined)?.goal
  if (typeof goal?.objective !== 'string' || typeof goal.status !== 'string') return undefined
  return { objective: goal.objective, status: goal.status }
}
