import { AppError, Deferred, type Disposable, mapLimited, SystemErrorCode } from '@poietica/foundation'
import type { EngineSession, EngineSessionEvent } from '@poietica/runtime/contract'
import type { SessionPool as SessionPoolContract, SessionPoolDeps } from '../../services/runs'

export const MAX_IDLE_SESSIONS = 6
export const IDLE_TTL_MS = 10 * 60_000
export const SWEEP_INTERVAL_MS = 60_000

interface OpeningSlot {
  readonly phase: 'opening'
  readonly generation: number
  readonly promise: Promise<EngineSession>
  cancelled: boolean
}

interface LiveSlot {
  readonly phase: 'live'
  readonly generation: number
  readonly session: EngineSession
  readonly subscription: Disposable
  lastUsed: number
}

type Slot = OpeningSlot | LiveSlot

export class SessionPool implements SessionPoolContract {
  private readonly slots = new Map<string, Slot>()
  private generation = 0
  private disposed = false
  private readonly timer: Disposable

  constructor(private readonly d: SessionPoolDeps) {
    this.timer = d.clock.setInterval(() => {
      void this.sweep()
    }, SWEEP_INTERVAL_MS)
  }

  peek(threadId: string): EngineSession | undefined {
    const slot = this.slots.get(threadId)
    return slot?.phase === 'live' ? slot.session : undefined
  }

  isOpening(threadId: string): boolean {
    return this.slots.get(threadId)?.phase === 'opening'
  }

  async acquire(threadId: string): Promise<EngineSession> {
    if (this.disposed) throw new AppError(SystemErrorCode.cancelled, '会话池已关闭')
    const slot = this.slots.get(threadId)
    if (slot?.phase === 'live') {
      if (slot.generation !== this.generation && !slot.session.isBusy()) {
        await this.release(threadId)
        return await this.acquire(threadId)
      }
      slot.lastUsed = this.d.clock.now()
      return slot.session
    }
    if (slot?.phase === 'opening') {
      if (!slot.cancelled) return slot.promise
      await slot.promise.catch(() => undefined)
      return await this.acquire(threadId)
    }
    return this.startOpening(threadId)
  }

  async release(threadId: string): Promise<void> {
    const slot = this.slots.get(threadId)
    if (slot === undefined) return
    if (slot.phase === 'opening') {
      slot.cancelled = true
      await slot.promise.catch(() => undefined)
      return
    }
    this.slots.delete(threadId)
    slot.subscription.dispose()
    const sessionId = slot.session.sessionId
    await this.disposeQuietly(threadId, slot.session)
    this.d.logger.info('session closed', {
      event: 'session.closed',
      traceId: threadId,
      sessionId,
      status: 'closed',
    })
    this.d.onReleased(threadId)
  }

  async invalidate(): Promise<void> {
    this.generation += 1
    const idle = [...this.slots]
      .filter((entry): entry is [string, LiveSlot] => entry[1].phase === 'live' && !entry[1].session.isBusy())
      .map(([threadId]) => threadId)
    await mapLimited(idle, 4, (threadId) => this.release(threadId))
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.timer.dispose()
    await Promise.all([...this.slots.keys()].map((threadId) => this.release(threadId)))
  }

  private startOpening(threadId: string): Promise<EngineSession> {
    const deferred = new Deferred<EngineSession>()
    const slot: OpeningSlot = {
      phase: 'opening',
      generation: this.generation,
      promise: deferred.promise,
      cancelled: false,
    }
    this.slots.set(threadId, slot)
    void this.open(threadId, slot).then(
      (session) => deferred.resolve(session),
      (error: unknown) => deferred.reject(error),
    )
    return deferred.promise
  }

  private async open(threadId: string, opening: OpeningSlot): Promise<EngineSession> {
    let session: EngineSession
    try {
      session = await this.d.runtime.openSession(this.d.describe(threadId))
    } catch (error) {
      this.dropSlot(threadId, opening)
      throw error
    }
    if (opening.cancelled || this.disposed) {
      this.dropSlot(threadId, opening)
      await this.disposeQuietly(threadId, session)
      throw new AppError(SystemErrorCode.cancelled, '会话已关闭')
    }
    let live: LiveSlot | undefined
    const subscription = session.subscribe((event) => {
      this.onSessionEvent(threadId, live, event)
    })
    try {
      this.d.onOpened(threadId, session)
    } catch (error) {
      subscription.dispose()
      this.dropSlot(threadId, opening)
      await this.disposeQuietly(threadId, session)
      throw error
    }
    live = {
      phase: 'live',
      generation: opening.generation,
      session,
      subscription,
      lastUsed: this.d.clock.now(),
    }
    this.slots.set(threadId, live)
    this.d.logger.info('session opened', {
      event: 'session.opened',
      traceId: threadId,
      sessionId: session.sessionId,
      status: 'opened',
    })
    await this.evictOverflow(threadId)
    return session
  }

  private onSessionEvent(threadId: string, slot: LiveSlot | undefined, event: EngineSessionEvent): void {
    this.d.onEvent(threadId, event)
    if (slot === undefined || event.type !== 'state' || event.state !== 'idle') return
    if (slot.generation === this.generation) return
    queueMicrotask(() => {
      if (this.slots.get(threadId) !== slot || slot.generation === this.generation || slot.session.isBusy()) return
      void this.release(threadId)
    })
  }

  private dropSlot(threadId: string, slot: Slot): void {
    if (this.slots.get(threadId) === slot) this.slots.delete(threadId)
  }

  private async disposeQuietly(threadId: string, session: EngineSession): Promise<void> {
    await session.dispose().catch((err: unknown) =>
      this.d.logger.warn('session dispose failed', {
        event: 'session.dispose_failed',
        traceId: threadId,
        sessionId: session.sessionId,
        error: err,
      }),
    )
  }

  private async sweep(): Promise<void> {
    const now = this.d.clock.now()
    const expired = [...this.slots]
      .filter(
        ([, slot]) =>
          slot.phase === 'live' &&
          !slot.session.isBusy() &&
          (slot.generation !== this.generation || now - slot.lastUsed > IDLE_TTL_MS),
      )
      .map(([threadId]) => threadId)
    await mapLimited(expired, 4, (threadId) => this.release(threadId))
  }

  private async evictOverflow(keep: string): Promise<void> {
    const idle = [...this.slots]
      .filter((entry): entry is [string, LiveSlot] => entry[1].phase === 'live' && !entry[1].session.isBusy())
      .filter(([id]) => id !== keep)
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed)
    while (idle.length > MAX_IDLE_SESSIONS) {
      const [threadId] = idle.shift()!
      await this.release(threadId)
    }
  }
}
