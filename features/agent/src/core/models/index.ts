import { defineCoreModule } from '@poietica/core-kernel'
import { modelsContract } from '../../contract/models'
import { hostApiKeyVault, restoreApiKeys } from './api-keys'
import { LoginFlows } from './login-flows'
import { createModelsService } from './service'

export default defineCoreModule({
  id: 'models',
  contract: modelsContract,
  async setup(ctx) {
    const vault = hostApiKeyVault(ctx.host)
    const adoptKeys = async (): Promise<void> => {
      try {
        const result = await restoreApiKeys({ vault, models: ctx.agentRuntime.models, logger: ctx.logger })
        if (result.remaining.length > 0) {
          ctx.logger.error('api keys still stored in plaintext by the engine', {
            event: 'models.api_key.plaintext_left',
            count: result.remaining.length,
            providers: result.remaining,
          })
        }
      } catch (e) {
        ctx.logger.error('api key restore failed', { event: 'models.api_key.restore_failed', error: e })
      }
    }
    await adoptKeys()
    const service = createModelsService({
      models: ctx.agentRuntime.models,
      vault,
      logger: ctx.logger,
      emitChanged: () => ctx.rpc.emit('models.changed', {}),
    })

    ctx.rpc.handle('models.providers', async () => ({ providers: await service.providers() }))
    const logins = new LoginFlows({
      models: ctx.agentRuntime.models,
      logger: ctx.logger,
      emit: (loginId, event) => ctx.rpc.emit('models.loginEvent', { loginId, event }),
      emitChanged: () => {
        void adoptKeys().then(() => ctx.rpc.emit('models.changed', {}))
      },
    })
    ctx.disposables.add({ dispose: () => logins.dispose() })
    ctx.rpc.handle('models.loginProviders', async () => ({ providers: await ctx.agentRuntime.models.loginProviders() }))
    ctx.rpc.handle('models.startLogin', ({ providerId }) => ({ loginId: logins.start(providerId) }))
    ctx.rpc.handle('models.answerLogin', ({ loginId, promptId, value }) => {
      logins.answer(loginId, promptId, value)
      return {}
    })
    ctx.rpc.handle('models.cancelLogin', ({ loginId }) => {
      logins.cancel(loginId)
      return {}
    })
    ctx.rpc.handle('models.logout', async ({ provider }) => {
      await service.logout(provider)
      return {}
    })
    ctx.rpc.handle('models.setApiKey', async ({ provider, apiKey }) => {
      await service.setApiKey(provider, apiKey)
      return {}
    })
    ctx.rpc.handle('models.clearApiKey', async ({ provider }) => {
      await service.clearApiKey(provider)
      return {}
    })
    ctx.rpc.handle('models.upsertCustomProvider', async (def) => {
      await service.upsertCustomProvider(def)
      return {}
    })
    ctx.rpc.handle('models.removeCustomProvider', async ({ providerId }) => {
      await service.removeCustomProvider(providerId)
      return {}
    })
    ctx.rpc.handle('models.catalog', async () => ({ models: await service.catalog() }))
    ctx.rpc.handle('models.setEnabled', async ({ model, enabled }) => {
      await service.setEnabled(model, enabled)
      return {}
    })
    ctx.rpc.handle('models.defaults', () => service.defaults())
    ctx.rpc.handle('models.roles', async () => ({ roles: await service.roles() }))
    ctx.rpc.handle('models.setRole', async ({ role, selector }) => {
      await service.setRole(role, selector)
      return {}
    })
    ctx.rpc.handle('models.setDefaults', async (patch) => {
      await service.setDefaults({
        ...(patch.model === undefined ? {} : { model: patch.model }),
        ...(patch.thinking === undefined ? {} : { thinking: patch.thinking }),
      })
      return {}
    })

    const changed = (): void => {
      ctx.rpc.emit('models.changed', {})
    }
    ctx.disposables.add(ctx.agentRuntime.models.onDidChange(changed))
    ctx.disposables.add(ctx.agentRuntime.models.onDidChangeDefaults(changed))
  },
})
