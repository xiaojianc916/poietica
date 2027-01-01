import {
  MissingSessionWorktree,
  WorktreeBaseBranch,
  WorktreeBases,
  WorktreeCreatePhase,
  WorktreeNameCheck,
  WorktreeRemoteBranches,
  WorktreeRemoteDefault,
  WorktreeRestorePhase,
  WorktreeUiCheckout,
} from '@poietica/product-model/worktree'
import { z } from 'zod'

export const WorkspaceId = z.string().min(1)

export const Workspace = z.object({
  id: WorkspaceId,
  path: z.string(),
  name: z.string(),
  createdAt: z.number().int(),
  lastOpenedAt: z.number().int(),
  exists: z.boolean(),
  mode: z.enum(['local', 'worktree']),
  sourceWorkspaceId: z.string().nullable(),
  repositoryRoot: z.string().nullable(),
  from: z.string().nullable(),
  baseCommit: z.string().nullable(),
  branch: z.string().nullable(),
})
export type Workspace = z.infer<typeof Workspace>

export {
  MissingSessionWorktree,
  WorktreeBaseBranch,
  WorktreeBases,
  WorktreeCreatePhase,
  WorktreeNameCheck,
  WorktreeRemoteBranches,
  WorktreeRemoteDefault,
  WorktreeRestorePhase,
  WorktreeUiCheckout,
}
