import type { Clock, Disposable, Logger } from '@poietica/foundation'
import type { Automation, AutomationRun, RunTrigger } from '../contract/entities'
import type { AutomationsRepository } from './repository'
import type { Runner } from './runner'
import { isOnceSchedule, nextOf, PROBLEM_TEXT } from './schedule'

export const OVERLAP_MESSAGE = '上一次运行还没结束，跳过这一次'
export const MISSED_MESSAGE = '错过：计划时间应用没有运行'
export const LATE_MESSAGE = '错过：计划时间电脑在睡眠或应用被挂起'

export const LATE_GRACE_MS = 5 * 60_000
export const MAX_TIMER_DELAY_MS = 2_147_483_647

export interface Scheduler {
  repairOnStartup(): void
  tick(): Promise<void>
  refresh(): void
  start(): Disposable
}

export function scheduleOf(
  automation: Pick<Automation, 'schedule'>,
  now: number,
): { readonly next: number | null; readonly issue: string | null } {
  const result = nextOf(automation.schedule, now)
  if (result.problem === null || result.problem === 'in_past') return { next: result.next, issue: null }
  return { next: null, issue: PROBLEM_TEXT[result.problem] }
}

const isOnce = (a: Pick<Automation, 'schedule'>): boolean => isOnceSchedule(a.schedule)

export function scheduledRunId(automationId: string, scheduledFor: number): string {
  return `${automationId}:${scheduledFor}`
}

