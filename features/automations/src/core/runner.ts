import type {
  ConversationService,
  SubmissionFailed,
  ThreadRemoved,
  TurnSettled,
} from '@poietica/feature-conversation/core-api'
import type { WorkspacesService } from '@poietica/feature-workspaces/core-api'
import { AppError, type Clock, createId, type Disposable, type Logger } from '@poietica/foundation'
import type { Automation, AutomationAttention, AutomationRun, RunTrigger } from '../contract/entities'
import { automationsErrors } from '../contract/errors'
import { noticeOf } from './notice'
import type { AutomationsRepository } from './repository'
import { wallTime } from './time'

const AWAITING_POLL_MS = 5_000
export const RUN_TIMEOUT_MS = 60 * 60_000
export const APPROVAL_TIMEOUT_MS = 2 * 60 * 60_000

export const RUN_TIMEOUT_MESSAGE = '运行超过 60 分钟，已停止'
export const APPROVAL_TIMEOUT_MESSAGE = '等待批准超过 2 小时，已停止本次运行'
export const BUSY_THREAD_MESSAGE = '续用的对话正在进行中，这一次跳过'

export interface StartOptions {
  readonly runId?: string
  readonly retryThreadId?: string | null
}

export interface Runner {
  start(a: Automation, trigger: RunTrigger, scheduledFor: number | null, options?: StartOptions): Promise<AutomationRun>
  skip(a: Automation, trigger: RunTrigger, scheduledFor: number | null, message: string): AutomationRun
  report(threadId: string, summary: string, attention: boolean): AutomationRun[]
  onTurnSettled(e: TurnSettled): void
  onSubmissionFailed(e: SubmissionFailed): void
  onThreadRemoved(e: ThreadRemoved): void
  cancel(runId: string): Promise<void>
  isRunning(automationId: string): boolean
  dispose(): void
}

export const REPORT_INSTRUCTION =
  '（运行结束前调用 automation_report，用一两句话写下结论；需要用户处理或有异常发现时把 attention 设为 true。）'

export function framePrompt(a: Automation, trigger: RunTrigger, scheduledFor: number | null): string {
  const when =
    trigger === 'manual' || scheduledFor === null
      ? '手动运行'
      : trigger === 'catch_up'
        ? `补跑（原定 ${wallTime(scheduledFor, a.schedule.timeZone)}，当时应用没有运行）`
        : `计划于 ${wallTime(scheduledFor, a.schedule.timeZone)}`
  return `【定时任务】${a.title} · ${when}\n\n${a.prompt}\n\n${REPORT_INSTRUCTION}`
}

const OUTCOME_OF: Readonly<Record<TurnSettled['outcome'], AutomationRun['outcome']>> = {
  completed: 'succeeded',
  cancelled: 'cancelled',
  failed: 'failed',
}

type PickedThread =
  { readonly kind: 'ready'; readonly threadId: string } | { readonly kind: 'busy'; readonly threadId: string }

interface Watch {
  readonly timer: Disposable
  readonly threadId: string
  lastPollAt: number
  activeMs: number
  awaitingSince: number | null
}

