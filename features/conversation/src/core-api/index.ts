import { type CoreEvent, defineCoreEvent } from '@poietica/core-kernel/events'
import { defineServiceToken } from '@poietica/foundation'
import type { ModelRef, Posture, UsageSample } from '@poietica/runtime-protocol'
import { z } from 'zod'
import type { Thread } from '../contract'

export interface ConversationService {
  createThread(init: {
    workspaceId: string
    title: string
    origin: 'user' | 'automation'
    posture: Posture
    model: ModelRef | null
    thinking: string | null
  }): Thread
  /** 等价于 turns.submit（deliverAs:'turn'，无附件、无技能）。origin 缺省按人发的算。 */
  submit(input: { threadId: string; text: string; origin?: 'user' | 'automation' }): Promise<void>
  cancel(threadId: string): Promise<void>
  get(threadId: string): Thread | null
}
export const ConversationServiceToken = defineServiceToken<ConversationService>('conversation', 'ConversationService')

export interface TurnSettled {
  readonly threadId: string
  readonly outcome: 'completed' | 'cancelled' | 'failed'
  readonly error: { code: string; message: string } | null
}
export const turnSettled: CoreEvent<TurnSettled> = defineCoreEvent<TurnSettled>('conversation', 'turnSettled')

/**
 * 这一轮的某个文件被工具写过（引擎在写的那一刻记下前后正文，见 `@poietica/runtime-protocol` 的 `FileChange`）。
 *
 * conversation 不存它、不解释它，只把它交出去：**撤销一轮的改动必须有写之前的正文**，而写完之后
 * 工作区里只剩新内容，谁事后去读都拿不回来。文件的账与撤销归 review（它认识工作区与磁盘）。
 */
export interface TurnFileChanged {
  readonly threadId: string
  /** 轮号（时间线 turn.ordinal，从 1 起）。 */
  readonly turn: number
  readonly path: string
  /** 写之前那一份；null = 写之前这个文件不存在（撤销就是删掉它）。 */
  readonly before: string | null
  /** 写之后那一份；null = 这次把它删了（撤销就是写回来）。 */
  readonly after: string | null
}
export const turnFileChanged: CoreEvent<TurnFileChanged> = defineCoreEvent<TurnFileChanged>(
  'conversation',
  'turnFileChanged',
)

/**
 * 一句话没能交给 omp（冷打开失败、引擎在开轮前拒收、被判 dropped、Core 重启）。
 *
 * 「Core 即时回显」之后，提交有独立于轮次的生命周期：`failed` 这个结局**不经过任何一轮**，
 * 所以不会有 turnSettled。这条事件就是那个结局的广播 —— automations 靠它把「永远运行中」
 * 的运行记录收口（R-06）。
 */
export interface SubmissionFailed {
  readonly threadId: string
  readonly clientTurnId: string
  readonly deliverAs: 'turn' | 'steer' | 'followUp'
  readonly error: { readonly code: string; readonly message: string }
}
export const submissionFailed: CoreEvent<SubmissionFailed> = defineCoreEvent<SubmissionFailed>(
  'conversation',
  'submissionFailed',
)

/** 线程被删除的载荷（outbox payload 与 runner 共用）。 */
export interface ThreadRemoved {
  readonly threadId: string
}
/** 持久副作用：删除线程与写 outbox 在同一事务里（ADR-011），进程崩在中间也能补投。 */
export const THREAD_REMOVED_TOPIC = 'conversation.threadRemoved'
export const threadRemovedPayload = z.object({ threadId: z.string().min(1) })

export interface UsageSampled {
  readonly threadId: string
  readonly sample: UsageSample
  readonly at: number
}
export const usageSampled: CoreEvent<UsageSampled> = defineCoreEvent<UsageSampled>('conversation', 'usageSampled')

/**
 * 用户发出去了一句话（准入）。
 *
 * legacy 的对应物是账本里的 turn_admissions：每落一行就是用户说出来的一句，插话也算
 * ——ADR 0039 把它定成用量页「消息数量」那一格的唯一口径（不是模型采样条数）。
 * 新架构里「一句话进没进会话」只有 conversation 知道（它拿着回合的准入），所以这件事
 * 由这里发出来，用量功能的 core 订阅后落进自己的日账（与 usageSampled 同一条路）。
 */
export interface UserMessageSubmitted {
  readonly threadId: string
  readonly at: number
}
export const userMessageSubmitted: CoreEvent<UserMessageSubmitted> = defineCoreEvent<UserMessageSubmitted>(
  'conversation',
  'userMessageSubmitted',
)

/* 跨模块事实的持久主题（ADR-011）：消费方不在同一事务里，但崩溃后必须补投。 */
export const TURN_SETTLED_TOPIC = 'conversation.turnSettled'
export const TURN_FILE_CHANGED_TOPIC = 'conversation.turnFileChanged'
export const SUBMISSION_FAILED_TOPIC = 'conversation.submissionFailed'
export const USAGE_SAMPLED_TOPIC = 'conversation.usageSampled'
export const USER_MESSAGE_SUBMITTED_TOPIC = 'conversation.userMessageSubmitted'

export const turnSettledPayload = z.object({
  threadId: z.string(),
  outcome: z.enum(['completed', 'cancelled', 'failed']),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
})

export const turnFileChangedPayload = z.object({
  threadId: z.string(),
  turn: z.number().int().nonnegative(),
  path: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
})

export const submissionFailedPayload = z.object({
  threadId: z.string(),
  clientTurnId: z.string(),
  deliverAs: z.enum(['turn', 'steer', 'followUp']),
  error: z.object({ code: z.string(), message: z.string() }),
})

export const usageSampledPayload = z.object({
  eventId: z.string(),
  threadId: z.string(),
  sample: z.custom<UsageSample>(),
  at: z.number(),
})

export const userMessageSubmittedPayload = z.object({
  eventId: z.string(),
  threadId: z.string(),
  at: z.number(),
})
