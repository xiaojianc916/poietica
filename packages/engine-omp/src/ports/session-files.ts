import { mkdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { FileSessionStorage, loadSessionMessagesReadOnly, SessionManager } from '@oh-my-pi/pi-coding-agent'
import { exportFromFile } from '@oh-my-pi/pi-coding-agent/export/html'
import { BtwHistoryStore } from '@oh-my-pi/pi-coding-agent/session/btw-history'
import type { SessionEntry } from '@oh-my-pi/pi-coding-agent/session/session-entries'
import { formatSessionHistoryMarkdown } from '@oh-my-pi/pi-coding-agent/session/session-history-format'
import { AppError, type Logger, SystemErrorCode } from '@poietica/foundation'
import type { MediaGcResult, PageOptions, SessionFilesPort, SideTopic } from '@poietica/runtime/contract'
import { EngineErrorCode } from '@poietica/runtime/contract'
import type { TranscriptPage } from '@poietica/runtime/model'
import { toEngineError } from '../errors'
import { type OmpMessage, turnOpenings } from '../projector/history'
import { sideTopicsOf } from '../session/side-questions'
import { readSetting, secretsModeOf } from '../settings-access'
import type { SessionHistoryReader } from './session-history'

export interface SessionFilesPortDeps {
  readonly sessionDir: string
  readonly mediaGc: (signal?: AbortSignal) => Promise<MediaGcResult>
  readonly history: SessionHistoryReader
  readonly logger: Logger
  readonly ompAgentDir: string
}

/**
 * 会话文件端口。omp 的会话文件在**首次水合之后**才落盘（omp 知识 #14）：
 * SessionManager.create 只签发号，文件要到第一条消息才出现。所以 fork / rename / export
 * 一律先 exists 校验，不存在时报 engine.session_file_missing —— 不把一个刚签发、还没落盘的
 * 会话当成丢了。delete 例外：它的语义是「确保不存在」，文件本来就不在即为成功（见 delete）。
 */
export class OmpSessionFilesPort implements SessionFilesPort {
  constructor(private readonly d: SessionFilesPortDeps) {}

  async exists(sessionFile: string): Promise<boolean> {
    try {
      const info = await stat(sessionFile)
      return info.isFile()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw toEngineError(error)
    }
  }

  async readPage(
    sessionFile: string,
    agentId: string,
    beforeTurnId: string | null,
    options?: PageOptions,
  ): Promise<TranscriptPage> {
    return await this.d.history.page(sessionFile, agentId, beforeTurnId, options)
  }

  async sideTopics(sessionFile: string): Promise<readonly SideTopic[]> {
    const artifacts = artifactsDirOf(sessionFile)
    if (artifacts === null) return []
    try {
      return sideTopicsOf((await BtwHistoryStore.open(artifacts)).getRecords())
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async fork(
    sessionFile: string,
    keepTurns?: number,
    title?: string,
  ): Promise<{ sessionId: string; sessionFile: string }> {
    try {
      await this.requireFile(sessionFile)
      const forked = await SessionManager.forkFrom(sessionFile, path.dirname(sessionFile), this.d.sessionDir)
      const created = forked.getSessionFile()
      let kept = false
      try {
        if (keepTurns !== undefined) keepFirstTurns(forked, keepTurns)
        if (title !== undefined) await requireNamed(forked, title)
        if (created === undefined) throw new AppError(SystemErrorCode.internal, 'omp 没有为新会话签发文件')
        kept = true
        return { sessionId: forked.getSessionId(), sessionFile: created }
      } finally {
        await forked.close()
        if (!kept && created !== undefined) await this.discard(created)
      }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async rename(sessionFile: string, title: string): Promise<void> {
    try {
      await this.requireFile(sessionFile)
      const manager = await SessionManager.open(sessionFile, path.dirname(sessionFile), undefined, {
        throwIfMissing: true,
        suppressBreadcrumb: true,
      })
      try {
        await requireNamed(manager, title)
      } finally {
        await manager.close()
      }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async delete(sessionFile: string): Promise<void> {
    this.d.history.forget(sessionFile)
    try {
      await new FileSessionStorage().deleteSessionWithArtifacts(sessionFile)
    } catch (error) {
      if (!isMissing(error)) throw toEngineError(error)
      try {
        const artifacts = artifactsDirOf(sessionFile)
        if (artifacts !== null) await rm(artifacts, { recursive: true, force: true })
      } catch (cleanup) {
        throw toEngineError(cleanup)
      }
    }
  }

  async collectGarbage(signal?: AbortSignal): Promise<MediaGcResult> {
    try {
      return await this.d.mediaGc(signal)
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async exportHtml(sessionFile: string, outFile: string): Promise<void> {
    try {
      await this.requireFile(sessionFile)
      await mkdir(path.dirname(outFile), { recursive: true })
      const written = await exportFromFile(sessionFile, { outputPath: outFile })
      if (written === undefined) {
        throw new AppError(SystemErrorCode.internal, `omp 没能导出会话：${sessionFile}`)
      }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async exportMarkdown(sessionFile: string): Promise<string> {
    try {
      await this.requireFile(sessionFile)
      return markdownOf(await loadSessionMessagesReadOnly(sessionFile))
    } catch (error) {
      throw toEngineError(error)
    }
  }

  async share(sessionFile: string): Promise<{ url: string; truncated: boolean }> {
    try {
      await this.requireFile(sessionFile)
      const manager = await SessionManager.open(sessionFile, path.dirname(sessionFile), undefined, {
        throwIfMissing: true,
        suppressBreadcrumb: true,
      })
      try {
        const { Settings } = await import('@oh-my-pi/pi-coding-agent/config/settings')
        const settings = await Settings.loadReadOnly({ cwd: manager.getCwd() })
        const { shareSession } = await import('@oh-my-pi/pi-coding-agent/export/share')
        const redact = readSetting(settings, 'share.redactSecrets') === true
        const mode = secretsModeOf(settings)
        const obfuscator =
          redact && mode !== 'off'
            ? await (
                await import('@oh-my-pi/pi-coding-agent/secrets')
              ).buildSecretObfuscator({
                cwd: manager.getCwd(),
                agentDir: this.d.ompAgentDir,
                includeScanner: mode === 'on',
              })
            : undefined
        const result = await shareSession(manager, {
          serverUrl: String(readSetting(settings, 'share.serverUrl')),
          store: readSetting(settings, 'share.store') === 'gist' ? 'gist' : 'blob',
          ...(obfuscator === undefined ? {} : { obfuscator }),
        })
        return { url: result.url, truncated: result.truncated }
      } finally {
        await manager.close()
      }
    } catch (error) {
      throw toEngineError(error)
    }
  }

  private async discard(sessionFile: string): Promise<void> {
    try {
      await this.delete(sessionFile)
    } catch (error) {
      this.d.logger.warn('orphan fork copy not removed', { sessionFile, error: String(error) })
    }
  }

  /** 会话文件不存在时抛 engine.session_file_missing（omp 知识 #14）。 */
  private async requireFile(sessionFile: string): Promise<void> {
    if (!(await this.exists(sessionFile))) {
      throw new AppError(EngineErrorCode.sessionFileMissing, `会话文件不存在：${sessionFile}`)
    }
  }
}

async function requireNamed(manager: SessionManager, title: string): Promise<void> {
  if (!(await manager.setSessionName(title, 'user'))) {
    throw new AppError(SystemErrorCode.invalidParams, '会话名不能为空')
  }
}

function keepFirstTurns(manager: SessionManager, keep: number): void {
  const transcript = manager.buildSessionContext({ transcript: true, collapseCompactedHistory: false })
  const messages = transcript.messages as unknown as readonly OmpMessage[]
  const openings = turnOpenings(messages)
  if (!Number.isInteger(keep) || keep < 0 || keep > openings.length) {
    throw new AppError(SystemErrorCode.invalidParams, `这条会话只有 ${openings.length} 轮，不能只留前 ${keep} 轮`)
  }
  if (keep === openings.length) return
  const cut = entryOf(manager.getBranch(), messages, openings[keep]!)
  if (cut === undefined) {
    throw new AppError(SystemErrorCode.internal, `找不到第 ${keep + 1} 轮开场消息在会话里的位置`)
  }
  manager.branchWithSummary(cut.parentId, '', { kind: 'poietica-fork', keepTurns: keep })
}

function entryOf(
  path: readonly SessionEntry[],
  messages: readonly OmpMessage[],
  target: OmpMessage,
): SessionEntry | undefined {
  let at = 0
  for (const message of messages) {
    while (at < path.length && !produces(path[at]!, message)) at += 1
    if (at >= path.length) return undefined
    if (message === target) return path[at]
    at += 1
  }
  return undefined
}

function produces(entry: SessionEntry, message: OmpMessage): boolean {
  switch (entry.type) {
    case 'message':
      return entry.message === (message as unknown)
    case 'custom_message':
      return message.role === 'custom' && new Date(entry.timestamp).getTime() === message.timestamp
    case 'compaction':
      return message.role === 'compactionSummary'
    case 'branch_summary':
      return message.role === 'branchSummary'
    default:
      return false
  }
}

function markdownOf(messages: readonly unknown[]): string {
  return formatSessionHistoryMarkdown([...messages], { title: '会话' })
}

function artifactsDirOf(sessionFile: string): string | null {
  return sessionFile.endsWith('.jsonl') ? sessionFile.slice(0, -'.jsonl'.length) : null
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}
