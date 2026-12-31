import { defineErrors } from '@poietica/rpc/contract'

export const platformErrors = defineErrors('platform', {
  trash_failed: '无法移到回收站',
})
