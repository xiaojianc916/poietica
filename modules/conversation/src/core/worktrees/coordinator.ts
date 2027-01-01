import path from 'node:path'
import {
  AppError,
  branchNameProblem,
  type Clock,
  errorMessageOf,
  isRemoteRef,
  type Logger,
  WORKTREE_NAME_PREFIX,
} from '@poietica/foundation'
import { generatedWorktreeName } from '@poietica/git/worktree'
import type {
  MissingSessionWorktree,
  SessionWorktreeCreation,
  SessionWorktreeFailure,
  SessionWorktreeRestoration,
  SessionWorktreeState,
  WorktreeCleanup,
  WorktreeUiCheckout,
  WorktreeUiState,
} from '@poietica/workspace/contract'
import type { WorkspacesService, WorktreesService } from '@poietica/workspace/services'
import type { Thread } from '../../contract/conversation'
import { type ThreadRow, ThreadsErrorCode, type ThreadsRepository } from '../../services/threads'
import { worktreeOfRow } from '../../services/threads/thread-of'

export interface WorktreeCoordinatorDeps {
  readonly repo: ThreadsRepository
  readonly workspaces: WorkspacesService
  readonly worktrees: WorktreesService
  readonly clock: Clock
  readonly logger: Logger
  readonly namePrefix?: string
  readonly threadOf: (row: ThreadRow) => Thread
  readonly emitThreadUpdated: (thread: Thread) => void
  readonly emitWorktreeChanged: (p: { readonly threadId: string; readonly state: WorktreeUiState }) => void
  readonly emitWorktreeCleanup: (p: { readonly threadId: string; readonly cleanup: WorktreeCleanup }) => void
  readonly onWorkspaceChanged?: (threadId: string) => Promise<void>
}

type CreationDecision = { readonly kind: 'retry'; readonly fetch: boolean } | { readonly kind: 'recheck' }

interface CreationHold {
  readonly kind: 'creation'
  attempt: AbortController | undefined
  waiter: ((decision: CreationDecision) => void) | undefined
  reject: ((reason: unknown) => void) | undefined
}

interface RestorationWork {
  readonly work: () => Promise<void>
  readonly done: PromiseWithResolvers<void>
}

type RestorationOutcome = ({ readonly kind: 'work' } & RestorationWork) | { readonly kind: 'release' }

interface RestorationHold {
  readonly kind: 'restoration'
  waiting: boolean
  waiter: ((outcome: RestorationOutcome) => void) | undefined
  reject: ((reason: unknown) => void) | undefined
}

type Hold = CreationHold | RestorationHold

interface CleanupAttempt {
  readonly revision: number
  readonly row: ThreadRow
  status: WorktreeCleanup['status']
  cancelled: boolean
  done: Promise<void>
}

const WORKSPACE_CODE_SUFFIX = 'workspaces.worktree_'
const CONVERSATION_CODE_PREFIX = 'conversation.worktree_'

function worktreeError(error: unknown): AppError {
  if (error instanceof AppError) {
    if (error.code.startsWith(WORKSPACE_CODE_SUFFIX)) {
      const suffix = error.code.slice(WORKSPACE_CODE_SUFFIX.length)
      return new AppError(`${CONVERSATION_CODE_PREFIX}${suffix}`, error.message, error.data)
    }
    return error
  }
  if (error instanceof Error && error.name === 'RunError') {
    return new AppError('conversation.worktree_command_failed', error.message)
  }
  return new AppError('conversation.worktree_command_failed', errorMessageOf(error))
}

function withinRoot(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  if (relative === '') return true
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false
  return true
}

export class WorktreeCoordinator {
  private readonly creations = new Map<string, SessionWorktreeCreation>()
  private readonly restorations = new Map<string, SessionWorktreeRestoration>()
  private readonly failures = new Map<string, SessionWorktreeFailure>()
  private readonly missing = new Map<string, MissingSessionWorktree>()
  private readonly holds = new Map<string, Hold>()
  private readonly cleanupAttempts = new Map<string, CleanupAttempt>()
  private readonly checkoutCache = new Map<string, { readonly key: string; readonly value: WorktreeUiCheckout }>()
  private readonly emitSeq = new Map<string, number>()
  private readonly pending = new Set<Promise<unknown>>()
  private readonly lifetime = new AbortController()
  private cleanupRevision = 0
  private readonly namePrefix: string

