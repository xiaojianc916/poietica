import { defineCoreModule } from '@poietica/core-kernel'
import {
  ConversationServiceToken,
  THREAD_REMOVED_TOPIC,
  threadRemovedPayload,
} from '@poietica/feature-conversation/core-api'
import { TurnContextRegistryToken } from '@poietica/feature-runs/core-api'
import { AppError } from '@poietica/foundation'
import { intelligentUiContract, intelligentUiErrors } from '../contract'
import { migrations } from './migrations'
import { createStatesRepo } from './repo'
import { intelligentUiSkill } from './skill'
import { stateContextProvider } from './state-context'
import { registerIntelligentUiTools } from './tool'

export default defineCoreModule({
  id: 'intelligent-ui',
  contract: intelligentUiContract,
  dependsOn: ['conversation', 'runs'],
  migrations,
  setup(ctx) {
    registerIntelligentUiTools({
      tools: ctx.agentTools,
      look: () => ctx.host.call(intelligentUiContract, 'intelligentUi.look', {}),
    })
    ctx.builtinSkills.register(intelligentUiSkill())
    const repo = createStatesRepo(ctx.db)
    const conversation = ctx.services.get(ConversationServiceToken)

    ctx.rpc.handle('intelligentUi.getState', ({ threadId, callId }) => {
      const row = repo.get(threadId, callId)
      return { state: row === null ? null : { model: row.modelJson, view: row.viewJson, tweaks: row.tweaksJson } }
    })
    ctx.rpc.handle('intelligentUi.setState', (p) => {
      if (conversation.get(p.threadId) === null) {
        throw new AppError(intelligentUiErrors.thread_not_found, `对话不存在：${p.threadId}`)
      }
      repo.put({
        threadId: p.threadId,
        callId: p.callId,
        title: p.title,
        modelJson: p.model,
        viewJson: p.view,
        tweaksJson: p.tweaks,
        at: ctx.clock.now(),
      })
      return {}
    })

    ctx.disposables.add(ctx.services.get(TurnContextRegistryToken).register(stateContextProvider(repo)))
    ctx.outboxHandlers.register(THREAD_REMOVED_TOPIC, (payload) => {
      repo.removeThread(threadRemovedPayload.parse(payload).threadId)
    })
    ctx.lifecycle.onReady(() => {
      for (const threadId of repo.threadIds()) {
        if (conversation.get(threadId) === null) repo.removeThread(threadId)
      }
    })
  },
})
