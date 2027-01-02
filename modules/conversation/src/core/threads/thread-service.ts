import { AppError, branchNameProblem, type Clock, createId, type Logger, mapLimited } from '@poietica/foundation'
import type { EngineSession, ModelRef, OpenSessionSpec, Posture } from '@poietica/runtime/contract'
import type { Thread, TurnState } from '../../contract/conversation'
import {
  deriveTitle,
  forkTitleOf,
  LEAKED_MARKUP_PREFIX,
  normalizeTitle,
  ownerKeyOf,
  PENDING_TITLE,
  pendingInteractionOf,
  type ThreadRow,
  type ThreadServicePorts,
  ThreadsErrorCode,
  type ThreadsRepository,
  type ThreadsService,
  threadOf,
} from '../../services/threads'
import type { ReclaimRepository } from './reclaim-repository'

interface ThreadServiceBaseDeps {
  readonly repo: ThreadsRepository
  readonly reclaim: ReclaimRepository
  readonly transaction: <T>(fn: () => T) => T
  readonly clock: Clock
  readonly logger: Logger
}

export class ThreadService implements ThreadsService {
  private p!: ThreadServicePorts

  constructor(private readonly d: ThreadServiceBaseDeps) {}

  configure(ports: ThreadServicePorts): void {
    this.p = ports
  }

  row(id: string): ThreadRow | null {
    return this.d.repo.get(id)
  }

  requireRow(id: string): ThreadRow {
    const row = this.d.repo.get(id)
    if (row === null) {
      throw new AppError(ThreadsErrorCode.notFound, '对话不存在')
    }
    return row
  }

  threadOf(row: ThreadRow): Thread {
    return threadOf(row, this.stateOf(row.id), this.pendingInteractionOf(row.id))
  }

  pendingInteractionOf(threadId: string): Thread['pendingInteraction'] {
    const session = this.p.peekSession(threadId)
    return session === undefined ? null : pendingInteractionOf(session.interactions())
  }

  stateOf(threadId: string): TurnState['state'] {
    return this.p.sessionState(threadId)
  }

  list(q: { workspaceId?: string | undefined; includeArchived: boolean }): Thread[] {
    return this.d.repo.list(q).map((row) => this.threadOf(row))
  }

  create(init: {
    workspaceId: string
    posture?: Posture | undefined
    model?: ModelRef | undefined
    thinking?: string | undefined
    title?: string
    origin?: 'user' | 'automation'
    worktree?: { readonly from: string | null; readonly name?: string | null | undefined } | undefined
  }): ThreadRow {
    const workspace = this.p.workspaces.requireUsable(init.workspaceId)
    if (workspace.mode === 'worktree') {
      throw new AppError(ThreadsErrorCode.worktreeNotLocal, '只能从本地工作区新建工作树')
    }
    const worktree = validateWorktreeInit(init.worktree)
    const now = this.d.clock.now()
    const row: ThreadRow = {
      id: createId(),
      workspaceId: init.workspaceId,
      sourceWorkspaceId: init.workspaceId,
      worktreeRequested: worktree.requested,
      worktreeFrom: worktree.from,
      worktreeName: worktree.name,
      worktreePath: null,
      worktreeBranch: null,
      worktreeBaseCommit: null,
      worktreeRepositoryRoot: null,
      worktreeWorkspaceId: null,
      worktreeLocked: false,
      worktreeOwned: true,
      worktreeRestoring: false,
      title: init.title ?? PENDING_TITLE,
      titleSource: init.title === undefined ? 'pending' : 'user',
      posture: init.posture ?? 'auto-edit',
      origin: init.origin ?? 'user',
      sessionId: null,
      sessionFile: null,
      forkedFrom: null,
      pinned: false,
      archived: false,
      initialModel: init.model ?? null,
      initialThinking: init.thinking ?? null,
      createdAt: now,
      updatedAt: now,
    }
    this.d.repo.insert(row)
    this.emitUpdated(row)
    return row
  }

  async rename(id: string, title: string): Promise<ThreadRow> {
    const row = this.requireRow(id)
    const next = normalizeTitle(title)
    const live = this.p.peekSession(id)
    if (live !== undefined) await live.rename(next)
    else if (row.sessionFile !== null) await this.p.runtime.sessionFiles.rename(row.sessionFile, next)
    this.d.repo.update(id, { title: next, titleSource: 'user' })
    return this.emitUpdated({ ...row, title: next, titleSource: 'user' })
  }