  constructor(private readonly d: WorktreeCoordinatorDeps) {
    this.namePrefix = d.namePrefix ?? WORKTREE_NAME_PREFIX
  }

  async stateOf(threadId: string, refresh = false): Promise<WorktreeUiState> {
    const row = this.requireRow(threadId)
    const created = worktreeOfRow(row)
    const workspace = this.d.workspaces.get(row.workspaceId)
    const directory = workspace?.path ?? created?.path ?? ''
    const editable = !row.worktreeLocked && created === null
    if (refresh) await this.refreshMissingState(threadId, row, created)
    const checkout = await this.checkoutOf(threadId, row, editable, refresh)
    const hold = this.holds.get(threadId)
    const occupied = created !== null && row.worktreeWorkspaceId !== null && row.workspaceId === row.worktreeWorkspaceId
    const blocker: 'not-git' | null = checkout.state === 'none' ? 'not-git' : null
    const worktreeState: SessionWorktreeState = {
      editable,
      namePrefix: this.namePrefix,
      request: row.worktreeRequested ? { from: row.worktreeFrom, name: row.worktreeName } : null,
      created,
      creation: this.creations.get(threadId) ?? null,
      failure: this.failures.get(threadId) ?? null,
      missing: occupied ? (this.missing.get(threadId) ?? null) : null,
      restoration: this.restorations.get(threadId) ?? null,
      waiting:
        hold?.kind === 'creation' ? 'creation' : hold?.kind === 'restoration' && hold.waiting ? 'restoration' : null,
    }
    return {
      directory,
      checkout,
      worktree: { ...worktreeState, blocker },
    }
  }

  private async refreshMissingState(
    threadId: string,
    row: ThreadRow,
    created: ReturnType<typeof worktreeOfRow>,
  ): Promise<void> {
    if (created === null || row.worktreeWorkspaceId === null || row.workspaceId !== row.worktreeWorkspaceId) return
    try {
      const found = await this.checkMissingForRow(row)
      if (found === null) {
        if (this.missing.delete(threadId)) this.releaseRestoration(threadId)
      } else {
        this.missing.set(threadId, found)
      }
    } catch (error) {
      this.d.logger.warn('worktree missing check failed', { threadId, error: errorMessageOf(error) })
    }
  }

  async requestWorktree(threadId: string, from: string | null, name: string | null): Promise<void> {
    const row = this.requireRow(threadId)
    this.assertChangeable(row, threadId)
    if (from === '') throw new AppError('conversation.worktree_invalid_argument', '工作树起始分支不能为空')
    if (name !== null) {
      if (branchNameProblem(name) !== null) {
        throw new AppError('conversation.worktree_invalid_argument', '工作树分支名不符合 Git 规则')
      }
      let checked: { valid: boolean; exists: boolean }
      try {
        checked = await this.d.worktrees.validateName(row.workspaceId, name)
      } catch (error) {
        throw worktreeError(error)
      }
      if (!checked.valid) throw new AppError('conversation.worktree_invalid_argument', '工作树分支名不符合 Git 规则')
      if (checked.exists) throw new AppError('conversation.worktree_already_exists', `分支已存在：${name}`)
    }
    this.assertChangeable(this.requireRow(threadId), threadId)
    this.failures.delete(threadId)
    this.d.repo.update(threadId, { worktreeRequested: true, worktreeFrom: from, worktreeName: name })
    this.emitThread(threadId)
    this.notify(threadId)
    this.recheckCreationHold(threadId)
  }