export function createRunner(d: {
  readonly repo: AutomationsRepository
  readonly conversation: ConversationService
  readonly workspaces: WorkspacesService
  readonly clock: Clock
  readonly logger: Logger
  readonly emitRunUpdated: (run: AutomationRun) => void
  readonly emitAttention: (attention: AutomationAttention) => void
  readonly emitChanged: () => void
}): Runner {
  const { clock, conversation, logger, repo, workspaces } = d
  const watches = new Map<string, Watch>()

  const stopWatching = (runId: string): void => {
    watches.get(runId)?.timer.dispose()
    watches.delete(runId)
  }

  const publish = (run: AutomationRun): void => {
    repo.updateRun(run)
    d.emitRunUpdated(run)
  }

  const announce = (run: AutomationRun, moment: 'settled' | 'awaiting'): void => {
    const automation = repo.get(run.automationId)
    if (automation === null) return
    const notice = noticeOf(automation, run, moment)
    if (notice === null) return
    d.emitAttention({ automationId: run.automationId, runId: run.id, threadId: run.threadId, ...notice })
  }

  const openRunById = (runId: string): AutomationRun | null => {
    const run = repo.getRun(runId)
    if (run === null) return null
    return run.outcome === 'running' || run.outcome === 'awaiting' ? run : null
  }

  const settle = (
    run: AutomationRun,
    outcome: AutomationRun['outcome'],
    message: string | null,
    dispatchStatus: AutomationRun['dispatchStatus'] = run.dispatchStatus,
  ): AutomationRun => {
    stopWatching(run.id)
    const settled: AutomationRun = { ...run, outcome, message, settledAt: clock.now(), dispatchStatus }
    publish(settled)
    announce(settled, 'settled')
    return settled
  }

  const timeOut = (run: AutomationRun, message: string): void => {
    settle(run, 'failed', message)
    if (run.threadId === null) return
    conversation.cancel(run.threadId).catch((e: unknown) => {
      logger.warn('automation timeout cancel failed', { runId: run.id, error: String(e) })
    })
  }

  const checkAwaiting = (w: Watch, run: AutomationRun, now: number): void => {
    if (w.awaitingSince === null) {
      w.awaitingSince = now
      announce(run, 'awaiting')
      return
    }
    if (now - w.awaitingSince >= APPROVAL_TIMEOUT_MS) timeOut(run, APPROVAL_TIMEOUT_MESSAGE)
  }

  const checkRunning = (w: Watch, run: AutomationRun, elapsed: number): void => {
    w.awaitingSince = null
    w.activeMs += elapsed
    if (w.activeMs >= RUN_TIMEOUT_MS) timeOut(run, RUN_TIMEOUT_MESSAGE)
  }

  const moveTo = (run: AutomationRun, outcome: 'running' | 'awaiting'): AutomationRun => {
    if (run.outcome === outcome) return run
    const moved: AutomationRun = { ...run, outcome }
    publish(moved)
    return moved
  }

  const poll = (runId: string): void => {
    const w = watches.get(runId)
    const current = openRunById(runId)
    if (w === undefined || current === null) {
      stopWatching(runId)
      return
    }
    const now = clock.now()
    const elapsed = now - w.lastPollAt
    w.lastPollAt = now
    const state = conversation.get(w.threadId)?.state ?? 'idle'
    if (state === 'idle') return
    if (state === 'awaiting') checkAwaiting(w, moveTo(current, 'awaiting'), now)
    else checkRunning(w, moveTo(current, 'running'), elapsed)
  }

  const watch = (runId: string, threadId: string, startedAt: number): void => {
    if (watches.has(runId)) return
    watches.set(runId, {
      timer: clock.setInterval(() => poll(runId), AWAITING_POLL_MS),
      threadId,
      lastPollAt: startedAt,
      activeMs: 0,
      awaitingSince: null,
    })
  }

  const insertRun = (
    a: Automation,
    trigger: RunTrigger,
    scheduledFor: number | null,
    threadId: string | null,
    startedAt: number,
    init: { readonly id: string; readonly dispatchStatus: AutomationRun['dispatchStatus']; readonly attempts: number },
    closed: { outcome: 'skipped'; message: string } | null = null,
  ): AutomationRun => {
    const run: AutomationRun = {
      id: init.id,
      automationId: a.id,
      threadId,
      trigger,
      scheduledFor,
      startedAt,
      settledAt: closed === null ? null : startedAt,
      outcome: closed === null ? 'running' : closed.outcome,
      message: closed === null ? null : closed.message,
      summary: null,
      attention: false,
      dispatchStatus: closed === null ? init.dispatchStatus : 'dispatched',
      attempts: init.attempts,
    }
    const inserted = repo.insertRunIfAbsent(run)
    repo.trimRuns(a.id)
    if (inserted) return run
    const existing = repo.getRun(run.id)
    if (existing === null) return run
    const retried: AutomationRun = {
      ...existing,
      threadId,
      trigger,
      scheduledFor,
      startedAt,
      settledAt: null,
      outcome: 'running',
      message: null,
      dispatchStatus: init.dispatchStatus,
      attempts: init.attempts,
    }
    repo.updateRun(retried)
    return retried
  }

  const skip = (
    a: Automation,
    trigger: RunTrigger,
    scheduledFor: number | null,
    message: string,
    threadId: string | null = null,
  ): AutomationRun => {
    const run = insertRun(
      a,
      trigger,
      scheduledFor,
      threadId,
      clock.now(),
      {
        id: createId(),
        dispatchStatus: 'dispatched',
        attempts: 1,
      },
      { outcome: 'skipped', message },
    )
    d.emitRunUpdated(run)
    return run
  }

  const pickThread = (a: Automation, startedAt: number): PickedThread => {
    if (a.threadMode === 'continue' && a.threadId !== null) {
      const existing = conversation.get(a.threadId)
      if (existing !== null && existing.workspaceId === a.workspaceId) {
        return existing.state === 'idle'
          ? { kind: 'ready', threadId: existing.id }
          : { kind: 'busy', threadId: existing.id }
      }
    }
    const thread = conversation.createThread({
      workspaceId: a.workspaceId,
      title: a.title,
      origin: 'automation',
      posture: a.posture,
      model: a.model,
      thinking: a.thinking,
    })
    if (a.threadMode === 'continue') {
      repo.setThread(a.id, thread.id, startedAt)
      d.emitChanged()
    }
    return { kind: 'ready', threadId: thread.id }
  }

  const retryThreadOf = (a: Automation, threadId: string | null): PickedThread | null => {
    if (threadId === null) return null
    const existing = conversation.get(threadId)
    if (existing === null || existing.workspaceId !== a.workspaceId) return null
    return existing.state === 'idle'
      ? { kind: 'ready', threadId: existing.id }
      : { kind: 'busy', threadId: existing.id }
  }

  const workspaceProblemOf = (a: Automation): string | null => {
    try {
      workspaces.requireUsable(a.workspaceId)
      return null
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      logger.warn('automation workspace unavailable', { automationId: a.id, error: message })
      return message
    }
  }

  const assertNotRunning = (a: Automation, existing: AutomationRun | null): void => {
    if (existing === null && repo.openRun(a.id) !== null) {
      throw new AppError(automationsErrors.already_running, '这个任务正在运行')
    }
  }

  const replayOf = (existing: AutomationRun | null): AutomationRun | null =>
    existing !== null && existing.dispatchStatus !== 'failed_to_dispatch' ? existing : null

  const claimInit = (existing: AutomationRun | null, runId: string | undefined) => ({
    id: existing?.id ?? runId ?? createId(),
    dispatchStatus: 'claimed' as const,
    attempts: (existing?.attempts ?? 0) + 1,
  })

  const pickedFor = (
    a: Automation,
    existing: AutomationRun | null,
    retryThreadId: string | null | undefined,
    startedAt: number,
  ): PickedThread => retryThreadOf(a, existing?.threadId ?? retryThreadId ?? null) ?? pickThread(a, startedAt)

  const dispatchFailure = (
    a: Automation,
    trigger: RunTrigger,
    scheduledFor: number | null,
    threadId: string | null,
    startedAt: number,
    init: { readonly id: string; readonly dispatchStatus: 'claimed'; readonly attempts: number },
    message: string,
  ): AutomationRun =>
    settle(insertRun(a, trigger, scheduledFor, threadId, startedAt, init), 'failed', message, 'failed_to_dispatch')

  const deliver = async (
    a: Automation,
    run: AutomationRun,
    threadId: string,
    trigger: RunTrigger,
    scheduledFor: number | null,
    startedAt: number,
  ): Promise<AutomationRun> => {
    try {
      await conversation.submit({
        threadId,
        text: framePrompt(a, trigger, scheduledFor),
        origin: 'automation',
      })
    } catch (e) {
      return settle({ ...run, threadId }, 'failed', e instanceof Error ? e.message : String(e), 'failed_to_dispatch')
    }
    const current = openRunById(run.id)
    if (current === null) return repo.getRun(run.id) ?? run
    const dispatched: AutomationRun = { ...current, threadId, dispatchStatus: 'dispatched' }
    publish(dispatched)
    watch(run.id, threadId, startedAt)
    return dispatched
  }

  return {
    async start(a, trigger, scheduledFor, options = {}) {
      const existing = options.runId === undefined ? null : repo.getRun(options.runId)
      const replay = replayOf(existing)
      if (replay !== null) return replay
      assertNotRunning(a, existing)
      const startedAt = clock.now()
      const init = claimInit(existing, options.runId)
      const unusable = workspaceProblemOf(a)
      if (unusable !== null) {
        return dispatchFailure(a, trigger, scheduledFor, existing?.threadId ?? null, startedAt, init, unusable)
      }
      const picked = pickedFor(a, existing, options.retryThreadId, startedAt)
      if (picked.kind === 'busy') {
        if (existing === null) return skip(a, trigger, scheduledFor, BUSY_THREAD_MESSAGE, picked.threadId)
        return dispatchFailure(a, trigger, scheduledFor, picked.threadId, startedAt, init, BUSY_THREAD_MESSAGE)
      }
      const run = insertRun(a, trigger, scheduledFor, picked.threadId, startedAt, init)
      return deliver(a, run, picked.threadId, trigger, scheduledFor, startedAt)
    },
    skip: (a, trigger, scheduledFor, message) => skip(a, trigger, scheduledFor, message),
    report(threadId, summary, attention) {
      const open = repo.openRunsByThread(threadId)
      if (open.length === 0) {
        throw new AppError(
          automationsErrors.not_in_run,
          '这条对话当前没有在运行的定时任务：automation_report 只在定时任务运行中使用',
        )
      }
      return open.map((run) => {
        const reported: AutomationRun = { ...run, summary, attention }
        publish(reported)
        return reported
      })
    },
    onSubmissionFailed(e) {
      if (e.deliverAs !== 'turn') return
      for (const run of repo.openRunsByThread(e.threadId)) {
        settle(run, 'failed', `没能开始运行：${e.error.message}`)
      }
    },
    onThreadRemoved(e) {
      for (const run of repo.openRunsByThread(e.threadId)) {
        settle(run, 'cancelled', '运行所在的对话已被删除')
      }
    },
    onTurnSettled(e) {
      for (const run of repo.openRunsByThread(e.threadId)) {
        settle(run, OUTCOME_OF[e.outcome], e.outcome === 'failed' ? (e.error?.message ?? '运行失败') : null)
      }
    },
    async cancel(runId) {
      const run = repo.getRun(runId)
      if (run === null) {
        throw new AppError(automationsErrors.run_not_found, '运行记录不存在')
      }
      if (run.threadId === null) return
      await conversation.cancel(run.threadId)
    },
    isRunning(automationId) {
      return repo.openRun(automationId) !== null
    },
    dispose() {
      for (const w of watches.values()) w.timer.dispose()
      watches.clear()
    },
  }
}