  setPinned(id: string, pinned: boolean): ThreadRow {
    const row = this.requireRow(id)
    this.d.repo.update(id, { pinned })
    return this.emitUpdated({ ...row, pinned })
  }

  setArchived(id: string, archived: boolean): ThreadRow {
    const row = this.requireRow(id)
    this.d.repo.update(id, { archived })
    const next = this.emitUpdated({ ...row, archived })
    if (archived) this.p.onThreadArchived?.(next)
    else this.p.onThreadUnarchived?.(next)
    return next
  }

  setPosture(id: string, posture: Posture): void {
    const row = this.d.repo.get(id)
    if (row === null || row.posture === posture) return
    this.d.repo.update(id, { posture })
    this.emitUpdated({ ...row, posture })
  }

  markActivity(threadId: string): void {
    const row = this.d.repo.get(threadId)
    if (row === null) return
    const now = this.d.clock.now()
    this.d.repo.update(threadId, { updatedAt: now })
    this.emitUpdated({ ...row, updatedAt: now })
  }

  autoTitle(threadId: string, text: string): void {
    const row = this.d.repo.get(threadId)
    if (row === null || row.titleSource !== 'pending') return
    const title = deriveTitle(text)
    this.d.repo.update(threadId, { title, titleSource: 'auto' })
    this.emitUpdated({ ...row, title, titleSource: 'auto' })
  }

  /**
   * omp 的会话名变了（omp 知识 #17）。omp 是会话名的唯一产地，行里那一格只是它的投影：
   * - `user`（GUI 改名回声、`/rename` 命令、重开时 omp 报回的定名）→ 照抄，来源记 user，**不碰 updatedAt**（改名不是活动）；
   * - `auto`（自动总结）→ 替换首句兜底；行已是 user 时不覆盖（omp 自己也会拒，这里挡的是迟到事件）。
   *
   * 共同守卫：行没了 → 无事可做；`sessionFile` 对不上（线程被驱逐重开 / 换过分支）→ 旧会话的迟到事件；
   * 空标题或与当前完全相同 → 不产生一次假更新。
   */
  setTitleFromSession(threadId: string, title: string, source: 'auto' | 'user', sessionFile: string): void {
    const row = this.d.repo.get(threadId)
    if (row === null || row.sessionFile !== sessionFile) return
    const cleaned = title.replace(LEAKED_MARKUP_PREFIX, '')
    const next = normalizeTitle(cleaned === '' ? title : cleaned)
    if (next === '' || (next === row.title && row.titleSource === source)) return
    if (source === 'user') {
      this.d.repo.update(threadId, { title: next, titleSource: 'user' })
      this.emitUpdated({ ...row, title: next, titleSource: 'user' })
      return
    }
    if (row.titleSource === 'user' || next === row.title) return
    const now = this.d.clock.now()
    this.d.repo.update(threadId, { title: next, titleSource: 'auto', updatedAt: now })
    this.emitUpdated({ ...row, title: next, titleSource: 'auto', updatedAt: now })
  }

  describe(threadId: string): OpenSessionSpec {
    const row = this.requireRow(threadId)
    const ws = this.p.workspaces.requireUsable(row.workspaceId)
    return {
      key: threadId,
      cwd: ws.path,
      sessionFile: row.sessionFile,
      posture: row.posture,
      model: row.initialModel,
      thinking: row.initialThinking,
      /*
       * 谁可以再被 omp 总结一次（omp 知识 #17）：**只有用户定过名的不许**。
       *
       * 判据不能用 `=== 'pending'`：describe 是在兜底标题写进之后才被调用的
       * （提交存下 → autoTitle 写首句 → 交接时开会话），那一刻 titleSource 已经是 `auto`，
       * 用 pending 判会让 omp 一次都不被触发（实测：总结永远不生效）。`auto` 表示「这行
       * 的标题是可被总结替换的兜底/自动值」，`user` 才是用户的定名。
       */
      autoTitle: row.titleSource !== 'user',
    }
  }