  cancelWorktree(threadId: string): void {
    const row = this.requireRow(threadId)
    this.assertChangeable(row, threadId)
    if (!row.worktreeRequested) return
    this.failures.delete(threadId)
    this.d.repo.update(threadId, { worktreeRequested: false })
    this.emitThread(threadId)
    this.notify(threadId)
    this.recheckCreationHold(threadId)
  }

  stopWorktreeCreation(threadId: string): void {
    this.requireRow(threadId)
    const hold = this.holds.get(threadId)
    if (hold?.kind === 'creation') hold.attempt?.abort()
  }

  retryWorktree(threadId: string, fetch: boolean): void {
    this.requireRow(threadId)
    const hold = this.holds.get(threadId)
    if (hold?.kind !== 'creation' || hold.waiter === undefined) {
      throw new AppError('conversation.worktree_not_waiting', '没有消息在等待重试工作树')
    }
    const waiter = hold.waiter
    hold.waiter = undefined
    hold.reject = undefined
    waiter({ kind: 'retry', fetch })
  }

  async restoreWorktree(threadId: string): Promise<void> {
    const row = this.requireRow(threadId)
    if (worktreeOfRow(row) === null || row.worktreeWorkspaceId === null) {
      throw new AppError('conversation.worktree_no_worktree', '这条对话没有已创建的工作树')
    }
    const worktreeWorkspaceId = row.worktreeWorkspaceId
    const work = async (): Promise<void> => {
      await this.performRestore(threadId, worktreeWorkspaceId)
    }
    const hold = this.holds.get(threadId)
    if (hold?.kind === 'restoration' && hold.waiting && hold.waiter !== undefined) {
      await this.withinRestoration(threadId, work)
    } else {
      await work()
    }
  }

  async continueInProject(threadId: string): Promise<void> {
    const row = this.requireRow(threadId)
    if (worktreeOfRow(row) === null) {
      throw new AppError('conversation.worktree_no_worktree', '这条对话没有已创建的工作树')
    }
    const work = async (): Promise<void> => {
      const current = this.requireRow(threadId)
      this.d.repo.update(threadId, { workspaceId: current.sourceWorkspaceId })
      await this.d.onWorkspaceChanged?.(threadId)
      this.missing.delete(threadId)
      this.emitThread(threadId)
      this.notify(threadId)
    }
    const hold = this.holds.get(threadId)
    if (hold?.kind === 'restoration' && hold.waiting && hold.waiter !== undefined) {
      await this.withinRestoration(threadId, work)
    } else {
      await work()
    }
  }

  async beforeDelivery(threadId: string): Promise<void> {
    await this.ensureCreation(threadId)
    const row = this.requireRow(threadId)
    const created = worktreeOfRow(row)
    if (created !== null && row.worktreeWorkspaceId !== null && row.workspaceId === row.worktreeWorkspaceId) {
      const missing = await this.checkMissingForRow(row).catch((error: unknown) => {
        this.d.logger.warn('worktree missing check failed', { threadId, error: errorMessageOf(error) })
        return undefined
      })
      if (missing !== undefined && missing !== null) {
        this.missing.set(threadId, missing)
        await this.ensureRestoration(threadId)
      } else if (missing === null) {
        this.missing.delete(threadId)
      }
    } else {
      this.missing.delete(threadId)
    }
    const latest = this.requireRow(threadId)
    if (!latest.worktreeLocked) {
      this.d.repo.update(threadId, { worktreeLocked: true })
      this.emitThread(threadId)
      this.notify(threadId)
    }
  }

  async cleanupOf(threadId: string, revision: number | null): Promise<WorktreeCleanup | null> {
    const attempt = this.cleanupAttempts.get(threadId)
    if (attempt === undefined || (revision !== null && revision !== attempt.revision)) return null
    if (revision !== null) await attempt.done
    if (this.lifetime.signal.aborted || this.cleanupAttempts.get(threadId) !== attempt) return null
    return { revision: attempt.revision, status: attempt.status }
  }

  onThreadArchived(row: ThreadRow): void {
    this.scheduleCleanup(row)
  }

