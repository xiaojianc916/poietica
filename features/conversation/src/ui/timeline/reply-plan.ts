import type { AssistantRow, NoticeRow, RetryRow, Row, TranscriptUsageJSON, TurnState } from './model'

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
  readonly textOf: () => string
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

function replyTextOfHeld(held: readonly Row[]): string | null {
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

export function replyTextOfTurn(rows: readonly Row[], turn: number): string | null {
  return replyTextOfHeld(rows.filter((row) => row.turn === turn && !isAnswerRow(row)))
}

export function replyPresenceOf(rows: readonly Row[]): ReadonlyMap<number, boolean> {
  const trailingAssistant = new Map<number, boolean>()
  const runHasText = new Map<number, boolean>()
  for (const row of rows) {
    if (isAnswerRow(row) || isAside(row)) continue
    if (row.kind === 'assistant') {
      trailingAssistant.set(row.turn, true)
      if (row.text !== '') runHasText.set(row.turn, true)
      continue
    }
    trailingAssistant.set(row.turn, false)
    runHasText.set(row.turn, false)
  }
  const presence = new Map<number, boolean>()
  for (const [turn, trailing] of trailingAssistant) {
    presence.set(turn, trailing && runHasText.get(turn) === true)
  }
  return presence
}

export function sameReplyPresence(left: ReadonlyMap<number, boolean>, right: ReadonlyMap<number, boolean>): boolean {
  if (left.size !== right.size) return false
  for (const [turn, present] of left) {
    if (right.get(turn) !== present) return false
  }
  return true
}

export function replyPlansOf(
  rowsOf: () => readonly Row[],
  infos: readonly TurnInfo[],
  busy: boolean,
  presence: ReadonlyMap<number, boolean>,
): ReadonlyMap<number, ReplyPlan> {
  const plans = new Map<number, ReplyPlan>()
  for (const info of infos) {
    if (!isTurnSettled(info.state)) continue
    if (presence.get(info.turn) !== true) continue
    const reason = busy ? FORK_UNAVAILABLE : null
    plans.set(info.turn, {
      turn: info.turn,
      turnId: info.turnId,
      textOf: () => replyTextOfTurn(rowsOf(), info.turn) ?? '',
      keepTurns: reason === null ? info.turn : null,
      forkUnavailableReason: reason,
      ...(info.usage === undefined ? {} : { usage: info.usage }),
    })
  }
  return plans
}

export function latestReplyTurn(plans: ReadonlyMap<number, ReplyPlan>, infos: readonly TurnInfo[]): number | null {
  let max = 0
  for (const info of infos) {
    if (info.turn > max) max = info.turn
  }
  return max > 0 && plans.has(max) ? max : null
}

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
