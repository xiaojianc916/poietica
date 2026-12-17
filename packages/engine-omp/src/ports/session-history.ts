import { stat } from 'node:fs/promises'
import path from 'node:path'
import { SessionManager } from '@oh-my-pi/pi-coding-agent'
import { readRpcSubagentTranscript } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-subagents'
import { deobfuscateSessionContext } from '@oh-my-pi/pi-coding-agent/secrets/message-transform'
import type { SecretObfuscator } from '@oh-my-pi/pi-coding-agent/secrets/obfuscator'
import {
  createInterruptedToolResults,
  createInterruptedTurnAbortMessage,
} from '@oh-my-pi/pi-coding-agent/session/exit-diagnostics'
import { getLatestTodoPhasesFromEntries } from '@oh-my-pi/pi-coding-agent/tools/todo'
import type { TranscriptPage, TranscriptTodo } from '@poietica/agent-model'
import { AppError, type Logger } from '@poietica/foundation'
import { EngineErrorCode, type PageOptions } from '@poietica/runtime-protocol'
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
      const shown = deobfuscateSessionContext(context, await this.d.obfuscatorFor(manager.getCwd())).messages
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
