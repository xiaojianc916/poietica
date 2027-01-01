import { AppError, type Clock, type Disposable, type Logger, toAppError } from '@poietica/foundation'
import type { EngineSession, QueueOutcome, QueueSnapshot } from '@poietica/runtime/contract'
import type { TranscriptPage } from '@poietica/runtime/model'
import {
  attachmentOwnerKeyOf,
  type QueueView,
  type SubmissionOrigin,
  type SubmissionView,
} from '../../contract/conversation'
import {
  type CollectedContext,
  SubmissionErrorCode,
  type SubmissionResolvedAttachment,
  type SubmissionRow,
  type SubmissionService as SubmissionServiceContract,
  type SubmissionServicePorts,
  type SubmissionsRepository,
  submissionFailure,
  submissionOf,
} from '../../services/runs'

interface SubmissionServiceBaseDeps {
  readonly repo: SubmissionsRepository
  readonly clock: Clock
  readonly logger: Logger
}

interface Lane {
  readonly tail: Promise<void>
}

export const LEASE_WAIT_TIMEOUT_MS = 15 * 60 * 1000
export const LEASE_WAIT_POLL_MS = 5_000
export const TURN_WAIT_POLL_MS = 5_000

interface QueuedContext {
  readonly threadId: string
  readonly context: CollectedContext
  readonly submitted: boolean
  readonly settled: QueueOutcome | null
}

export class SubmissionService implements SubmissionServiceContract {
  private p!: SubmissionServicePorts
  private readonly pendingTurn = new Map<string, string>()
  private readonly handed = new Set<string>()
  private readonly lanes = new Map<string, Lane>()
  private readonly turnIds = new Map<string, Map<string, string | null>>()
  private readonly queuedContexts = new Map<string, QueuedContext>()
  private readonly leaseHolders = new Map<string, string>()
  private readonly activeTurns = new Map<string, string>()
  private readonly leaseIds = new Map<string, string>()
  private readonly leaseWorkspaces = new Map<string, string>()
  private readonly leaseWaiters = new Map<string, Set<() => void>>()
  private readonly turnWaiters = new Map<string, Set<() => void>>()

  constructor(private readonly d: SubmissionServiceBaseDeps) {}

  configure(ports: SubmissionServicePorts): void {
    this.p = ports
  }

  submit(input: {
    threadId: string
    clientTurnId: string
    text: string
    attachmentIds: readonly string[]
    skills: readonly string[]
    deliverAs: 'turn' | 'steer' | 'followUp'
    origin?: SubmissionOrigin | undefined
  }): SubmissionView {
    const existing = this.d.repo.get(input.clientTurnId)
    if (existing !== null) return submissionOf(existing)

    const thread = this.p.requireThread(input.threadId)
    if (thread.worktreePath === undefined || thread.worktreePath === null) {
      this.p.workspaces.requireUsable(thread.workspaceId)
    }
    const attachments = this.p.attachments.describe(input.attachmentIds)

    const at = this.d.clock.now()
    const row: SubmissionRow = {
      clientTurnId: input.clientTurnId,
      threadId: input.threadId,
      origin: input.origin ?? 'user',
      text: input.text,
      attachments: [...attachments],
      skills: [...input.skills],
      requestedAs: input.deliverAs,
      status: 'pending',
      turnId: null,
      error: null,
      rev: 1,
      createdAt: at,
      updatedAt: at,
    }
    this.d.repo.insert(row)
    this.supersedeFailed(input.threadId, input.clientTurnId)
    this.p.attachments.retain(input.attachmentIds, attachmentOwnerKeyOf(input.threadId))
    const view = submissionOf(row)
    this.p.emitChanged(view)

    this.p.markActivity(input.threadId)
    if (input.deliverAs === 'turn' && row.origin === 'user') this.p.autoTitle(input.threadId, input.text)

    this.enqueue(input.threadId, () => this.handOver(input.clientTurnId))
    return view
  }

  retry(clientTurnId: string): SubmissionView {
    const row = this.d.repo.get(clientTurnId)
    if (row === null) throw new AppError(SubmissionErrorCode.threadNotFound, '这条提交不存在')
    if (row.status !== 'failed') throw new AppError(SubmissionErrorCode.threadBusy, '只有失败的提交可以重试')
    const next = this.d.repo.update(clientTurnId, { status: 'pending', error: null, turnId: null })
    if (next === null) throw new AppError(SubmissionErrorCode.threadNotFound, '这条提交不存在')
    const view = submissionOf(next)
    this.p.emitChanged(view)
    this.enqueue(next.threadId, () => this.handOver(clientTurnId))
    return view
  }

