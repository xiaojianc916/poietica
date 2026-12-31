import { join } from 'node:path'
import { TASK_SUBAGENT_EVENT_CHANNEL } from '@oh-my-pi/pi-coding-agent'
import { RpcSubagentRegistry, readRpcSubagentTranscript } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-subagents'
import { AppError, type Logger } from '@poietica/foundation'
import { EngineErrorCode } from '@poietica/runtime/contract'
import type { AgentEvent, TranscriptPage } from '@poietica/runtime/model'
import { isSubagentChannelId } from '../projector/agent-refs'
import type { OmpMessage } from '../projector/history'
import { SubagentChannels } from './subagent-channels'

export interface SubagentBus {
  on(channel: string, listener: (data: unknown) => void): () => void
}

export interface SubagentHostOptions {
  readonly bus: SubagentBus
  readonly now: () => number
  readonly logger: Logger
  readonly emit: (agentId: string, events: readonly AgentEvent[]) => void
  readonly artifactsDir: () => string | null
}

export interface SubagentHost {
  page(agentId: string, beforeTurnId: string | null): Promise<TranscriptPage>
  cancel(agentId: string): Promise<boolean>
  steer(agentId: string, text: string): Promise<void>
  dispose(): void
}

type RegistryBus = ConstructorParameters<typeof RpcSubagentRegistry>[0]

async function rpcHandlers(): Promise<typeof import('@oh-my-pi/pi-coding-agent/modes/rpc/rpc-mode')> {
  return await import('@oh-my-pi/pi-coding-agent/modes/rpc/rpc-mode')
}

export function createSubagentHost(o: SubagentHostOptions): SubagentHost {
  const registry = new RpcSubagentRegistry(o.bus as unknown as RegistryBus, () => undefined)

  const sessionFileOf = (agentId: string): string | null => {
    try {
      return registry.resolveSessionFile({ subagentId: agentId })
    } catch {
      const dir = o.artifactsDir()
      return dir === null ? null : join(dir, `${agentId}.jsonl`)
    }
  }

  const channels = new SubagentChannels({
    now: o.now,
    emit: o.emit,
    warn: (message, data) => o.logger.warn(message, data),
    readMessages: async (agentId) => {
      const file = sessionFileOf(agentId)
      if (file === null) return []
      try {
        return (await readRpcSubagentTranscript(file)).messages as unknown as readonly OmpMessage[]
      } catch (error) {
        o.logger.warn('subagent transcript read failed', {
          event: 'subagent.transcript.read_failed',
          agentId,
          error,
        })
        return []
      }
    },
  })
  const unsubscribe = o.bus.on(TASK_SUBAGENT_EVENT_CHANNEL, (data) => channels.event(data))

  return {
    page: async (agentId, beforeTurnId) => await channels.page(agentId, beforeTurnId),
    cancel: async (agentId) => {
      if (!isSubagentChannelId(agentId)) return false
      const { handleRpcCancelSubagent } = await rpcHandlers()
      return await handleRpcCancelSubagent(registry, agentId)
    },
    steer: async (agentId, text) => {
      const refused = isSubagentChannelId(agentId)
        ? await (await rpcHandlers()).handleRpcSteerSubagent(registry, agentId, text)
        : 'unknown subagent'
      if (refused === undefined) return
      o.logger.info('subagent steer refused', { event: 'subagent.steer_refused', agentId, reason: refused })
      throw new AppError(EngineErrorCode.subagentNotRunning, '这个子代理已经结束了')
    },
    dispose: () => {
      unsubscribe()
      registry.dispose()
    },
  }
}
