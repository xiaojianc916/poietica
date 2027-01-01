import type { ConversationService } from '@poietica/conversation/services'
import { AppError, type Clock, createId, type Logger } from '@poietica/foundation'
import type { WorkspacesService } from '@poietica/workspace/services'
import {
  type Automation,
  type AutomationDraft,
  type AutomationRun,
  MAX_RUN_TIMEOUT_SECONDS,
  MIN_RUN_TIMEOUT_SECONDS,
  type Schedule,
} from '../contract/entities'
import { automationsErrors } from '../contract/errors'
import type { AutomationsRepository } from './repository'
import { AUTOMATION_CREATE_LIMIT } from './repository'
import type { Runner } from './runner'
import { nextOf, PROBLEM_TEXT, previewOf, type ScheduleProblem } from './schedule'

export type AutomationPatch = { readonly [K in keyof AutomationDraft]?: AutomationDraft[K] | undefined }

export interface AutomationsService {
  list(): Automation[]
  get(id: string): Automation
  create(draft: AutomationDraft): Automation
  update(id: string, patch: AutomationPatch): Automation
  remove(id: string): Promise<void>
  setEnabled(id: string, enabled: boolean): Automation
  runNow(id: string): Promise<AutomationRun>
  cancel(runId: string): Promise<void>
  runs(id: string, limit: number): AutomationRun[]
  previewSchedule(schedule: Schedule, count: number): { times: number[]; problem: ScheduleProblem | null }
  recompute(id: string): Automation
  inRun(threadId: string): boolean
  pauseSelf(threadId: string): Automation
  report(threadId: string, summary: string, attention: boolean): AutomationRun[]
}

function assertSchedule(schedule: Schedule, now: number, allowPast: boolean): void {
  const { problem } = nextOf(schedule, now)
  if (problem === null || problem === 'never_runs') return
  if (problem === 'in_past' && allowPast) return
  throw new AppError(automationsErrors.invalid_schedule, PROBLEM_TEXT[problem])
}

function assertLimits(draft: AutomationDraft, now: number): void {
  if (draft.endAt !== undefined && draft.endAt !== null && draft.endAt <= now) {
    throw new AppError(automationsErrors.invalid_schedule, '截止时间必须晚于现在')
  }
}

function assertTimeout(seconds: number | null | undefined): void {
  if (seconds === undefined || seconds === null || seconds === 0) return
  if (!Number.isInteger(seconds) || seconds < MIN_RUN_TIMEOUT_SECONDS || seconds > MAX_RUN_TIMEOUT_SECONDS) {
    throw new AppError(
      automationsErrors.invalid_timeout,
      `单次运行时限须为 0 或 ${MIN_RUN_TIMEOUT_SECONDS}-${MAX_RUN_TIMEOUT_SECONDS} 秒`,
    )
  }
}

function pick<T>(value: T | undefined, fallback: T): T {
  return value === undefined ? fallback : value
}

function mergedThreadId(current: Automation, patch: AutomationPatch, workspaceId: string): string | null {
  if (patch.threadId !== undefined) return patch.threadId
  return workspaceId === current.workspaceId ? current.threadId : null
}

function mergePatch(current: Automation, patch: AutomationPatch): AutomationDraft {
  const workspaceId = pick(patch.workspaceId, current.workspaceId)
  return {
    title: pick(patch.title, current.title),
    prompt: pick(patch.prompt, current.prompt),
    schedule: pick(patch.schedule, current.schedule),
    workspaceId,
    posture: pick(patch.posture, current.posture),
    model: pick(patch.model, current.model),
    thinking: pick(patch.thinking, current.thinking),
    threadMode: pick(patch.threadMode, current.threadMode),
    threadId: mergedThreadId(current, patch, workspaceId),
    notify: pick(patch.notify, current.notify),
    catchUp: pick(patch.catchUp, current.catchUp),
    maxRuns: pick(patch.maxRuns, current.maxRuns),
    endAt: pick(patch.endAt, current.endAt),
    timeoutSeconds: pick(patch.timeoutSeconds, current.timeoutSeconds),
  }
}