  discard(clientTurnId: string): { threadId: string; clientTurnId: string } {
    const row = this.d.repo.get(clientTurnId)
    if (row === null) throw new AppError(SubmissionErrorCode.threadNotFound, '这条提交不存在')
    if (row.status !== 'failed') throw new AppError(SubmissionErrorCode.threadBusy, '只有失败的提交可以删除')
    this.dropQueuedContext(clientTurnId, true)
    this.d.repo.delete(clientTurnId)
    this.p.emitRemoved({ threadId: row.threadId, clientTurnId })
    return { threadId: row.threadId, clientTurnId }
  }

  settleQueued(threadId: string, clientTurnId: string, outcome: QueueOutcome): void {
    this.settleQueuedContext(threadId, clientTurnId, outcome)
    const row = this.d.repo.get(clientTurnId)
    if (row === null || row.threadId !== threadId) return
    const waiting = row.status === 'queued' || (row.status === 'pending' && this.handed.has(clientTurnId))
    if (!waiting) return
    if (outcome === 'dropped') {
      this.markFailed(row, submissionFailure(SubmissionErrorCode.submitDropped))
      return
    }
    this.d.repo.delete(clientTurnId)
    this.p.emitRemoved({ threadId, clientTurnId })
  }

  viewOfThread(threadId: string): SubmissionView[] {
    return this.d.repo
      .listByThread(threadId)
      .filter((row) => row.status === 'pending' || row.status === 'failed')
      .map(submissionOf)
  }

  stampPage(threadId: string, page: TranscriptPage): TranscriptPage {
    const map = this.d.repo.mapByTurnId(threadId)
    if (map.size === 0) return page
    let touched = false
    const items = page.items.map((item) => {
      if (item.kind !== 'turn') return item
      const clientTurnId = map.get(item.turnId)
      if (clientTurnId === undefined) return item
      touched = true
      const row = this.d.repo.get(clientTurnId)
      return { ...item, clientTurnId, ...(row?.origin === 'automation' ? { origin: { kind: 'cron' as const } } : {}) }
    })
    return touched ? { ...page, items } : page
  }

  queueViewOf(threadId: string, snapshot: QueueSnapshot): QueueView {
    return {
      modes: { ...snapshot.modes },
      items: snapshot.items.map((item) => {
        const row = item.ref === undefined ? null : this.d.repo.get(item.ref)
        return {
          id: item.id,
          text: item.text,
          deliverAs: item.deliverAs,
          createdAt: item.createdAt,
          attachments: row === null || row.threadId !== threadId ? [] : [...row.attachments],
        }
      }),
    }
  }

  clientTurnIdOf(threadId: string, turnId: string): string | null {
    const cache = this.turnIds.getOrInsertComputed(threadId, () => new Map<string, string | null>())
    return cache.getOrInsertComputed(turnId, () => {
      const row = this.d.repo.findByTurnId(threadId, turnId)
      return row === null ? null : row.clientTurnId
    })
  }

  turnIdOf(clientTurnId: string): string | null {
    return this.d.repo.get(clientTurnId)?.turnId ?? null
  }

  claimPendingTurn(threadId: string): string | null {
    const id = this.pendingTurn.get(threadId)
    if (id === undefined) return null
    this.pendingTurn.delete(threadId)
    this.wakeTurnWaiters(threadId)
    const row = this.d.repo.get(id)
    if (row !== null && row.status === 'pending') {
      const next = this.d.repo.update(id, { status: 'started' })
      if (next !== null) this.p.emitChanged(submissionOf(next))
    }
    return id
  }

  markTurn(threadId: string, clientTurnId: string, turnId: string): void {
    const cache = this.turnIds.getOrInsertComputed(threadId, () => new Map<string, string | null>())
    cache.set(turnId, clientTurnId)
    const next = this.d.repo.update(clientTurnId, { status: 'started', turnId })
    if (next !== null) this.p.emitChanged(submissionOf(next))
  }

  settleUnstarted(threadId: string, error: { code: string; message: string }): void {
    const id = this.pendingTurn.get(threadId)
    if (id === undefined) return
    this.pendingTurn.delete(threadId)
    this.wakeTurnWaiters(threadId)
    const row = this.d.repo.get(id)
    if (row === null || row.status !== 'pending') return
    this.markFailed(row, error)
  }

