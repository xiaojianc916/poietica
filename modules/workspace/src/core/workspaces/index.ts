import fs from 'node:fs'
import { defineCoreModule } from '@poietica/core-kernel'
import { workspacesContract } from '../../contract/workspaces'
import {
  WORKSPACE_REMOVED_TOPIC,
  type WorkspaceRemoved,
  WorkspacesServiceToken,
  WorktreesServiceToken,
  WriteLeaseServiceToken,
} from '../../services/workspaces'
import { registerHandlers } from './handlers'
import { createWriteLeaseService } from './lease'
import { migrations } from './migrations'
import { createWorkspacesRepository } from './repository'
import { createWorkspacesService } from './service'
import { createWorktreesService } from './worktrees'

export default defineCoreModule({
  id: 'workspaces',
  contract: workspacesContract,
  migrations,
  setup(ctx) {
    const repo = createWorkspacesRepository(ctx.db)
    const emitChanged = (): void => {
      ctx.rpc.emit('workspaces.changed', { workspaces: [...service.list()] })
    }
    const service = createWorkspacesService({
      repo,
      clock: ctx.clock,
      emitChanged,
      transaction: (fn) => ctx.db.transaction(fn),
      onRemoved: (e: WorkspaceRemoved) => {
        ctx.outbox.enqueue({
          topic: WORKSPACE_REMOVED_TOPIC,
          payload: e,
          idempotencyKey: e.workspaceId,
        })
      },
      fs: {
        isDirectory: (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false,
      },
    })
    const worktrees = createWorktreesService({
      repo,
      workspaces: service,
      clock: ctx.clock,
      emitChanged,
    })

    ctx.services.provide(WriteLeaseServiceToken, createWriteLeaseService({ clock: ctx.clock }))
    registerHandlers(ctx, service, worktrees)
    ctx.services.provide(WorkspacesServiceToken, {
      get: service.get,
      requireUsable: service.requireUsable,
      list: service.list,
    })
    ctx.services.provide(WorktreesServiceToken, worktrees)
  },
})
