export interface SealRow {
  readonly kind: 'seal'
  readonly key: string
  readonly turn: number
  readonly turnId: string
  readonly outcome: 'completed' | 'aborted' | 'error'
  readonly startedAt?: string
  readonly endedAt?: string
  readonly durationMs?: number
  readonly hasProcess: boolean
  readonly canCollapse: boolean
}

export type SealOutcome = SealRow['outcome']

interface SealSourceRow {
  readonly kind: string
}

export function sealOutcomeOf(state: string | undefined): SealOutcome | undefined {
  if (state === 'failed' || state === 'error') return 'error'
  if (state === 'cancelled' || state === 'interrupted' || state === 'aborted') return 'aborted'
  if (state === 'completed') return 'completed'
  return undefined
}

export function turnStateOfSeal(outcome: SealOutcome): 'completed' | 'failed' | 'cancelled' {
  if (outcome === 'error') return 'failed'
  if (outcome === 'aborted') return 'cancelled'
  return 'completed'
}

function hasProcess(rows: readonly SealSourceRow[]): boolean {
  return rows.some((row) => row.kind === 'thinking' || row.kind === 'tool')
}

// 中途插话指用户的话出现在本轮已有产出之后；有插话的回合过程里夹着用户的话，不收起
export function interjectedIn(rows: readonly SealSourceRow[]): boolean {
  let worked = false
  for (const row of rows) {
    if (row.kind === 'assistant' || row.kind === 'thinking' || row.kind === 'tool') {
      worked = true
      continue
    }
    if (worked && row.kind === 'user') return true
  }
  return false
}

export function sealCanCollapse(outcome: SealOutcome, rows: readonly SealSourceRow[]): boolean {
  return outcome === 'completed' && !interjectedIn(rows)
}

export interface SealInput {
  readonly turnId: string
  readonly turn: number
  readonly outcome: SealOutcome
  readonly rows: readonly SealSourceRow[]
  readonly startedAt?: string
  readonly endedAt?: string
  readonly durationMs?: number
}

export function sealRowOf(input: SealInput): SealRow | undefined {
  if (!hasProcess(input.rows)) return undefined
  return {
    kind: 'seal',
    key: `seal:${input.turnId}`,
    turn: input.turn,
    turnId: input.turnId,
    outcome: input.outcome,
    hasProcess: true,
    canCollapse: sealCanCollapse(input.outcome, input.rows),
    ...(input.startedAt === undefined ? {} : { startedAt: input.startedAt }),
    ...(input.endedAt === undefined ? {} : { endedAt: input.endedAt }),
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
  }
}

function elapsedMs(start: string | undefined, end: string | undefined): number | undefined {
  if (start === undefined || end === undefined) return undefined
  const from = Date.parse(start)
  const to = Date.parse(end)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined
  return Math.max(0, to - from)
}

export function sealLabel(row: SealRow): string {
  if (row.outcome === 'aborted') return '已停止'
  if (row.outcome === 'error') return '处理失败'
  const durationMs = row.durationMs ?? elapsedMs(row.startedAt, row.endedAt)
  if (durationMs === undefined) return '已完成'
  const total = Math.max(1, Math.floor(durationMs / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours}小时`)
  if (total >= 60) parts.push(`${minutes}分`)
  parts.push(`${seconds}秒`)
  return `已完成，用时 ${parts.join('')}`
}