  releaseWriteLease(threadId: string): void {
    this.activeTurns.delete(threadId)
    const leaseId = this.leaseIds.get(threadId)
    const workspaceId = this.leaseWorkspaces.get(threadId)
    this.leaseHolders.delete(threadId)
    this.leaseIds.delete(threadId)
    this.leaseWorkspaces.delete(threadId)
    if (leaseId !== undefined) this.p.writeLease?.release(leaseId)
    if (workspaceId !== undefined) this.wakeLeaseWaiters(workspaceId)
  }

  cancelUnhanded(threadId: string): void {
    this.cancelUnhandedTurn(threadId)
  }

  activeClientTurnId(threadId: string): string | null {
    return this.activeTurns.get(threadId) ?? this.pendingTurn.get(threadId) ?? null
  }

  cancelUnhandedTurn(threadId: string, expected?: string): void {
    const id = this.pendingTurn.get(threadId)
    if (id === undefined || this.handed.has(id)) return
    if (expected !== undefined && id !== expected) return
    this.pendingTurn.delete(threadId)
    if (this.activeTurns.get(threadId) === id) this.activeTurns.delete(threadId)
    this.wakeTurnWaiters(threadId)
    const row = this.d.repo.get(id)
    if (row === null || row.status !== 'pending') return
    this.markFailed(row, submissionFailure(SubmissionErrorCode.submitCancelled))
  }

  recoverOnStart(): void {
    const at = this.d.clock.now()
    const error = submissionFailure(SubmissionErrorCode.coreRestarted)
    for (const row of this.d.repo.failUndelivered(error)) {
      this.dropQueuedContext(row.clientTurnId, true)
      this.p.emitChanged(submissionOf(row))
      this.p.emitFailed({
        threadId: row.threadId,
        clientTurnId: row.clientTurnId,
        deliverAs: row.requestedAs,
        error,
      })
    }
    this.d.repo.deleteStaleTerminal(at - 7 * 24 * 60 * 60 * 1000)
  }

  forget(threadId: string): void {
    this.releaseWriteLease(threadId)
    this.lanes.delete(threadId)
    const pending = this.pendingTurn.get(threadId)
    if (pending !== undefined) this.handed.delete(pending)
    this.pendingTurn.delete(threadId)
    this.wakeTurnWaiters(threadId)
    this.turnIds.delete(threadId)
    for (const [clientTurnId, entry] of this.queuedContexts) {
      if (entry.threadId === threadId) this.dropQueuedContext(clientTurnId, false)
    }
  }

  has(threadId: string): boolean {
    return (
      this.lanes.has(threadId) ||
      this.pendingTurn.has(threadId) ||
      this.turnIds.has(threadId) ||
      [...this.queuedContexts.values()].some((entry) => entry.threadId === threadId)
    )
  }

  private dropQueuedContext(clientTurnId: string, rollback: boolean): void {
    const entry = this.queuedContexts.get(clientTurnId)
    if (entry === undefined) return
    this.queuedContexts.delete(clientTurnId)
    if (rollback && entry.submitted) entry.context.undelivered()
  }

  private supersedeFailed(threadId: string, keep: string): void {
    for (const row of this.d.repo.listByThread(threadId)) {
      if (row.clientTurnId === keep || row.status !== 'failed') continue
      this.dropQueuedContext(row.clientTurnId, true)
      this.d.repo.delete(row.clientTurnId)
      this.p.emitRemoved({ threadId, clientTurnId: row.clientTurnId })
    }
  }

  private enqueue(threadId: string, work: () => Promise<void>): void {
    const previous = this.lanes.get(threadId)?.tail ?? Promise.resolve()
    const tail = previous.then(work).catch((cause: unknown) => {
      this.d.logger.warn('submission hand-over failed', { threadId, error: String(cause) })
    })
    this.lanes.set(threadId, { tail })
    void tail.finally(() => {
      if (this.lanes.get(threadId)?.tail === tail) this.lanes.delete(threadId)
    })
  }

  private async handOver(clientTurnId: string): Promise<void> {
    const row = this.d.repo.get(clientTurnId)
    if (row === null || row.status !== 'pending') return
    try {
      await this.deliver(row)
    } catch (cause) {
      this.fail(clientTurnId, row.threadId, cause)
    } finally {
      this.handed.delete(clientTurnId)
    }
  }

  private async openSession(row: SubmissionRow): Promise<EngineSession | null> {
    if (!this.rowPending(row)) return null
    return await this.p.acquireSession(row.threadId)
  }

