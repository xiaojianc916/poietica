import { stat } from 'node:fs/promises'
import path from 'node:path'
import { SessionManager } from '@oh-my-pi/pi-coding-agent'
import { readRpcSubagentTranscript } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-subagents'
import type { SecretObfuscator } from '@oh-my-pi/pi-coding-agent/secrets/obfuscator'
import {
  createInterruptedToolResults,
  createInterruptedTurnAbortMessage,
} from '@oh-my-pi/pi-coding-agent/session/exit-diagnostics'
import { getLatestTodoPhasesFromEntries } from '@oh-my-pi/pi-coding-agent/tools/todo'
import { AppError, type Logger } from '@poietica/foundation'
import { EngineErrorCode, type PageOptions } from '@poietica/runtime/contract'
import type { TranscriptPage, TranscriptTodo } from '@poietica/runtime/model'
import { toEngineError } from '../errors'
import { isSubagentChannelId } from '../projector/agent-refs'
import { type OmpMessage, projectHistoryPage } from '../projector/history'
import type { MediaRef } from '../projector/media'
import { TodoMirror } from '../projector/todos'

export interface SessionHistoryDeps {
  readonly mediaRef: MediaRef
  readonly obfuscatorFor: (cwd: string) => Promise<SecretObfuscator | undefined>
  readonly now: () => number
  readonly logger: Logger
}

interface ColdTranscript {
  readonly size: number
  readonly mtimeMs: number
  readonly messages: readonly OmpMessage[]
  readonly todo: TranscriptTodo | null
}

const CACHE_ENTRIES = 3
const CACHE_MAX_FILE_BYTES = 16 * 1024 * 1024

export class SessionHistoryReader {
  private readonly cache = new Map<string, Promise<ColdTranscript>>()

  constructor(private readonly d: SessionHistoryDeps) {}