export function createAutomationsService(d: {
  readonly repo: AutomationsRepository
  readonly runner: Runner
  readonly conversation: Pick<ConversationService, 'get'>
  readonly workspaces: Pick<WorkspacesService, 'get'>
  readonly clock: Clock
  readonly logger: Logger
  readonly onScheduleChanged?: () => void
}): AutomationsService {
  const { clock, conversation, repo, runner } = d
  const scheduleChanged = d.onScheduleChanged ?? ((): void => undefined)

  const assertWorkspace = (workspaceId: string): void => {
    const workspace = d.workspaces.get(workspaceId)
    if (workspace === null) {
      throw new AppError(automationsErrors.invalid_workspace, '所选工作区不存在')
    }
    if (workspace.mode !== 'local') {
      throw new AppError(automationsErrors.invalid_workspace, '定时任务必须选择本地工作区')
    }
    if (!workspace.exists) {
      throw new AppError(automationsErrors.invalid_workspace, '所选工作区文件夹已不存在')
    }
  }

  function require_(id: string): Automation {
    const automation = repo.get(id)
    if (automation === null) {
      throw new AppError(automationsErrors.not_found, '定时任务不存在')
    }
    return automation
  }

  const recompute = (id: string): Automation => {
    const automation = require_(id)
    const now = clock.now()
    const result = nextOf(automation.schedule, now)
    const issue = result.problem === null || result.problem === 'in_past' ? null : PROBLEM_TEXT[result.problem]
    repo.setNextRun(id, result.next, now)
    repo.setIssue(id, issue, now)
    scheduleChanged()
    return require_(id)
  }

  const normalizeThread = (draft: AutomationDraft): AutomationDraft => {
    if (draft.threadMode === 'new') return draft.threadId === null ? draft : { ...draft, threadId: null }
    if (draft.threadId === null) return draft
    const thread = conversation.get(draft.threadId)
    if (thread === null) {
      throw new AppError(automationsErrors.invalid_thread, '续用的对话不存在（可能已被删除）')
    }
    if (thread.workspaceId !== draft.workspaceId) {
      throw new AppError(automationsErrors.invalid_thread, '续用的对话不在这个任务的工作区里')
    }
    return draft
  }

  return {
    list: () => repo.list(),
    get: require_,
    create(draft) {
      const now = clock.now()
      if (repo.count() >= AUTOMATION_CREATE_LIMIT) {
        throw new AppError(
          automationsErrors.create_limit,
          `最多保留 ${AUTOMATION_CREATE_LIMIT} 条定时任务，先删除一条再创建`,
        )
      }
      assertSchedule(draft.schedule, now, false)
      assertLimits(draft, now)
      assertTimeout(draft.timeoutSeconds)
      assertWorkspace(draft.workspaceId)
      const created = repo.create(createId(), normalizeThread(draft), now)
      return recompute(created.id)
    },
    update(id, patch) {
      const next = mergePatch(require_(id), patch)
      const now = clock.now()
      assertSchedule(next.schedule, now, patch.schedule === undefined)
      if (patch.endAt !== undefined) assertLimits(next, now)
      assertTimeout(next.timeoutSeconds)
      assertWorkspace(next.workspaceId)
      const updated = repo.update(id, normalizeThread(next), now)
      if (updated === null) {
        throw new AppError(automationsErrors.not_found, '定时任务不存在')
      }
      if (patch.schedule !== undefined || patch.maxRuns !== undefined || patch.endAt !== undefined) {
        repo.resetDispatch(id, now)
      }
      return recompute(id)
    },
    async remove(id) {
      const automation = require_(id)
      const open = repo.openRun(automation.id)
      if (open !== null) {
        await runner.cancel(open.id)
      }
      repo.releaseClaim(id, clock.now())
      repo.remove(id)
      scheduleChanged()
    },
    setEnabled(id, enabled) {
      const automation = require_(id)
      if (enabled) assertSchedule(automation.schedule, clock.now(), false)
      repo.setEnabled(id, enabled, clock.now())
      if (enabled) repo.resetDispatch(id, clock.now())
      else repo.releaseClaim(id, clock.now())
      return recompute(id)
    },
    async runNow(id) {
      const automation = require_(id)
      if (runner.isRunning(automation.id)) {
        throw new AppError(automationsErrors.already_running, '这个任务正在运行')
      }
      return runner.start(automation, 'manual', null)
    },
    cancel(runId) {
      return runner.cancel(runId)
    },
    runs(id, limit) {
      require_(id)
      return repo.runs(id, limit)
    },
    previewSchedule(schedule, count) {
      return previewOf(schedule, clock.now(), count)
    },
    recompute,
    inRun: (threadId) => repo.openRunsByThread(threadId).length > 0,
    pauseSelf(threadId) {
      const open = repo.openRunsByThread(threadId)[0]
      if (open === undefined) {
        throw new AppError(
          automationsErrors.not_in_run,
          '这条对话当前没有在运行的定时任务：automation_pause_self 只在定时任务运行中使用',
        )
      }
      const now = clock.now()
      repo.setEnabled(open.automationId, false, now)
      repo.releaseClaim(open.automationId, now)
      return recompute(open.automationId)
    },
    report: (threadId, summary, attention) => runner.report(threadId, summary, attention),
  }
}
