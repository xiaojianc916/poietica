import { defineErrors } from '@poietica/rpc/contract'

export const policyErrors = defineErrors('policy', {
  invalid_context: '策略上下文无效',
})
