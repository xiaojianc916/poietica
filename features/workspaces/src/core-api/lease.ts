import { defineServiceToken } from '@poietica/core-kernel/services'

export interface WriteLease {
  readonly id: string
  readonly workspaceId: string
  readonly threadId: string
  readonly runId?: string
  readonly acquiredAt: number
  readonly expiresAt: number
}

export interface WriteLeaseAcquire {
  readonly workspaceId: string
  readonly threadId: string
  readonly runId?: string
  readonly ttlMs?: number
}

export type WriteLeaseResult =
  { readonly granted: true; readonly lease: WriteLease } | { readonly granted: false; readonly holder: WriteLease }

export interface WriteLeaseService {
  acquire(input: WriteLeaseAcquire): WriteLeaseResult
  release(leaseId: string): void
}

export const WriteLeaseServiceToken = defineServiceToken<WriteLeaseService>('workspaces', 'WriteLeaseService')
