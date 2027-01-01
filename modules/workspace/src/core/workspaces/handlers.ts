import type { CoreModuleContext } from '@poietica/core-kernel'
import type { workspacesContract } from '../../contract/workspaces'
import type { WorktreesService } from '../../services/workspaces/worktrees'
import type { WorkspacesApi } from './service'

type Ctx = CoreModuleContext<typeof workspacesContract>

export function registerHandlers(ctx: Ctx, service: WorkspacesApi, worktrees: WorktreesService): void {
  ctx.rpc.handle('workspaces.list', () => ({ workspaces: [...service.list()] }))
  ctx.rpc.handle('workspaces.add', ({ path, name }) => service.add(path, name))
  ctx.rpc.handle('workspaces.rename', ({ workspaceId, name }) => service.rename(workspaceId, name))
  ctx.rpc.handle('workspaces.remove', async ({ workspaceId }) => {
    await service.remove(workspaceId)
    return {}
  })
  ctx.rpc.handle('workspaces.touch', ({ workspaceId }) => {
    service.touch(workspaceId)
    return {}
  })
  ctx.rpc.handle('worktrees.inspectCheckout', ({ workspaceId }) => worktrees.inspectCheckout(workspaceId))
  ctx.rpc.handle('worktrees.bases', ({ workspaceId, query }) => worktrees.bases(workspaceId, query))
  ctx.rpc.handle('worktrees.validateName', ({ workspaceId, name }) => worktrees.validateName(workspaceId, name))
}
