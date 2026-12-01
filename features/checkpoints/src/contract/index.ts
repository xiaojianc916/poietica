import { defineContract } from '@poietica/contract-kit'
import { checkpointErrors } from './errors'

export * from './entities'
export { checkpointErrors } from './errors'

/* 检查点没有 UI，也不对外开 RPC：调用方都在 Core 内，经 `CheckpointServiceToken`。 */
export const checkpointsContract = defineContract({
  id: 'checkpoints',
  namespaces: ['checkpoints'],
  methods: [],
  notifications: [],
  errors: checkpointErrors,
})
