import { defineErrors } from '@poietica/rpc/contract'

export const workspacesErrors = defineErrors('workspaces', {
  not_found: '工作区不存在',
  not_a_directory: '所选路径不是文件夹',
  directory_missing: '工作区文件夹已不存在',
  worktree_managed: '工作树由对话管理，不能作为工作区修改或移除',
  worktree_invalid_argument: '工作树名称、起始提交或恢复记录无效',
  worktree_already_exists: '分支或工作树目录已经存在',
  worktree_locked: '工作树登记被锁定，先解锁再恢复',
  worktree_not_found: '没有找到这个工作树',
  worktree_not_a_checkout: '当前工作区不在 Git 仓库中',
  worktree_command_failed: 'Git 命令执行失败',
  worktree_output_too_large: 'Git 命令输出超过上限',
  worktree_timeout: 'Git 命令超时',
  worktree_unavailable: '工作树服务暂不可用',
})
