import { z } from 'zod'

export {
  type BranchNameProblem,
  branchLabel,
  branchNameProblem,
  isRemoteRef,
  LOCAL_REF_PREFIX,
  localRefOf,
  REMOTE_REF_PREFIX,
  WORKTREE_DIRECTORY,
  WORKTREE_NAME_PREFIX,
} from '@poietica/foundation'

export const WorktreeBaseBranch = z.object({ ref: z.string().min(1), name: z.string().min(1) })
export type WorktreeBaseBranch = z.infer<typeof WorktreeBaseBranch>

export const WorktreeRemoteDefault = WorktreeBaseBranch.extend({ remote: z.string().min(1) })
export type WorktreeRemoteDefault = z.infer<typeof WorktreeRemoteDefault>

export const WorktreeRemoteBranches = z.object({
  name: z.string().min(1),
  repository: z.string().nullable(),
  branches: z.array(WorktreeBaseBranch),
})
export type WorktreeRemoteBranches = z.infer<typeof WorktreeRemoteBranches>

export const WorktreeBases = z.object({
  current: WorktreeBaseBranch.nullable(),
  defaults: z.array(WorktreeRemoteDefault),
  local: z.array(WorktreeBaseBranch),
  remotes: z.array(WorktreeRemoteBranches),
})
export type WorktreeBases = z.infer<typeof WorktreeBases>

export const WorktreeCreatePhase = z.enum(['fetch', 'prepare', 'checkout'])
export type WorktreeCreatePhase = z.infer<typeof WorktreeCreatePhase>

export const WorktreeRestorePhase = z.enum(['prepare', 'checkout'])
export type WorktreeRestorePhase = z.infer<typeof WorktreeRestorePhase>

export const SessionWorktree = z.object({
  path: z.string().min(1),
  branch: z.string().min(1),
  from: z.string().min(1).nullable(),
  baseCommit: z.string().min(1),
  repositoryRoot: z.string().min(1),
})
export type SessionWorktree = z.infer<typeof SessionWorktree>

export const SessionWorktreeRequest = z.object({
  from: z.string().nullable(),
  name: z.string().nullable(),
})
export type SessionWorktreeRequest = z.infer<typeof SessionWorktreeRequest>

export const SessionWorktreeCreation = z.object({
  phase: WorktreeCreatePhase,
  branch: z.string().min(1),
  from: z.string().nullable(),
  fetch: z.boolean(),
  held: z.boolean(),
})
export type SessionWorktreeCreation = z.infer<typeof SessionWorktreeCreation>

export const SessionWorktreeFailure = z.object({
  branch: z.string().nullable(),
  from: z.string().nullable(),
  fetch: z.boolean(),
  phase: WorktreeCreatePhase,
  message: z.string(),
  exists: z.boolean(),
})
export type SessionWorktreeFailure = z.infer<typeof SessionWorktreeFailure>

export const MissingSessionWorktree = z.object({ branchExists: z.boolean().nullable() })
export type MissingSessionWorktree = z.infer<typeof MissingSessionWorktree>

export const SessionWorktreeRestoration = z.object({ phase: WorktreeRestorePhase })
export type SessionWorktreeRestoration = z.infer<typeof SessionWorktreeRestoration>

export const SessionWorktreeWaiting = z.enum(['creation', 'restoration'])
export type SessionWorktreeWaiting = z.infer<typeof SessionWorktreeWaiting>

export const SessionWorktreeBlocker = z.enum(['not-git'])
export type SessionWorktreeBlocker = z.infer<typeof SessionWorktreeBlocker>

export const SessionWorktreeState = z.object({
  editable: z.boolean(),
  namePrefix: z.string(),
  request: SessionWorktreeRequest.nullable(),
  created: SessionWorktree.nullable(),
  creation: SessionWorktreeCreation.nullable(),
  failure: SessionWorktreeFailure.nullable(),
  missing: MissingSessionWorktree.nullable(),
  restoration: SessionWorktreeRestoration.nullable(),
  waiting: SessionWorktreeWaiting.nullable(),
})
export type SessionWorktreeState = z.infer<typeof SessionWorktreeState>

export const WorktreeUiCheckout = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pending') }),
  z.object({ state: z.literal('none') }),
  z.object({ state: z.literal('failed'), message: z.string() }),
  z.object({
    state: z.literal('ready'),
    checkout: z.object({ branch: z.string().nullable(), commit: z.string().nullable() }),
  }),
])
export type WorktreeUiCheckout = z.infer<typeof WorktreeUiCheckout>

export const WorktreeUiWorktree = SessionWorktreeState.extend({
  blocker: SessionWorktreeBlocker.nullable(),
})
export type WorktreeUiWorktree = z.infer<typeof WorktreeUiWorktree>

export const WorktreeUiState = z.object({
  directory: z.string(),
  checkout: WorktreeUiCheckout,
  worktree: WorktreeUiWorktree,
})
export type WorktreeUiState = z.infer<typeof WorktreeUiState>

export const WorktreeCleanupStatus = z.enum(['scheduled', 'retained', 'removed', 'failed'])
export type WorktreeCleanupStatus = z.infer<typeof WorktreeCleanupStatus>

export const WorktreeCleanup = z.object({
  revision: z.number().int().positive(),
  status: WorktreeCleanupStatus,
})
export type WorktreeCleanup = z.infer<typeof WorktreeCleanup>

export const WorktreeNameCheck = z.object({ valid: z.boolean(), exists: z.boolean() })
export type WorktreeNameCheck = z.infer<typeof WorktreeNameCheck>
