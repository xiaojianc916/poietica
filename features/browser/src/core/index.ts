import { defineCoreModule } from '@poietica/core-kernel'
import { browserContract } from '../contract'

export default defineCoreModule({
  id: 'browser',
  contract: browserContract,
  setup(ctx) {
    ctx.rpc.handle('browser.relayEndpoint', () => ({ port: ctx.agentRuntime.browser.relay()?.port ?? null }))
  },
})
