import { defineCoreModule } from '@poietica/core-kernel'
import { browserContract } from '../contract'
import { browserSkill } from './skill'
import { registerBrowserTools } from './tools'

export default defineCoreModule({
  id: 'browser',
  contract: browserContract,
  setup(ctx) {
    ctx.rpc.handle('browser.relayEndpoint', () => ({ port: ctx.agentRuntime.browser.relay()?.port ?? null }))
    registerBrowserTools({ tools: ctx.agentTools, host: ctx.host })
    ctx.builtinSkills.register(browserSkill())
  },
})
