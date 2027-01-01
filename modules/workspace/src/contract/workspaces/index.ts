import { defineContract, defineMethod, defineNotification } from '@poietica/rpc/contract'
import { z } from 'zod'
import { Workspace, WorkspaceId } from './entities'
import { workspacesErrors } from './errors'
import { WorktreeBases, WorktreeNameCheck, WorktreeUiCheckout } from './worktree'

export * from './entities'
export { workspacesErrors } from './errors'
export * from './worktree'

const empty = z.object({})

export const workspacesContract = defineContract({
  id: 'workspaces',
  namespaces: ['workspaces', 'worktrees'],
  methods: [
    defineMethod({
      name: 'workspaces.list',
      owner: 'core',
      params: empty,
      result: z.object({ workspaces: z.array(Workspace) }),
      description: '列出全部工作区（本地工作区与工作树工作区，按最近打开排序）',
    }),
    defineMethod({
      name: 'workspaces.add',
      owner: 'core',
      params: z.object({ path: z.string().min(1), name: z.string().min(1).optional() }),
      result: Workspace,
      description: '添加一个本地工作区；已存在则返回已有记录并更新最近打开时间',
    }),
    defineMethod({
      name: 'workspaces.rename',
      owner: 'core',
      params: z.object({ workspaceId: WorkspaceId, name: z.string() }),
      result: Workspace,
      description: '重命名本地工作区',
    }),
    defineMethod({
      name: 'workspaces.remove',
      owner: 'core',
      params: z.object({ workspaceId: WorkspaceId }),
      result: empty,
      description: '移除本地工作区（不删除文件夹）',
    }),
    defineMethod({
      name: 'workspaces.touch',
      owner: 'core',
      params: z.object({ workspaceId: WorkspaceId }),
      result: empty,
      description: '记录最近打开时间（不发通知）',
    }),
    defineMethod({
      name: 'worktrees.inspectCheckout',
      owner: 'core',
      params: z.object({ workspaceId: WorkspaceId }),
      result: WorktreeUiCheckout,
      description: '读取工作区当前检出的分支与提交，判断能否从这里新建工作树',
    }),
    defineMethod({
      name: 'worktrees.bases',
      owner: 'core',
      params: z.object({ workspaceId: WorkspaceId, query: z.string() }),
      result: WorktreeBases,
      timeoutMs: 30_000,
      description: '列出可作为新工作树起点的分支：当前分支、远程默认分支、其他本地分支与远程分支',
    }),
    defineMethod({
      name: 'worktrees.validateName',
      owner: 'core',
      params: z.object({ workspaceId: WorkspaceId, name: z.string().min(1) }),
      result: WorktreeNameCheck,
      timeoutMs: 30_000,
      description: '按 Git 规则校验新分支名，并检查本地是否已存在同名分支',
    }),
  ],
  notifications: [
    defineNotification({
      name: 'workspaces.changed',
      owner: 'core',
      params: z.object({ workspaces: z.array(Workspace) }),
      description: '工作区列表变化',
    }),
  ],
  errors: workspacesErrors,
})
