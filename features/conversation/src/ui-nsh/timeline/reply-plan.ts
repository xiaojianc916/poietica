import type { AssistantRow, NoticeRow, RetryRow, Row, TranscriptUsageJSON, TurnState } from './model'

/*
 * 回复操作行（照 `ui/timeline/view/reply-actions.tsx` 与 presentation 的 repliesIn / speechFrom）：
 * 只有收口且末尾有正文答复的轮才有一条；分叉按轮号给引擎（keepTurns = turn.ordinal），
 * 会话还在跑或这一轮没落定时不能分叉，文案照原版。
 */

export const FORK_UNAVAILABLE = '会话仍在运行或等待输入，暂不可分叉。'

export interface TurnInfo {
  readonly turn: number
  readonly turnId: string
  readonly state: TurnState
  readonly usage?: TranscriptUsageJSON
}

export interface ReplyPlan {
  readonly turn: number
  readonly turnId: string
  readonly text: string
  readonly keepTurns: number | null
  readonly forkUnavailableReason: string | null
  readonly usage?: TranscriptUsageJSON
}

export function isTurnSettled(state: TurnState): boolean {
  return state === 'completed' || state === 'failed' || state === 'cancelled'
}

function isAside(row: Row): boolean {
  return row.kind === 'notice' || row.kind === 'retry' || row.kind === 'interaction' || row.kind === 'link'
}

function isAnswerRow(row: Row): boolean {
  return row.kind === 'user' || row.kind === 'seal' || row.kind === 'compaction' || row.kind === 'thinking'
}

/** 一轮末尾那段连续回答正文（跨多个 assistant 块按空行连接）；末尾不是答复时返回 null。 */
export function replyTextOfTurn(rows: readonly Row[], turn: number): string | null {
  const held = rows.filter((row) => row.turn === turn && !isAnswerRow(row))
  let end = held.length - 1
  while (end >= 0) {
    const row = held[end]
    if (row === undefined || !isAside(row)) break
    end -= 1
  }
  if (end < 0) return null
  const last = held[end]
  if (last === undefined || last.kind !== 'assistant') return null
  let start = end
  while (start >= 0) {
    const row = held[start]
    if (row === undefined || row.kind !== 'assistant') break
    start -= 1
  }
  const said = held
    .slice(start + 1, end + 1)
    .map((row) => (row.kind === 'assistant' ? (row as AssistantRow).text : ''))
    .filter((text) => text !== '')
  return said.length === 0 ? null : said.join('\n\n')
}

export function replyPlansOf(
  rows: readonly Row[],
  infos: readonly TurnInfo[],
  busy: boolean,
): ReadonlyMap<number, ReplyPlan> {
  const plans = new Map<number, ReplyPlan>()
  for (const info of infos) {
    if (!isTurnSettled(info.state)) continue
    const text = replyTextOfTurn(rows, info.turn)
    if (text === null) continue
    const reason = busy ? FORK_UNAVAILABLE : null
    plans.set(info.turn, {
      turn: info.turn,
      turnId: info.turnId,
      text,
      keepTurns: reason === null ? info.turn : null,
      forkUnavailableReason: reason,
      ...(info.usage === undefined ? {} : { usage: info.usage }),
    })
  }
  return plans
}

/** 最后一轮（末段）才有常显的那条回复操作行；末轮没答复时谁都不钉。 */
export function latestReplyTurn(plans: ReadonlyMap<number, ReplyPlan>, infos: readonly TurnInfo[]): number | null {
  let max = 0
  for (const info of infos) {
    if (info.turn > max) max = info.turn
  }
  return max > 0 && plans.has(max) ? max : null
}

/** 末轮停下且以报错收尾（错误级报错在末行，或自动重试用尽）时，时间线尾部才出现「重试这一轮」。 */
export function endsInError(rows: readonly Row[]): boolean {
  const last = rows.at(-1)
  if (last === undefined) return false
  if (last.kind === 'notice' && (last as NoticeRow).level === 'error') return true
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]
    if (row === undefined || row.turn !== last.turn) return false
    if (row.kind === 'retry') return (row as RetryRow).state === 'failed'
  }
  return false
}

export function compactCount(value: number): string {
  if (value < 1000) return String(value)
  const units = ['K', 'M', 'B'] as const
  let scaled = value
  let unit = -1
  do {
    scaled /= 1000
    unit += 1
  } while (scaled >= 1000 && unit < units.length - 1)
  const label = units[unit] ?? 'B'
  const text = scaled >= 100 ? String(Math.round(scaled)) : scaled.toFixed(2).replace(/\.?0+$/, '')
  return `${text}${label}`
}

export function usageLabel(usage: TranscriptUsageJSON | undefined): string | null {
  if (usage === undefined) return null
  let total = 0
  if (usage.inputTokens !== undefined) total += usage.inputTokens
  if (usage.outputTokens !== undefined) total += usage.outputTokens
  if (usage.cachedTokens !== undefined) total += usage.cachedTokens
  return total > 0 ? `${compactCount(total)} token` : null
}
