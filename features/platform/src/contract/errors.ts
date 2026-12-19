import { defineErrors } from '@poietica/contract-kit'

export const platformErrors = defineErrors('platform', {
  trash_failed: '无法移到回收站',
})
