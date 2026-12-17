import { defineContract } from '@poietica/contract-kit'
import { checkpointErrors } from './errors'

export * from './entities'
export { checkpointErrors } from './errors'

export const checkpointsContract = defineContract({
  id: 'checkpoints',
  namespaces: ['checkpoints'],
  methods: [],
  notifications: [],
  errors: checkpointErrors,
})
