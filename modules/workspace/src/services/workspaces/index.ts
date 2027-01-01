import { defineServiceToken } from '@poietica/core-kernel/services'
import { z } from 'zod'
import type { Workspace } from '../../contract/workspaces'

export const WORKSPACE_REMOVED_TOPIC = 'workspaces.removed'
export const workspaceRemovedPayload = z.object({ workspaceId: z.string().min(1), path: z.string().min(1) })

export interface WorkspacesService {
  get(id: string): Workspace | null
  requireUsable(id: string): Workspace
  list(): readonly Workspace[]
}
export const WorkspacesServiceToken = defineServiceToken<WorkspacesService>('workspaces', 'WorkspacesService')

export interface WorkspaceRemoved {
  readonly workspaceId: string
  readonly path: string
}

export * from './lease'
export * from './worktrees'