  private async deliver(row: SubmissionRow): Promise<void> {
    const ids = row.attachments.map((a) => a.id)
    const resolved = this.p.attachments.resolve(ids)

    if (this.p.worktrees !== undefined) {
      await this.p.worktrees.beforeDelivery(row.threadId)
      if (!this.rowPending(row)) return
    }

    const session = await this.openSession(row)
    if (session === null) return
    if (!this.rowPending(row)) return

    let deliveredAs = this.deliveryKind(session, row)
    while (deliveredAs === 'turn' && this.pendingTurnConflict(row)) {
      await this.waitForPendingTurn(row.threadId)
      if (!this.rowPending(row)) return
      deliveredAs = this.deliveryKind(session, row)
    }
    if (deliveredAs === 'turn') {
      this.pendingTurn.set(row.threadId, row.clientTurnId)
      this.activeTurns.set(row.threadId, row.clientTurnId)
    }

    const context = this.contextFor(row, deliveredAs)
    if (deliveredAs === 'turn') {
      if (!(await this.acquireWriteLease(row))) return
      await this.checkpointAtTurnStart(row)
    }
    this.handed.add(row.clientTurnId)
    await this.handOverToEngine(row, session, resolved, deliveredAs, context)
    this.settleHandOver(row, deliveredAs, context)
    this.p.emitUserMessage({ threadId: row.threadId, at: this.d.clock.now() })
  }

  private async handOverToEngine(
    row: SubmissionRow,
    session: EngineSession,
    resolved: readonly SubmissionResolvedAttachment[],
    deliveredAs: 'turn' | 'steer' | 'followUp',
    context: CollectedContext | null,
  ): Promise<void> {
    try {
      await session.submit({
        text: row.text,
        images: resolved.filter((a) => a.kind === 'image').map((a) => ({ path: a.path, mime: a.mime })),
        files: resolved.filter((a) => a.kind === 'file').map((a) => ({ path: a.path, name: a.name })),
        skills: [...row.skills],
        deliverAs: deliveredAs,
        ref: row.clientTurnId,
        ...(row.origin === 'automation' ? { origin: 'automation' as const } : {}),
        ...(context === null ? {} : { context: context.blocks }),
      })
    } catch (cause) {
      this.dropQueuedContext(row.clientTurnId, false)
      throw cause
    }
  }

  private settleHandOver(
    row: SubmissionRow,
    deliveredAs: 'turn' | 'steer' | 'followUp',
    context: CollectedContext | null,
  ): void {
    if (deliveredAs === 'turn') {
      context?.delivered()
      return
    }
    this.handOverQueuedContext(row.clientTurnId)
    if (this.d.repo.get(row.clientTurnId)?.status === 'pending') this.update(row.clientTurnId, { status: 'queued' })
  }

  private async acquireWriteLease(row: SubmissionRow): Promise<boolean> {
    const port = this.p.writeLease
    if (port === undefined) return true
    const thread = this.p.requireThread(row.threadId)
    const deadline = this.d.clock.now() + LEASE_WAIT_TIMEOUT_MS
    for (;;) {
      if (!this.rowPending(row)) return false
      const result = port.acquire({
        workspaceId: thread.workspaceId,
        threadId: row.threadId,
        runId: row.clientTurnId,
        ttlMs: 24 * 60 * 60 * 1000,
      })
      if (result.granted) {
        this.leaseHolders.set(row.threadId, row.clientTurnId)
        this.leaseIds.set(row.threadId, result.lease.id)
        this.leaseWorkspaces.set(row.threadId, thread.workspaceId)
        return true
      }
      if (this.d.clock.now() >= deadline) {
        throw new AppError('workspaces.write_busy', '这个工作区正被另一条对话写入，请等它结束或新建工作树', {
          holderThreadId: result.holder.threadId,
        })
      }
      await this.waitForLease(thread.workspaceId)
    }
  }

  private rowPending(row: SubmissionRow): boolean {
    const current = this.d.repo.get(row.clientTurnId)
    return current !== null && current.status === 'pending'
  }

  private deliveryKind(session: EngineSession, row: SubmissionRow): 'turn' | 'steer' | 'followUp' {
    return session.state() === 'idle' ? 'turn' : row.requestedAs === 'turn' ? 'followUp' : row.requestedAs
  }

  private pendingTurnConflict(row: SubmissionRow): boolean {
    const pending = this.pendingTurn.get(row.threadId)
    return pending !== undefined && pending !== row.clientTurnId
  }

  private waitForPendingTurn(threadId: string): Promise<void> {
    return new Promise((resolve) => {
      const waiters = this.turnWaiters.getOrInsertComputed(threadId, () => new Set<() => void>())
      let timer: Disposable | undefined
      const wake = (): void => {
        timer?.dispose()
        waiters.delete(wake)
        if (waiters.size === 0 && this.turnWaiters.get(threadId) === waiters) this.turnWaiters.delete(threadId)
        resolve()
      }
      waiters.add(wake)
      timer = this.d.clock.setTimeout(wake, TURN_WAIT_POLL_MS)
    })
  }