  async onThreadUnarchived(row: ThreadRow): Promise<void> {
    const attempt = this.cleanupAttempts.get(row.id)
    if (attempt === undefined) return
    attempt.cancelled = true
    await attempt.done
    if (this.cleanupAttempts.get(row.id) === attempt) this.cleanupAttempts.delete(row.id)
  }

  onThreadDeleted(row: ThreadRow): void {
    const run = async (): Promise<void> => {
      const earlier = this.cleanupAttempts.get(row.id)
      if (earlier !== undefined) await earlier.done
      if (earlier?.status === 'removed') return
      this.scheduleCleanup(row)
    }
    const task = run()
    this.pending.add(task)
    void task.finally(() => this.pending.delete(task))
  }

  forgetThread(threadId: string): void {
    const hold = this.holds.get(threadId)
    if (hold !== undefined) {
      this.holds.delete(threadId)
      if (hold.kind === 'creation') hold.attempt?.abort()
      const reason = new AppError(ThreadsErrorCode.notFound, '对话不存在')
      hold.reject?.(reason)
    }
    this.creations.delete(threadId)
    this.restorations.delete(threadId)
    this.failures.delete(threadId)
    this.missing.delete(threadId)
    this.checkoutCache.delete(threadId)
    this.emitSeq.delete(threadId)
  }

  async dispose(): Promise<void> {
    this.lifetime.abort(new AppError('conversation.core_restarted', 'Core 已停止'))
    for (const hold of this.holds.values()) {
      if (hold.kind === 'creation') hold.attempt?.abort()
      hold.reject?.(new AppError('conversation.core_restarted', 'Core 已停止'))
    }
    this.holds.clear()
    await Promise.allSettled([...this.pending])
  }

  private requireRow(threadId: string): ThreadRow {
    const row = this.d.repo.get(threadId)
    if (row === null) throw new AppError(ThreadsErrorCode.notFound, '对话不存在')
    return row
  }

  private assertChangeable(row: ThreadRow, threadId: string): void {
    if (row.worktreeLocked || worktreeOfRow(row) !== null) {
      throw new AppError('conversation.worktree_session_started', '对话已开始，无法再更改工作树选项')
    }
    if (this.creations.has(threadId)) {
      throw new AppError('conversation.worktree_session_busy', '工作树正在创建')
    }
  }

  private recheckCreationHold(threadId: string): void {
    const hold = this.holds.get(threadId)
    if (hold?.kind !== 'creation' || hold.waiter === undefined) return
    const row = this.d.repo.get(threadId)
    if (row === null || !row.worktreeRequested || worktreeOfRow(row) !== null || row.worktreeLocked) {
      const waiter = hold.waiter
      hold.waiter = undefined
      hold.reject = undefined
      waiter({ kind: 'recheck' })
    }
  }

  private async checkoutOf(
    threadId: string,
    row: ThreadRow,
    editable: boolean,
    refresh: boolean,
  ): Promise<WorktreeUiCheckout> {
    const key = `${row.workspaceId}`
    const cached = this.checkoutCache.get(threadId)
    if (cached !== undefined && cached.key === key && !refresh) return cached.value
    if (!editable) return cached?.key === key ? cached.value : { state: 'pending' }
    let value: WorktreeUiCheckout
    try {
      value = await this.d.worktrees.inspectCheckout(row.workspaceId)
    } catch (error) {
      value = { state: 'failed', message: errorMessageOf(error) }
    }
    this.checkoutCache.set(threadId, { key, value })
    return value
  }

  private emitThread(threadId: string): void {
    const row = this.d.repo.get(threadId)
    if (row === null) return
    this.d.emitThreadUpdated(this.d.threadOf(row))
  }

  private notify(threadId: string): void {
    const seq = (this.emitSeq.get(threadId) ?? 0) + 1
    this.emitSeq.set(threadId, seq)
    const task = this.stateOf(threadId, false)
      .then((state) => {
        if (this.emitSeq.get(threadId) !== seq) return
        this.d.emitWorktreeChanged({ threadId, state })
      })
      .catch((error: unknown) => {
        this.d.logger.warn('worktree state publish failed', { threadId, error: errorMessageOf(error) })
      })
    this.pending.add(task)
    void task.finally(() => this.pending.delete(task))
  }