export function createScheduler(d: {
  readonly repo: AutomationsRepository
  readonly runner: Runner
  readonly clock: Clock
  readonly logger: Logger
}): Scheduler {
  const { clock, logger, repo, runner } = d
  let started = false
  let armed: Disposable | null = null
  let inFlight: Promise<void> | null = null
  let rerun = false

  interface Plan {
    readonly next: number | null
    readonly issue: string | null
    readonly finalize: boolean
  }

  const planOf = (a: Automation, now: number, runCount = a.runCount): Plan => {
    const { next, issue } = scheduleOf(a, now)
    const ended = a.endAt !== null && (next === null || next > a.endAt)
    const exhausted = a.maxRuns !== null && runCount >= a.maxRuns
    if (ended || exhausted) return { next: null, issue, finalize: true }
    return { next, issue, finalize: isOnce(a) && next === null }
  }

  const advance = (a: Automation): void => {
    const now = clock.now()
    const plan = planOf(a, now)
    repo.setNextRun(a.id, plan.next, now)
    repo.setIssue(a.id, plan.issue, now)
    if (plan.finalize) repo.setEnabled(a.id, false, now)
  }

  const skipAndAdvance = (a: Automation, trigger: RunTrigger, scheduledFor: number | null, message: string): void => {
    const now = clock.now()
    const plan = planOf(a, now)
    runner.skip(a, trigger, scheduledFor, message)
    repo.setIssue(a.id, plan.issue, now)
    repo.markSkipped(a.id, { at: now, nextRunAt: plan.next, finalize: plan.finalize })
  }

  const dispatched = (a: Automation): void => {
    const now = clock.now()
    const plan = planOf(a, now, a.runCount + 1)
    repo.markDispatched(a.id, { dispatchedAt: now, nextRunAt: plan.next })
    repo.setIssue(a.id, plan.issue, now)
    if (plan.finalize) repo.setEnabled(a.id, false, now)
  }

  const failedToDispatch = (a: Automation, message: string): void => {
    const { next } = scheduleOf(a, clock.now())
    repo.markDispatchFailed(a.id, {
      failedAt: clock.now(),
      error: message,
      kind: 'transient',
      nextRunAt: next,
    })
  }

  const hasSettledLedger = (a: Automation, scheduledFor: number, now: number): boolean => {
    const existing = repo.getRun(scheduledRunId(a.id, scheduledFor))
    if (existing === null || existing.dispatchStatus === 'failed_to_dispatch') return false
    const { next, issue } = scheduleOf(a, now)
    repo.setIssue(a.id, issue, now)
    repo.markSkipped(a.id, { at: now, nextRunAt: isOnce(a) ? null : next, finalize: isOnce(a) })
    return true
  }

  const isMissed = (a: Automation, now: number, retrying: boolean): boolean =>
    !retrying && a.nextRunAt !== null && a.nextRunAt <= now - LATE_GRACE_MS

  const handleMissed = (a: Automation, scheduledFor: number, retrying: boolean, now: number): boolean => {
    if (!isMissed(a, now, retrying)) return false
    if (isOnce(a) && a.runCount > 0) {
      skipAndAdvance(a, 'schedule', scheduledFor, MISSED_MESSAGE)
      return true
    }
    if (!a.catchUp) {
      skipAndAdvance(a, 'schedule', scheduledFor, LATE_MESSAGE)
      return true
    }
    return false
  }

  const settleLaunch = (a: Automation, run: AutomationRun, trigger: RunTrigger, scheduledFor: number): void => {
    if (run.outcome === 'failed' && run.dispatchStatus === 'failed_to_dispatch') {
      failedToDispatch(a, run.message ?? '派发失败')
      return
    }
    if (run.outcome === 'skipped') {
      skipAndAdvance(a, trigger, scheduledFor, run.message ?? OVERLAP_MESSAGE)
      return
    }
    dispatched(a)
  }

  const launchPlanOf = (
    a: Automation,
    now: number,
  ): { readonly scheduledFor: number; readonly trigger: RunTrigger } | null => {
    const retrying = a.retryAt !== null
    const scheduledFor = a.nextRunAt ?? a.retryAt
    if (scheduledFor === null) {
      repo.markSkipped(a.id, { at: now, nextRunAt: null, finalize: isOnce(a) })
      return null
    }
    if (hasSettledLedger(a, scheduledFor, now)) return null
    const missed = isMissed(a, now, retrying)
    if (handleMissed(a, scheduledFor, retrying, now)) return null
    if (runner.isRunning(a.id)) {
      skipAndAdvance(a, 'schedule', scheduledFor, OVERLAP_MESSAGE)
      return null
    }
    return { scheduledFor, trigger: retrying ? 'schedule' : missed ? 'catch_up' : 'schedule' }
  }

  const launch = async (a: Automation): Promise<void> => {
    const now = clock.now()
    const plan = launchPlanOf(a, now)
    if (plan === null) return
    const { scheduledFor, trigger } = plan
    const existing = repo.getRun(scheduledRunId(a.id, scheduledFor))
    const run = await runner.start(a, trigger, scheduledFor, {
      runId: scheduledRunId(a.id, scheduledFor),
      retryThreadId: existing?.threadId ?? null,
    })
    settleLaunch(a, run, trigger, scheduledFor)
  }

  const consumedOnce = (a: Automation): boolean => {
    if (!isOnce(a)) return false
    if (a.runCount > 0) return true
    const existing = a.nextRunAt === null ? null : repo.getRun(scheduledRunId(a.id, a.nextRunAt))
    return existing !== null && existing.dispatchStatus !== 'failed_to_dispatch'
  }

  const recoverEnabled = (a: Automation, now: number): void => {
    const missed = a.issue === null && a.nextRunAt !== null && a.nextRunAt <= now
    if (!missed) {
      advance(a)
      return
    }
    if (!a.catchUp || consumedOnce(a)) skipAndAdvance(a, 'schedule', a.nextRunAt, MISSED_MESSAGE)
  }

  const runTick = async (): Promise<void> => {
    for (const a of repo.claimDue(clock.now())) {
      try {
        await launch(a)
      } catch (e) {
        logger.warn('automation tick failed', {
          event: 'automations.tick.failed',
          automationId: a.id,
          error: e,
        })
        try {
          failedToDispatch(a, Error.isError(e) ? e.message : String(e))
        } catch (settleError) {
          logger.error('automation dispatch failure settlement failed', {
            event: 'automations.settle.failed',
            automationId: a.id,
            error: settleError,
          })
          repo.releaseClaim(a.id, clock.now())
        }
      }
    }
  }

  const disarm = (): void => {
    armed?.dispose()
    armed = null
  }

  const arm = (): void => {
    if (!started) return
    disarm()
    const wake = repo.nextWakeAt()
    if (wake === null) return
    const delay = Math.max(0, Math.min(wake - clock.now(), MAX_TIMER_DELAY_MS))
    armed = clock.setTimeout(() => {
      armed = null
      void drain()
    }, delay)
  }

  const drain = (): Promise<void> => {
    if (inFlight !== null) {
      rerun = true
      return inFlight
    }
    inFlight = (async () => {
      try {
        do {
          rerun = false
          await runTick()
        } while (rerun)
      } finally {
        inFlight = null
        arm()
      }
    })()
    return inFlight
  }

  return {
    repairOnStartup() {
      const now = clock.now()
      repo.clearClaims(now)
      repo.failOpenRuns('应用退出时仍在运行', now)
      for (const a of repo.listEnabled()) recoverEnabled(a, now)
    },
    tick() {
      return drain()
    },
    refresh() {
      if (!started) return
      if (inFlight !== null) {
        rerun = true
        return
      }
      arm()
    },
    start() {
      started = true
      arm()
      return {
        dispose() {
          started = false
          disarm()
        },
      }
    },
  }
}