  onOpened(threadId: string, session: EngineSession): void {
    const row = this.d.repo.get(threadId)
    if (row === null) return
    this.p.hub.resetAdvanced(threadId)
    if (row.sessionFile !== session.sessionFile) {
      this.d.repo.update(threadId, { sessionId: session.sessionId, sessionFile: session.sessionFile })
      const next = { ...row, sessionId: session.sessionId, sessionFile: session.sessionFile }
      this.emitUpdated(next)
      if (row.sessionFile === null && row.titleSource === 'user') {
        session.rename(row.title).catch((error: unknown) => {
          this.d.logger.warn('session rename on open failed', { threadId, error: String(error) })
        })
      }
    }
  }

  onReleased(threadId: string): void {
    this.p.hub.dropHistory(threadId)
    const row = this.d.repo.get(threadId)
    if (row !== null) this.emitUpdated(row)
  }

  /** omp 会话续档（换到新文件）：线程行跟着绑定，之后的冷读与重开都落在新文件上。 */
  rebindSession(threadId: string, sessionId: string, from: string, to: string): void {
    const row = this.d.repo.get(threadId)
    if (row === null || row.sessionFile !== from || from === to) return
    this.d.repo.update(threadId, { sessionId, sessionFile: to })
    this.emitUpdated({ ...row, sessionId, sessionFile: to })
  }

  async delete(threadId: string): Promise<void> {
    const row = this.requireRow(threadId)
    if (await this.#isBusy(threadId)) {
      throw new AppError(ThreadsErrorCode.busy, '对话正在运行，先停止再继续')
    }
    await this.cleanup(row)
    this.p.emitThreadRemoved(threadId)
  }

  async fork(threadId: string, keepTurns: number | undefined, title?: string): Promise<ThreadRow> {
    const row = this.requireRow(threadId)
    if (await this.#isBusy(threadId)) {
      throw new AppError(ThreadsErrorCode.busy, '对话正在运行，先停止再继续')
    }
    if (row.sessionFile === null) {
      throw new AppError(ThreadsErrorCode.empty, '对话还没有任何内容')
    }
    const forkTitle = normalizeTitle(title ?? forkTitleOf(row.title))
    const forked = await this.p.runtime.sessionFiles.fork(row.sessionFile, keepTurns, forkTitle)
    const now = this.d.clock.now()
    const next: ThreadRow = {
      ...row,
      id: createId(),
      title: forkTitle,
      titleSource: 'user',
      sessionId: forked.sessionId,
      sessionFile: forked.sessionFile,
      forkedFrom: row.id,
      worktreeOwned: row.worktreePath === null ? row.worktreeOwned : false,
      pinned: false,
      archived: false,
      createdAt: now,
      updatedAt: now,
    }
    try {
      this.d.repo.insert(next)
    } catch (error) {
      this.d.reclaim.enqueue(forked.sessionFile, next.id, now)
      await this.reclaimFile(forked.sessionFile)
      throw error
    }
    this.p.attachments.copyOwner(ownerKeyOf(row.id), ownerKeyOf(next.id))
    this.emitUpdated(next)
    return next
  }

  async exportThread(threadId: string, format: 'html' | 'markdown', targetPath: string): Promise<{ path: string }> {
    const row = this.requireRow(threadId)
    if (row.sessionFile === null) {
      throw new AppError(ThreadsErrorCode.empty, '对话还没有任何内容')
    }
    if (format === 'html') {
      await this.p.runtime.sessionFiles.exportHtml(row.sessionFile, targetPath)
      return { path: targetPath }
    }
    const [markdown, { writeFileAtomic }] = await Promise.all([
      this.p.runtime.sessionFiles.exportMarkdown(row.sessionFile),
      import('@poietica/storage/files'),
    ])
    await writeFileAtomic(targetPath, markdown)
    return { path: targetPath }
  }

  async shareThread(threadId: string): Promise<{ url: string; truncated: boolean }> {
    const row = this.requireRow(threadId)
    if (row.sessionFile === null) {
      throw new AppError(ThreadsErrorCode.empty, '对话还没有任何内容')
    }
    return await this.p.runtime.sessionFiles.share(row.sessionFile)
  }