  private async ensureCreation(threadId: string): Promise<void> {
    if (this.holds.get(threadId)?.kind === 'creation') return
    const hold: CreationHold = { kind: 'creation', attempt: undefined, waiter: undefined, reject: undefined }
    this.holds.set(threadId, hold)
    try {
      await this.runCreationLoop(threadId, hold)
    } finally {
      if (this.holds.get(threadId) === hold) this.holds.delete(threadId)
      this.creations.delete(threadId)
      this.notify(threadId)
    }
  }

  private async runCreationLoop(threadId: string, hold: CreationHold): Promise<void> {
    let skipFetch = false
    for (;;) {
      const row = this.requireRow(threadId)
      if (!row.worktreeRequested || worktreeOfRow(row) !== null || row.worktreeLocked) return
      const outcome = await this.attemptCreation(threadId, hold, row, skipFetch)
      if (outcome === 'done' || outcome.kind === 'recheck') return
      skipFetch = !outcome.fetch
    }
  }

  private async attemptCreation(
    threadId: string,
    hold: CreationHold,
    row: ThreadRow,
    skipFetch: boolean,
  ): Promise<'done' | CreationDecision> {
    const from = row.worktreeFrom
    const name = row.worktreeName
    const fetch = !skipFetch && isRemoteRef(from)
    const attempt = new AbortController()
    hold.attempt = attempt
    const signal = AbortSignal.any([this.lifetime.signal, attempt.signal])
    const branch = name ?? generatedWorktreeName(this.namePrefix, threadId)
    let status: SessionWorktreeCreation = {
      phase: fetch ? 'fetch' : 'prepare',
      branch,
      from,
      fetch,
      held: true,
    }
    this.creations.set(threadId, status)
    this.failures.delete(threadId)
    this.notify(threadId)
    try {
      const result = await this.d.worktrees.create({
        sourceWorkspaceId: row.workspaceId,
        threadId,
        from,
        name,
        fetch,
        signal,
        onPhase: (phase) => {
          status = { ...status, phase }
          this.creations.set(threadId, status)
          this.notify(threadId)
        },
      })
      await this.applyCreationResult(threadId, result, from)
      return 'done'
    } catch (error) {
      this.creations.delete(threadId)
      if (this.lifetime.signal.aborted) throw error
      this.recordCreationFailure(threadId, error, { attempt, branch, from, fetch, phase: status.phase })
      return await this.waitCreationDecision(hold)
    } finally {
      hold.attempt = undefined
    }
  }

  private async applyCreationResult(
    threadId: string,
    result: Awaited<ReturnType<WorktreesService['create']>>,
    from: string | null,
  ): Promise<void> {
    if (this.d.repo.get(threadId) === null) throw new AppError(ThreadsErrorCode.notFound, '对话不存在')
    this.d.repo.update(threadId, {
      workspaceId: result.workspace.id,
      worktreePath: result.created.path,
      worktreeBranch: result.created.branch,
      worktreeBaseCommit: result.created.baseCommit,
      worktreeRepositoryRoot: result.created.repositoryRoot,
      worktreeWorkspaceId: result.workspace.id,
      worktreeFrom: from,
    })
    await this.d.onWorkspaceChanged?.(threadId)
    this.creations.delete(threadId)
    this.emitThread(threadId)
    this.notify(threadId)
  }

  private recordCreationFailure(
    threadId: string,
    error: unknown,
    detail: {
      readonly attempt: AbortController
      readonly branch: string
      readonly from: string | null
      readonly fetch: boolean
      readonly phase: SessionWorktreeCreation['phase']
    },
  ): void {
    if (detail.attempt.signal.aborted) {
      this.failures.delete(threadId)
      this.notify(threadId)
      return
    }
    const mapped = worktreeError(error)
    this.failures.set(threadId, {
      branch: detail.branch,
      from: detail.from,
      fetch: detail.fetch,
      phase: detail.phase,
      message: mapped.message,
      exists: mapped.code === 'conversation.worktree_already_exists',
    })
    this.notify(threadId)
  }

