import type { Clock } from '@poietica/foundation'
import type { WriteLease, WriteLeaseService } from '../core-api'

/** 默认 30 分钟；同 Thread 重入续期，长轮不必每 60 秒重新抢租约。 */
const DEFAULT_TTL_MS = 30 * 60_000

export interface CreateWriteLeaseServiceOptions {
  readonly clock: Clock
  readonly ttlMs?: number
}

/**
 * 每个工作区同一时刻只允许一个写租约（§14.4）。进程内实现：Worker 崩溃或 Core
 * 重启后租约自然消失，不需要持久化；过期即视为释放。
 */
export function createWriteLeaseService(o: CreateWriteLeaseServiceOptions): WriteLeaseService {
  const ttl = Math.max(o.ttlMs ?? DEFAULT_TTL_MS, 1_000)
  const leases = new Map<string, WriteLease>()
  let next = 0

  const live = (workspaceId: string): WriteLease | null => {
    const lease = leases.get(workspaceId)
    if (lease === undefined) return null
    if (lease.expiresAt <= o.clock.now()) {
      leases.delete(workspaceId)
      return null
    }
    return lease
  }

  return {
    acquire(input) {
      const now = o.clock.now()
      const current = live(input.workspaceId)
      if (current !== null && current.threadId !== input.threadId) return { granted: false, holder: current }
      const duration = Math.max(input.ttlMs ?? ttl, 1_000)
      const lease: WriteLease = {
        id: current?.id ?? `lease-${++next}`,
        workspaceId: input.workspaceId,
        threadId: input.threadId,
        ...(input.runId === undefined ? {} : { runId: input.runId }),
        acquiredAt: current?.acquiredAt ?? now,
        expiresAt: now + duration,
      }
      leases.set(input.workspaceId, lease)
      return { granted: true, lease }
    },
    release(leaseId) {
      for (const [workspaceId, lease] of leases) {
        if (lease.id === leaseId) leases.delete(workspaceId)
      }
    },
  }
}
