import { type BtwHistoryRecord, type BtwHistoryTurn, getBtwTurns } from '@oh-my-pi/pi-coding-agent/session/btw-history'
import { AppError, type Logger, SystemErrorCode } from '@poietica/foundation'
import { EngineErrorCode, type EngineSessionEvent, type SideTopic, type SideTurn } from '@poietica/runtime-protocol'
import { describeError } from './event-faults'

/**
 * 侧边提问（omp 的 `/btw`）：把 omp 的 RpcBtwController 接到端口的 askSide / cancelSide / sideTopics 上。
 * omp 知识 #21：`/btw` 走 `AgentSession.runEphemeralTurn` —— 拿会话的模型、系统提示与此刻的历史快照
 * 问一句，与主轮共用提示缓存，不写会话历史、从不执行工具。话题存在
 * `<artifactsDir>/btw-history/entry-<id>.json`，与 TUI / RPC 宿主读写同一份：删会话一起删，分叉一起复制。
 * 这一层只做三件事：把 omp 的记录摊平成端口的 `SideTopic`；在 omp 之前把「忙 / 话题不存在 / 没有模型」
 * 判掉并报成带码的 AppError（omp 只抛裸 Error，按字面匹配太脆）；给每截流式输出配 `offset` 与问题下标。
 */

export type BtwFrame =
  | { readonly type: 'btw_record'; readonly record: BtwHistoryRecord }
  | { readonly type: 'btw_delta'; readonly recordId: string; readonly delta: string }
  | { readonly type: 'notice'; readonly level: 'error'; readonly message: string; readonly source: 'btw-history' }

export interface BtwControllerLike {
  ask(question: string, recordId?: string): Promise<BtwHistoryRecord>
  cancel(recordId?: string): boolean
  history(): Promise<readonly BtwHistoryRecord[]>
  close(): Promise<void>
}

export type SideEvent = Extract<EngineSessionEvent, { readonly type: 'sideTopic' | 'sideDelta' | 'sideNotice' }>

export interface SideQuestionsDeps {
  readonly createController: (output: (frame: BtwFrame) => void) => BtwControllerLike
  readonly hasModel: () => boolean
  readonly emit: (event: SideEvent) => void
  readonly logger: Logger
}

interface Running {
  readonly topicId: string
  readonly turn: number
  length: number
}

export class SideQuestions {
  private readonly controller: BtwControllerLike
  private starting = false
  private stopRequested = false
  private running: Running | null = null
  private closed = false

  constructor(private readonly d: SideQuestionsDeps) {
    this.controller = d.createController((frame) => this.onFrame(frame))
  }

  get busy(): boolean {
    return this.starting || this.running !== null
  }

  async ask(question: string, topicId: string | null): Promise<SideTopic> {
    const text = question.trim()
    if (text === '') throw new AppError(SystemErrorCode.invalidParams, '侧边提问不能为空')
    if (this.busy) throw new AppError(EngineErrorCode.sideBusy, '上一个侧边提问还没答完')
    if (!this.d.hasModel()) throw new AppError(EngineErrorCode.sideUnavailable, '这条对话还没有可用的模型')
    this.starting = true
    this.stopRequested = false
    try {
      if (topicId !== null) {
        const known = await this.controller.history()
        if (!known.some((record) => record.id === topicId)) {
          throw new AppError(EngineErrorCode.sideTopicUnknown, `找不到这个侧边话题：${topicId}`)
        }
      }
      if (this.stopRequested) throw new AppError(SystemErrorCode.cancelled, '侧边提问已停止')
      return topicOf(await this.controller.ask(text, topicId ?? undefined))
    } catch (error) {
      if (error instanceof AppError) throw error
      if (this.stopRequested) throw new AppError(SystemErrorCode.cancelled, '侧边提问已停止')
      throw new AppError(EngineErrorCode.sideFailed, describeError(error))
    } finally {
      this.starting = false
    }
  }

  cancel(topicId: string | null): boolean {
    if (this.controller.cancel(topicId ?? undefined)) {
      if (this.starting) this.stopRequested = true
      return true
    }
    if (this.starting && topicId === null) {
      this.stopRequested = true
      return true
    }
    return false
  }

  async topics(): Promise<readonly SideTopic[]> {
    return (await this.controller.history()).map(topicOf)
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    try {
      await this.controller.close()
    } catch (error) {
      this.d.logger.error('side question history not saved on close', {
        event: 'side_question.history_lost',
        error: describeError(error),
      })
    }
  }

  private onFrame(frame: BtwFrame): void {
    switch (frame.type) {
      case 'btw_record': {
        const topic = topicOf(frame.record)
        const turn = topic.turns.length - 1
        const latest = topic.turns[turn]
        if (latest?.status === 'running') {
          this.running = { topicId: topic.id, turn, length: latest.answer.length }
        } else if (this.running?.topicId === topic.id) {
          this.running = null
        }
        this.d.emit({ type: 'sideTopic', topic })
        break
      }
      case 'btw_delta': {
        const run = this.running
        if (run === null || run.topicId !== frame.recordId) return
        const offset = run.length
        run.length += frame.delta.length
        this.d.emit({ type: 'sideDelta', topicId: run.topicId, turn: run.turn, offset, delta: frame.delta })
        break
      }
      case 'notice':
        this.d.logger.debug('side question notice', { event: 'side_question.notice', chars: frame.message.length })
        this.d.emit({ type: 'sideNotice', message: frame.message })
        break
    }
  }
}

export function sideTopicsOf(records: readonly BtwHistoryRecord[]): SideTopic[] {
  return [...records].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)).map(topicOf)
}

export function topicOf(record: BtwHistoryRecord): SideTopic {
  return { id: record.id, leafId: record.leafId, turns: getBtwTurns(record).map(turnOf) }
}

function turnOf(turn: BtwHistoryTurn): SideTurn {
  return {
    question: turn.question,
    answer: turn.answer,
    status: turn.status,
    createdAt: turn.createdAt,
    updatedAt: turn.updatedAt,
    error: turn.error ?? null,
  }
}