  private waitCreationDecision(hold: CreationHold): Promise<CreationDecision> {
    return new Promise<CreationDecision>((resolve, reject) => {
      const signal = this.lifetime.signal
      if (signal.aborted) {
        reject(signal.reason ?? new AppError('conversation.core_restarted', 'Core 已停止'))
        return
      }
      const onAbort = (): void => {
        if (hold.waiter !== undefined) {
          hold.waiter = undefined
          hold.reject = undefined
          reject(signal.reason ?? new AppError('conversation.core_restarted', 'Core 已停止'))
        }
      }
      signal.addEventListener('abort', onAbort, { once: true })
      hold.waiter = (decision) => {
        signal.removeEventListener('abort', onAbort)
        resolve(decision)
      }
      hold.reject = (reason) => {
        signal.removeEventListener('abort', onAbort)
        reject(reason)
      }
    })
  }

  private async ensureRestoration(threadId: string): Promise<void> {
    const hold: RestorationHold = { kind: 'restoration', waiting: true, waiter: undefined, reject: undefined }
    this.holds.set(threadId, hold)
    try {
      this.notify(threadId)
      for (;;) {
        const outcome = await this.waitRestoration(hold)
        if (outcome.kind === 'release') {
          this.missing.delete(threadId)
          return
        }
        try {
          await outcome.work()
        } catch (error) {
          outcome.done.reject(error)
          continue
        }
        outcome.done.resolve()
        return
      }
    } finally {
      if (this.holds.get(threadId) === hold) this.holds.delete(threadId)
      this.notify(threadId)
    }
  }

  private waitRestoration(hold: RestorationHold): Promise<RestorationOutcome> {
    return new Promise<RestorationOutcome>((resolve, reject) => {
      const signal = this.lifetime.signal
      if (signal.aborted) {
        reject(signal.reason ?? new AppError('conversation.core_restarted', 'Core 已停止'))
        return
      }
      const onAbort = (): void => {
        if (hold.waiter !== undefined) {
          hold.waiter = undefined
          hold.reject = undefined
          reject(signal.reason ?? new AppError('conversation.core_restarted', 'Core 已停止'))
        }
      }
      signal.addEventListener('abort', onAbort, { once: true })
      hold.waiter = (outcome) => {
        signal.removeEventListener('abort', onAbort)
        hold.waiter = undefined
        resolve(outcome)
      }
      hold.reject = (reason) => {
        signal.removeEventListener('abort', onAbort)
        hold.waiter = undefined
        reject(reason)
      }
    })
  }

  private withinRestoration(threadId: string, work: () => Promise<void>): Promise<void> {
    const hold = this.holds.get(threadId)
    if (hold?.kind !== 'restoration' || hold.waiter === undefined)
      return Promise.reject(new AppError('conversation.worktree_session_busy', '没有等待中的消息'))
    const done = Promise.withResolvers<void>()
    const waiter = hold.waiter
    hold.waiter = undefined
    hold.reject = undefined
    waiter({ kind: 'work', work, done })
    return done.promise
  }

  private releaseRestoration(threadId: string): void {
    const hold = this.holds.get(threadId)
    if (hold?.kind !== 'restoration' || hold.waiter === undefined) return
    const waiter = hold.waiter
    hold.waiter = undefined
    hold.reject = undefined
    waiter({ kind: 'release' })
  }