  async page(
    sessionFile: string,
    agentId: string,
    beforeTurnId: string | null,
    options?: PageOptions,
  ): Promise<TranscriptPage> {
    try {
      if (agentId !== 'main') return await this.subagentPage(sessionFile, agentId, beforeTurnId)
      const cold = await this.transcriptOf(sessionFile)
      const through = options?.throughTurnId
      const page = projectHistoryPage(cold.messages, beforeTurnId, {
        mediaRef: this.d.mediaRef,
        ...(through === undefined ? {} : { throughTurnId: through }),
      })
      return { ...page, todos: cold.todo === null ? [] : [cold.todo] }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  forget(sessionFile: string): void {
    this.cache.delete(sessionFile)
  }

  private async transcriptOf(sessionFile: string): Promise<ColdTranscript> {
    const info = await statOf(sessionFile)
    const held = this.cache.get(sessionFile)
    if (held !== undefined) {
      const cold = await held.catch(() => null)
      if (cold !== null && cold.size === info.size && cold.mtimeMs === info.mtimeMs) {
        this.cache.delete(sessionFile)
        this.cache.set(sessionFile, held)
        return cold
      }
      this.cache.delete(sessionFile)
    }
    const loading = this.load(sessionFile, info)
    if (info.size > CACHE_MAX_FILE_BYTES) return await loading
    this.cache.set(sessionFile, loading)
    while (this.cache.size > CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
    try {
      return await loading
    } catch (error) {
      if (this.cache.get(sessionFile) === loading) this.cache.delete(sessionFile)
      throw error
    }
  }

  private async load(sessionFile: string, info: { size: number; mtimeMs: number }): Promise<ColdTranscript> {
    const manager = await SessionManager.open(sessionFile, path.dirname(sessionFile), undefined, {
      throwIfMissing: true,
      suppressBreadcrumb: true,
    })
    try {
      const branch = manager.getBranch()
      const context = manager.buildSessionContext({ transcript: true, collapseCompactedHistory: false })
      const obfuscator = await this.d.obfuscatorFor(manager.getCwd())
      const shown = deobfuscateSessionMessages(context.messages as unknown as readonly OmpMessage[], obfuscator)
      const abort = createInterruptedTurnAbortMessage(branch)
      const messages = (abort === undefined
        ? shown
        : [...shown, ...createInterruptedToolResults(branch), abort]) as unknown as readonly OmpMessage[]
      const todos = new TodoMirror(this.d.now)
      todos.sync(getLatestTodoPhasesFromEntries(branch))
      return { size: info.size, mtimeMs: info.mtimeMs, messages, todo: todos.current }
    } finally {
      await manager.close().catch((error: unknown) => {
        this.d.logger.warn('cold session reader close failed', { sessionFile, error: String(error) })
      })
    }
  }

  private async subagentPage(
    sessionFile: string,
    agentId: string,
    beforeTurnId: string | null,
  ): Promise<TranscriptPage> {
    if (!isSubagentChannelId(agentId) || !sessionFile.endsWith('.jsonl')) return projectHistoryPage([], null)
    const file = path.join(sessionFile.slice(0, -'.jsonl'.length), `${agentId}.jsonl`)
    try {
      const messages = (await readRpcSubagentTranscript(file)).messages as unknown as readonly OmpMessage[]
      return projectHistoryPage(messages, beforeTurnId, {})
    } catch (error) {
      this.d.logger.warn('subagent transcript read failed', { agentId, error: String(error) })
      return projectHistoryPage([], null)
    }
  }
}

async function statOf(sessionFile: string): Promise<{ size: number; mtimeMs: number }> {
  try {
    const info = await stat(sessionFile)
    if (!info.isFile()) throw new AppError(EngineErrorCode.sessionFileMissing, `会话文件不存在：${sessionFile}`)
    return { size: info.size, mtimeMs: info.mtimeMs }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new AppError(EngineErrorCode.sessionFileMissing, `会话文件不存在：${sessionFile}`)
    }
    throw error
  }
}

function deobfuscateSessionMessages(
  messages: readonly OmpMessage[],
  obfuscator: SecretObfuscator | undefined,
): readonly OmpMessage[] {
  if (obfuscator === undefined || !obfuscator.hasSecrets()) return messages
  return messages.map((message) => deobfuscateMessage(message, obfuscator))
}

function deobfuscateMessage(message: OmpMessage, obfuscator: SecretObfuscator): OmpMessage {
  if (message.role === 'assistant') {
    const content = deobfuscateAssistantContent(message.content, obfuscator)
    return content === message.content ? message : { ...message, content }
  }
  if (message.role === 'branchSummary' && typeof message.summary === 'string') {
    const summary = obfuscator.deobfuscate(message.summary)
    return summary === message.summary ? message : { ...message, summary }
  }
  if (message.role === 'compactionSummary') return deobfuscateCompactionSummary(message, obfuscator)
  return message
}

function deobfuscateCompactionSummary(message: OmpMessage, obfuscator: SecretObfuscator): OmpMessage {
  const summary = deobfuscateText(message.summary, obfuscator)
  const shortSummary = deobfuscateText(message.shortSummary, obfuscator)
  if (summary === message.summary && shortSummary === message.shortSummary) return message
  return {
    ...message,
    ...(summary === undefined ? {} : { summary }),
    ...(shortSummary === undefined ? {} : { shortSummary }),
  }
}

function deobfuscateText(value: string | undefined, obfuscator: SecretObfuscator): string | undefined {
  return typeof value === 'string' ? obfuscator.deobfuscate(value) : value
}

function deobfuscateAssistantContent(content: unknown, obfuscator: SecretObfuscator): unknown {
  if (typeof content === 'string') return obfuscator.deobfuscate(content)
  if (!Array.isArray(content)) return content
  let changed = false
  const result = (content as readonly unknown[]).map((value) => {
    const next = deobfuscateContentBlock(value, obfuscator)
    if (next !== value) changed = true
    return next
  })
  return changed ? result : content
}

function deobfuscateContentBlock(value: unknown, obfuscator: SecretObfuscator): unknown {
  if (typeof value !== 'object' || value === null) return value
  const block = value as Record<string, unknown>
  if (block.type === 'text' && typeof block.text === 'string') return deobfuscateTextBlock(block, value, obfuscator)
  if (block.type === 'toolCall') return deobfuscateToolCallBlock(block, value, obfuscator)
  return value
}

function deobfuscateTextBlock(block: Record<string, unknown>, value: unknown, obfuscator: SecretObfuscator): unknown {
  const text = obfuscator.deobfuscate(block.text as string)
  return text === block.text ? value : { ...block, text }
}

function deobfuscateToolCallBlock(
  block: Record<string, unknown>,
  value: unknown,
  obfuscator: SecretObfuscator,
): unknown {
  const args =
    typeof block.arguments === 'object' && block.arguments !== null
      ? obfuscator.deobfuscateObject(block.arguments as Record<string, unknown>)
      : block.arguments
  const intent = deobfuscateOptional(block.intent, obfuscator)
  const rawBlock = deobfuscateOptional(block.rawBlock, obfuscator)
  if (args === block.arguments && intent === block.intent && rawBlock === block.rawBlock) return value
  return { ...block, arguments: args, intent, rawBlock }
}

function deobfuscateOptional(value: unknown, obfuscator: SecretObfuscator): unknown {
  return typeof value === 'string' ? obfuscator.deobfuscate(value) : value
}
