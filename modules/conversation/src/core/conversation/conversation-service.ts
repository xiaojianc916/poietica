import { createId } from '@poietica/foundation'
import type { ConversationService } from '../../services/conversation'
import type { ConversationCore } from './conversation'

export function conversationService(core: ConversationCore): ConversationService {
  return {
    createThread(init) {
      const row = core.threads.create({
        workspaceId: init.workspaceId,
        title: init.title,
        origin: init.origin,
        posture: init.posture,
        model: init.model ?? undefined,
        thinking: init.thinking ?? undefined,
      })
      return core.threads.threadOf(row)
    },
    async submit(input) {
      await core.turns.submit({
        threadId: input.threadId,
        clientTurnId: input.clientTurnId ?? createId(),
        text: input.text,
        attachmentIds: [],
        skills: [],
        deliverAs: 'turn',
        ...(input.origin === undefined ? {} : { origin: input.origin }),
      })
    },
    async cancel(threadId) {
      await core.turns.cancel(threadId)
    },
    async cancelTurn(threadId, clientTurnId) {
      return core.turns.cancelOwned(threadId, clientTurnId)
    },
    async finalReply(threadId, clientTurnId) {
      return core.turns.finalReply(threadId, clientTurnId)
    },
    get(threadId) {
      const row = core.threads.row(threadId)
      return row === null ? null : core.threads.threadOf(row)
    },
  }
}