  private wakeTurnWaiters(threadId: string): void {
    const waiters = this.turnWaiters.get(threadId)
    if (waiters === undefined) return
    for (const wake of [...waiters]) wake()
  }

  private waitForLease(workspaceId: string): Promise<void> {
    return new Promise((resolve) => {
      const waiters = this.leaseWaiters.getOrInsertComputed(workspaceId, () => new Set<() => void>())
      let timer: Disposable | undefined
      const wake = (): void => {
        timer?.dispose()
        waiters.delete(wake)
        if (waiters.size === 0 && this.leaseWaiters.get(workspaceId) === waiters) this.leaseWaiters.delete(workspaceId)
        resolve()
      }
      waiters.add(wake)
      timer = this.d.clock.setTimeout(wake, LEASE_WAIT_POLL_MS)
    })
  }

  private wakeLeaseWaiters(workspaceId: string): void {
    const waiters = this.leaseWaiters.get(workspaceId)
    if (waiters === undefined) return
    for (const wake of [...waiters]) wake()
  }

  private async checkpointAtTurnStart(row: SubmissionRow): Promise<void> {
    if (this.p.checkpoints === undefined) return
    try {
      await this.p.checkpoints.beginTurn({ threadId: row.threadId, clientTurnId: row.clientTurnId })
    } catch (error) {
      this.d.logger.warn('检查点失败，本轮仍继续', {
        threadId: row.threadId,
        error: Error.isError(error) ? error.message : String(error),
      })
    }
  }

  private contextFor(row: SubmissionRow, deliveredAs: 'turn' | 'steer' | 'followUp'): CollectedContext | null {
    const collected = this.p.collectContext?.(row.threadId)
    if (collected === undefined || collected.blocks.length === 0) return null
    if (deliveredAs !== 'turn') {
      this.queuedContexts.set(row.clientTurnId, {
        threadId: row.threadId,
        context: collected,
        submitted: false,
        settled: null,
      })
    }
    return collected
  }

  private handOverQueuedContext(clientTurnId: string): void {
    const entry = this.queuedContexts.get(clientTurnId)
    if (entry === undefined) return
    if (entry.settled === null) {
      this.queuedContexts.set(clientTurnId, { ...entry, submitted: true })
      entry.context.delivered()
      return
    }
    this.dropQueuedContext(clientTurnId, false)
    if (entry.settled === 'delivered') entry.context.delivered()
  }

  private settleQueuedContext(threadId: string, clientTurnId: string, outcome: QueueOutcome): void {
    const entry = this.queuedContexts.get(clientTurnId)
    if (entry === undefined || entry.threadId !== threadId) return
    if (!entry.submitted) {
      this.queuedContexts.set(clientTurnId, { ...entry, settled: outcome })
      return
    }
    this.dropQueuedContext(clientTurnId, outcome !== 'delivered')
  }

  private fail(clientTurnId: string, threadId: string, cause: unknown): void {
    if (this.pendingTurn.get(threadId) === clientTurnId) {
      this.pendingTurn.delete(threadId)
      this.wakeTurnWaiters(threadId)
    }
    if (this.leaseHolders.get(threadId) === clientTurnId) this.releaseWriteLease(threadId)
    if (this.activeTurns.get(threadId) === clientTurnId) this.activeTurns.delete(threadId)
    const row = this.d.repo.get(clientTurnId)
    if (row === null) return
    const mapped = toAppError(cause)
    this.markFailed(row, { code: mapped.code, message: mapped.message })
  }

  private markFailed(row: SubmissionRow, error: { code: string; message: string }): void {
    this.dropQueuedContext(row.clientTurnId, true)
    const next = this.d.repo.update(row.clientTurnId, { status: 'failed', error })
    if (next === null) return
    this.p.emitChanged(submissionOf(next))
    this.p.emitFailed({
      threadId: next.threadId,
      clientTurnId: next.clientTurnId,
      deliverAs: next.requestedAs,
      error,
    })
  }

  private update(
    clientTurnId: string,
    patch: { status: SubmissionView['status']; error?: SubmissionView['error'] },
  ): void {
    const next = this.d.repo.update(clientTurnId, {
      status: patch.status,
      ...(patch.error === undefined ? {} : { error: patch.error }),
    })
    if (next !== null) this.p.emitChanged(submissionOf(next))
  }
}
