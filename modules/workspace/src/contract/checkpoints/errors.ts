import { defineErrors } from '@poietica/rpc/contract'

export const checkpointErrors = defineErrors('checkpoints', {
  conflict: '工作区在检查点之后被手动改过，恢复会覆盖这些改动',
  git_failed: '影子仓库命令失败',
  invalid_path: '路径不在工作区之内',
  not_found: '找不到这个检查点',
})