  async removeWorkspaceThreads(workspaceId: string): Promise<void> {
    await mapLimited(this.d.repo.listByWorkspace(workspaceId), 4, async (row) => {
      const session = this.p.peekSession(row.id)
      if (session?.isBusy() === true) await session.cancel().catch(() => undefined)
      await this.cleanup(row).catch((e: unknown) => {
        this.d.logger.warn('workspace cascade cleanup failed', { threadId: row.id, error: String(e) })
      })
      this.p.emitThreadRemoved(row.id)
    })
  }

  private async cleanup(row: ThreadRow): Promise<void> {
    await this.p.releaseSession(row.id)
    const current = this.d.repo.get(row.id) ?? row
    const sessionFile = current.sessionFile
    this.d.transaction(() => {
      this.d.repo.delete(row.id)
      if (sessionFile !== null) this.d.reclaim.enqueue(sessionFile, row.id, this.d.clock.now())
      this.p.onThreadDeleted?.(row.id)
    })
    this.p.onThreadDeletedRow?.(current)
    this.p.hub.disposeThread(row.id)
    this.p.onThreadRemoved(row.id)
    try {
      this.p.attachments.releaseOwner(ownerKeyOf(row.id))
    } catch (error) {
      this.d.logger.warn('attachments release on delete failed', { threadId: row.id, error: String(error) })
    }
    if (sessionFile !== null) await this.reclaimFile(sessionFile)
  }

  private async reclaimFile(sessionFile: string): Promise<boolean> {
    try {
      await this.p.runtime.sessionFiles.delete(sessionFile)
      this.d.reclaim.done(sessionFile)
      return true
    } catch (error) {
      this.d.reclaim.failed(sessionFile, String(error), this.d.clock.now())
      this.d.logger.warn('session file reclaim failed; will retry on next start', { sessionFile, error: String(error) })
      return false
    }
  }

  async reclaimPending(): Promise<{ reclaimed: number; failed: number }> {
    const outcomes = await mapLimited(this.d.reclaim.pending(), 4, (entry) => this.reclaimFile(entry.sessionFile))
    const reclaimed = outcomes.filter(Boolean).length
    const failed = outcomes.length - reclaimed
    if (reclaimed + failed > 0) this.d.logger.info('session file reclaim', { reclaimed, failed })
    return { reclaimed, failed }
  }

  async reconcileSessionFiles(): Promise<{ unbound: number }> {
    const candidates = this.d.repo
      .listBound()
      .filter((bound) => !this.p.isOpening(bound.id) && this.p.peekSession(bound.id) === undefined)
    const checked = await mapLimited(candidates, 4, async (bound) => {
      try {
        return { bound, exists: await this.p.runtime.sessionFiles.exists(bound.sessionFile) }
      } catch (error) {
        this.d.logger.warn('session file check failed', { threadId: bound.id, error: String(error) })
        return { bound, exists: true }
      }
    })
    let unbound = 0
    for (const { bound, exists } of checked) {
      if (exists) continue
      this.d.repo.update(bound.id, { sessionId: null, sessionFile: null })
      unbound += 1
    }
    if (unbound > 0) this.d.logger.info('unbound threads whose session file never materialized', { unbound })
    return { unbound }
  }

  async #isBusy(threadId: string): Promise<boolean> {
    if (this.p.isOpening(threadId)) return false
    const state = this.p.peekSession(threadId)?.state()
    return state !== undefined && state !== 'idle'
  }

  private emitUpdated(row: ThreadRow): ThreadRow {
    this.p.emitThreadUpdated(this.threadOf(row))
    return row
  }
}
function validateWorktreeInit(
  init: { readonly from: string | null; readonly name?: string | null | undefined } | undefined,
): {
  readonly requested: boolean
  readonly from: string | null
  readonly name: string | null
} {
  if (init === undefined) return { requested: false, from: null, name: null }
  if (init.from === '') {
    throw new AppError(ThreadsErrorCode.worktreeInvalidArgument, '工作树起始分支不能为空')
  }
  const name = init.name ?? null
  if (name !== null && (branchNameProblem(name) !== null || name.startsWith('-'))) {
    throw new AppError(ThreadsErrorCode.worktreeInvalidArgument, '工作树分支名不符合 Git 规则')
  }
  return { requested: true, from: init.from, name }
}
