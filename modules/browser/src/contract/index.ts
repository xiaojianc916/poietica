import { defineContract, defineErrors, defineMethod } from '@poietica/rpc/contract'
import { z } from 'zod'

export const browserContract = defineContract({
  id: 'browser',
  namespaces: ['browser'],
  methods: [
    defineMethod({
      name: 'browser.relayEndpoint',
      owner: 'core',
      params: z.object({}),
      result: z.object({ port: z.number().int().positive().nullable() }),
      description:
        '引擎 browser relay 服务的端口（引擎这一次没开 relay 为 null）；口令不经 RPC，Host 读 relayTokenFile',
    }),
  ],
  notifications: [],
  errors: defineErrors('browser', {}),
})