  private async performRestore(threadId: string, worktreeWorkspaceId: string): Promise<void> {
    const current = this.requireRow(threadId)
    const alreadyUsable = await this.checkMissingForRow(current).catch(() => undefined)
    if (alreadyUsable === null) {
      this.missing.delete(threadId)
      this.notify(threadId)
      return
    }
    this.d.repo.update(threadId, { worktreeRestoring: true })
    this.restorations.set(threadId, { phase: 'prepare' })
    this.notify(threadId)
    try {
      await this.d.worktrees.restore(worktreeWorkspaceId, this.lifetime.signal, (phase) => {
        this.restorations.set(threadId, { phase })
        this.notify(threadId)
      })
      const latest = this.d.repo.get(threadId)
      if (latest !== null) {
        this.d.repo.update(threadId, { worktreeRestoring: false })
        this.emitThread(threadId)
      }
      this.restorations.delete(threadId)
      this.missing.delete(threadId)
      this.notify(threadId)
    } catch (error) {
      this.restorations.delete(threadId)
      this.notify(threadId)
      throw worktreeError(error)
    }
  }

  private async checkMissingForRow(row: ThreadRow): Promise<MissingSessionWorktree | null> {
    const created = worktreeOfRow(row)
    if (created === null || row.worktreeWorkspaceId === null) return null
    const workspace = this.d.workspaces.get(row.workspaceId)
    const directory = workspace?.path ?? row.worktreePath ?? created.path
    return await this.d.worktrees.checkMissing(row.worktreeWorkspaceId, directory, row.worktreeRestoring)
  }

  private scheduleCleanup(row: ThreadRow): void {
    if (
      row.worktreeOwned !== true ||
      row.worktreePath === null ||
      row.worktreeWorkspaceId === null ||
      row.worktreeBranch === null ||
      row.worktreeBaseCommit === null ||
      row.worktreeRepositoryRoot === null
    ) {
      return
    }
    const attempt: CleanupAttempt = {
      revision: ++this.cleanupRevision,
      row,
      status: 'scheduled',
      cancelled: false,
      done: Promise.resolve(),
    }
    this.cleanupAttempts.set(row.id, attempt)
    this.d.emitWorktreeCleanup({
      threadId: row.id,
      cleanup: { revision: attempt.revision, status: attempt.status },
    })
    const task = this.runCleanup(attempt)
    this.pending.add(task)
    attempt.done = task.then(() => {
      this.pending.delete(task)
    })
  }

  private async runCleanup(attempt: CleanupAttempt): Promise<void> {
    const row = attempt.row
    try {
      if (attempt.cancelled || !(await this.unused(row))) {
        attempt.status = 'retained'
      } else {
        const removed = await this.removeCandidate(row, attempt)
        attempt.status = removed ? 'removed' : 'retained'
      }
    } catch (error) {
      attempt.status = 'failed'
      this.d.logger.warn('worktree cleanup failed', {
        threadId: row.id,
        path: row.worktreePath,
        error: errorMessageOf(error),
      })
    }
    this.d.emitWorktreeCleanup({
      threadId: row.id,
      cleanup: { revision: attempt.revision, status: attempt.status },
    })
  }

  private async removeCandidate(row: ThreadRow, attempt: CleanupAttempt): Promise<boolean> {
    if (attempt.cancelled || !(await this.unused(row))) return false
    const workspaceId = row.worktreeWorkspaceId
    if (workspaceId === null) return false
    const removed = await this.d.worktrees.removeClean(workspaceId, this.lifetime.signal, () => !attempt.cancelled)
    if (removed) this.checkoutCache.delete(row.id)
    return removed
  }

  private async unused(row: ThreadRow): Promise<boolean> {
    const root = row.worktreePath
    const workspaceId = row.worktreeWorkspaceId
    if (root === null || workspaceId === null) return true
    const signal = this.lifetime.signal
    signal.throwIfAborted()
    for (const candidate of this.d.repo.list({ includeArchived: true })) {
      if (candidate.archived) continue
      if (
        candidate.worktreeWorkspaceId === workspaceId ||
        candidate.worktreePath === root ||
        candidate.workspaceId === workspaceId
      ) {
        return false
      }
      const workspace = this.d.workspaces.get(candidate.workspaceId)
      if (workspace !== null && withinRoot(root, workspace.path)) return false
      signal.throwIfAborted()
    }
    return true
  }
}
