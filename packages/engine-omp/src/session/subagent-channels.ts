import type { AgentEvent, TranscriptPage } from '@poietica/agent-model'
import { outcomeOf } from '../errors'
import { isSubagentChannelId } from '../projector/agent-refs'
import { type OmpMessage, projectHistoryPage } from '../projector/history'
import { LiveProjector } from '../projector/live'
import { retryEndOf, retryStartOf } from '../projector/retry'
import { recordOf } from '../projector/wire'

export interface SubagentChannelsOptions {
  readonly now: () => number
  readonly emit: (agentId: string, events: readonly AgentEvent[]) => void
  readonly readMessages: (agentId: string) => Promise<readonly OmpMessage[]>
  readonly warn: (message: string, data: Record<string, unknown>) => void
}

interface Channel {
  readonly projector: LiveProjector
  last: { readonly stopReason?: string; readonly errorMessage?: string } | undefined
}

export function userTextOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as readonly { readonly type?: unknown; readonly text?: unknown }[])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join('\n')
}

export class SubagentChannels {
  private readonly channels = new Map<string, Channel>()

  constructor(private readonly o: SubagentChannelsOptions) {}

  event(data: unknown): void {
    const frame = recordOf(data)
    const id = frame?.id
    const event = recordOf(frame?.event)
    if (typeof id !== 'string' || !isSubagentChannelId(id) || event === null) return
    try {
      this.translate(id, this.channelOf(id), event)
    } catch (error) {
      this.o.warn('subagent event projection failed', {
        agentId: id,
        type: typeof event.type === 'string' ? event.type : 'unknown',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  async page(agentId: string, beforeTurnId: string | null): Promise<TranscriptPage> {
    if (!isSubagentChannelId(agentId)) return projectHistoryPage([], null)
    const channel = this.channels.get(agentId)
    const messages = await this.o.readMessages(agentId)
    return projectHistoryPage(messages, beforeTurnId, {
      isTurnOpen: channel?.projector.isTurnOpen === true,
      openTurnAttachments: channel?.projector.openTurnAttachments ?? [],
    })
  }

  private channelOf(id: string): Channel {
    const known = this.channels.get(id)
    if (known !== undefined) return known
    const channel: Channel = {
      projector: new LiveProjector({ now: this.o.now }),
      last: undefined,
    }
    this.channels.set(id, channel)
    return channel
  }

  private push(id: string, events: readonly AgentEvent[]): void {
    if (events.length === 0) return
    this.o.emit(id, events)
  }

  private translate(id: string, channel: Channel, event: Record<string, unknown>): void {
    switch (event.type) {
      case 'message_start':
        this.messageStart(id, channel, recordOf(event.message))
        break
      case 'message_update':
        this.messageUpdate(id, channel, recordOf(event.assistantMessageEvent))
        break
      case 'message_end':
        messageEnd(channel, recordOf(event.message))
        break
      case 'tool_execution_start':
      case 'tool_execution_update':
      case 'tool_execution_end':
        this.push(id, toolOps(channel.projector, event))
        break
      case 'notice':
        if (event.level === 'error' || event.level === 'warning') {
          const source = typeof event.source === 'string' ? event.source : undefined
          this.push(id, channel.projector.notice(event.level, String(event.message), source))
        }
        break
      case 'auto_retry_start':
        this.push(id, channel.projector.retryStart(retryStartOf(event)))
        break
      case 'auto_retry_end':
        this.push(id, channel.projector.retryEnd(retryEndOf(event)))
        break
      case 'agent_end':
        this.agentEnd(id, channel)
        break
      default:
        break
    }
  }

  private messageStart(id: string, channel: Channel, message: Record<string, unknown> | null): void {
    const { projector } = channel
    if (message?.role === 'assistant') {
      this.push(id, projector.assistantMessageStart())
      return
    }
    if (message?.role !== 'user') return
    const text = userTextOf(message.content)
    if (text === '') return
    this.push(id, projector.isTurnOpen ? projector.steeredFrame(text) : projector.userTurn({ text }))
  }

  private messageUpdate(id: string, channel: Channel, assistant: Record<string, unknown> | null): void {
    const delta = assistant?.delta
    if (typeof delta !== 'string') return
    const index = typeof assistant?.contentIndex === 'number' ? assistant.contentIndex : undefined
    if (assistant?.type === 'text_delta') this.push(id, channel.projector.textDelta(delta, index))
    else if (assistant?.type === 'thinking_delta') this.push(id, channel.projector.thinkingDelta(delta, index))
  }

  private agentEnd(id: string, channel: Channel): void {
    const { outcome, message } = outcomeOf(channel.last)
    try {
      this.push(id, channel.projector.turnEnd(outcome, message))
    } finally {
      channel.projector.abandonTurn()
      channel.last = undefined
    }
  }
}

function messageEnd(channel: Channel, message: Record<string, unknown> | null): void {
  if (message?.role !== 'assistant') return
  channel.last = {
    ...(typeof message.stopReason === 'string' ? { stopReason: message.stopReason } : {}),
    ...(typeof message.errorMessage === 'string' ? { errorMessage: message.errorMessage } : {}),
  }
}

function toolOps(projector: LiveProjector, event: Record<string, unknown>): AgentEvent[] {
  const toolCallId = String(event.toolCallId)
  const toolName = String(event.toolName)
  if (event.type === 'tool_execution_start') {
    return projector.toolStart({
      toolCallId,
      toolName,
      args: event.args,
      ...(typeof event.intent === 'string' ? { intent: event.intent } : {}),
    })
  }
  if (event.type === 'tool_execution_update') {
    return projector.toolUpdate({ toolCallId, toolName, partial: event.partialResult })
  }
  return projector.toolEnd({
    toolCallId,
    toolName,
    result: event.result,
    ...(event.isError === true ? { isError: true } : {}),
  })
}
